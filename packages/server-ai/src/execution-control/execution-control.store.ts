// Invariants: the root row serializes child registration, control and tool admission.
// Termination is a tombstone; notices are hints, never the source of truth.
import { z } from 'zod'
import { Injectable } from '@nestjs/common'
import { ChatConversationThread } from '../chat-conversation/conversation-thread.entity'
import { prepareInlineRecovery } from '../agent-invocation/inline-orphan'
import { acceptsRunWriter, currentRunWriter } from '../chat-conversation/thread-run-writer'
import { TExecutionControlIntent, TExecutionOwnership, TExecutionWorkReceipt } from '@xpert-ai/contracts'
import { DataSource, EntityManager, In, IsNull } from 'typeorm'
import { ExecutionCancelledError } from './execution-cancelled.error'
import { ExecutionControl } from './execution-control.entity'
import { ExecutionTaskControl, TaskControlStore, currentTaskControl, withTaskControl } from '@xpert-ai/server-core'

export type ExecutionControlScope = { tenantId?: string; organizationId?: string | null; threadId: string }

const ownershipColumns = {
    executionId: true,
    rootExecutionId: true,
    ownership: true,
    ancestors: true,
    desired: true,
    graphEnded: true
} as const

@Injectable()
export class ExecutionControlStore {
    constructor(
        private readonly database: DataSource,
        readonly tasks: TaskControlStore
    ) {}

    /** The caller holds the Thread claim. Lock execution and task roots in the same order as intent(). */
    async assertAttachedThread(
        manager: EntityManager,
        scope: ExecutionControlScope,
        executionId: string,
        rootExecutionId: string
    ) {
        if (!scope.tenantId || !scope.threadId) this.reject(executionId)
        const where = {
            tenantId: scope.tenantId,
            organizationId: scope.organizationId ?? IsNull(),
            threadId: scope.threadId,
            rootExecutionId
        }
        const root = await manager.findOne(ExecutionControl, {
            where: { ...where, executionId: rootExecutionId },
            select: ownershipColumns,
            lock: { mode: 'pessimistic_read' }
        })
        if (!root) this.reject(executionId)
        const target =
            executionId === rootExecutionId
                ? root
                : await manager.findOne(ExecutionControl, {
                      where: { ...where, executionId },
                      select: ownershipColumns
                  })
        if (!target) this.reject(executionId)
        validateExecutionOwnership(target)
        const parents = target.ancestors.slice(1, -1)
        const ancestors = parents.length
            ? await manager.find(ExecutionControl, {
                  where: { ...where, executionId: In(parents) },
                  select: ownershipColumns
              })
            : []
        const members = new Map([root, ...ancestors, target].map((record) => [record.executionId, record]))
        for (const [index, id] of target.ancestors.entries()) {
            const member = members.get(id)
            if (!member) this.reject(executionId)
            if (member !== target) validateExecutionOwnership(member)
            if (
                member.ownership.policy !== 'attached' ||
                member.ownership.parentExecutionId !== target.ancestors[index - 1] ||
                member.desired === 'terminated' ||
                member.graphEnded
            )
                this.reject(executionId)
        }

        // A task can be rebound or stopped through its invocation without changing execution_control.
        const found = await this.tasks.execution(executionId, manager)
        if (!found) this.reject(executionId)
        const taskRoot = await manager.findOne(ExecutionTaskControl, {
            where: { id: found.rootId },
            select: { id: true },
            lock: { mode: 'pessimistic_read' }
        })
        if (!taskRoot) this.reject(executionId)
        const task = await this.tasks.read(found.id, manager)
        if (
            !task ||
            task.rootId !== taskRoot.id ||
            task.currentExecutionId !== executionId ||
            task.policy !== 'attached' ||
            task.threadId !== scope.threadId ||
            task.tenantId !== scope.tenantId ||
            task.organizationId !== (scope.organizationId ?? null) ||
            (await this.tasks.desired(task.id, manager)) === 'terminated'
        )
            this.reject(executionId)
    }

    async root(manager: EntityManager, scope: ExecutionControlScope, executionId: string) {
        // The shared base permits tenant-less entities; execution control always requires a tenant.
        if (!scope.tenantId) this.reject(executionId)
        await manager
            .createQueryBuilder()
            .insert()
            .into(ExecutionControl)
            .values({
                tenantId: scope.tenantId,
                organizationId: scope.organizationId ?? null,
                threadId: scope.threadId,
                executionId,
                rootExecutionId: executionId,
                ownership: { policy: 'attached', rootExecutionId: executionId },
                ancestors: [executionId],
                desired: 'running',
                revision: 1,
                graphEnded: false,
                work: []
            })
            .orIgnore()
            .execute()
        const record = await manager.findOneOrFail(ExecutionControl, {
            where: { executionId },
            lock: { mode: 'pessimistic_write' }
        })
        if (
            record.tenantId !== scope.tenantId ||
            record.organizationId !== (scope.organizationId ?? null) ||
            record.threadId !== scope.threadId ||
            record.desired === 'terminated'
        )
            this.reject(executionId)
        validateExecutionControl(record)
        const task = await this.tasks.execution(executionId, manager)
        if (task) {
            if (
                task.tenantId !== scope.tenantId ||
                task.organizationId !== (scope.organizationId ?? null) ||
                task.threadId !== scope.threadId ||
                task.currentExecutionId !== executionId ||
                (await this.tasks.desired(task.id, manager)) === 'terminated'
            )
                this.reject(executionId)
        } else {
            await this.tasks.register(
                {
                    tenantId: scope.tenantId,
                    organizationId: scope.organizationId,
                    kind: 'execution',
                    resourceId: executionId,
                    executionId,
                    threadId: scope.threadId
                },
                manager
            )
        }
        const activeTask = await this.tasks.execution(executionId, manager)
        if (activeTask.state === 'queued' || activeTask.state === 'paused')
            await this.tasks.receipt(activeTask.id, 'running', undefined, manager)
        return record
    }

    /** The caller has already authorized the exact thread and holds its writer lock. */
    async intent(
        manager: EntityManager,
        executionId: string,
        desired: TExecutionControlIntent,
        updateTask = true,
        reopenInput = false,
        terminationCause: 'owner_lost' | 'stopped' = 'stopped'
    ) {
        const record = await this.lock(manager, executionId)
        const task = updateTask ? await this.tasks.execution(executionId, manager) : null
        if (task) await this.tasks.change(task.id, desired, manager)
        if (!record) return // Legacy rows are fenced by the thread until registered by the host.
        if (record.target.desired === 'terminated') {
            if (desired !== 'terminated') this.reject(executionId)
            // A later explicit stop wins even when the expiry scan is still draining children.
            if (terminationCause === 'stopped' && record.target.terminationCause === 'owner_lost') {
                record.target.terminationCause = 'stopped'
                record.target.revision++
                await manager.save(record.target)
            }
            return
        }
        if (record.target.desired !== desired || ((desired === 'running' || reopenInput) && record.target.graphEnded)) {
            if (desired === 'terminated') record.target.terminationCause = terminationCause
            record.target.desired = desired
            record.target.revision++
            if (desired === 'running' || reopenInput) record.target.graphEnded = false
            await manager.save(record.target)
        }
    }

    /** Only explicit backend policy creates a lifecycle boundary. */
    async attach(executionId: string, parentExecutionId: string, policy: TExecutionOwnership['policy']) {
        await this.registerChild(executionId, parentExecutionId, policy)
    }

    /** A synchronous child owns tools only while its graph is executing. */
    async runAttached<T>(executionId: string, parentExecutionId: string, run: () => Promise<T>): Promise<T> {
        if (!currentTaskControl() && (!parentExecutionId || !(await this.has(parentExecutionId)))) return run()
        if (!executionId || !parentExecutionId || executionId === parentExecutionId) this.reject(executionId)
        const taskId = await this.registerChild(executionId, parentExecutionId, 'attached', true)
        try {
            // An invocation may have its own control reference but no execution ID.
            return await withTaskControl({ version: 2, targetId: taskId }, run, () => executionId)
        } finally {
            await this.database.transaction(async (manager) => {
                await this.end(manager, executionId)
                await this.tasks.receipt(taskId, 'completed', undefined, manager)
            })
        }
    }

    private async registerChild(
        executionId: string,
        parentExecutionId: string,
        policy: TExecutionOwnership['policy'],
        start = false
    ) {
        await currentRunWriter()?.reconfirm()
        return this.database.transaction(async (manager) => {
            const parent = await this.lock(manager, parentExecutionId)
            if (!parent) this.reject(parentExecutionId)
            await this.assertLive(manager, parent.target)
            const independent = policy !== 'attached'
            const rootExecutionId = independent ? executionId : parent.root.executionId
            const ownership: TExecutionOwnership = { policy, parentExecutionId, rootExecutionId }
            await manager
                .createQueryBuilder()
                .insert()
                .into(ExecutionControl)
                .values({
                    executionId,
                    tenantId: parent.target.tenantId,
                    organizationId: parent.target.organizationId,
                    threadId: parent.target.threadId,
                    rootExecutionId,
                    ownership,
                    ancestors: independent ? [executionId] : [...parent.target.ancestors, executionId],
                    desired: 'running',
                    revision: 1,
                    graphEnded: false,
                    work: []
                })
                .orIgnore()
                .execute()
            const child = await manager.findOneOrFail(ExecutionControl, { where: { executionId } })
            if (
                child.ownership.parentExecutionId !== parentExecutionId ||
                child.ownership.policy !== policy ||
                child.rootExecutionId !== rootExecutionId
            )
                this.reject(executionId)
            validateExecutionControl(child)
            await this.assertLive(manager, child)
            const owner = await this.tasks.execution(parentExecutionId, manager)
            if (!owner) this.reject(parentExecutionId)
            const context = currentTaskControl()
            const invocation = context ? await this.tasks.read(context.targetId, manager) : null
            const logicalParent =
                invocation?.kind === 'invocation' && invocation.rootId === owner.rootId ? invocation : owner
            const task = await this.tasks.register(
                {
                    tenantId: child.tenantId,
                    organizationId: child.organizationId,
                    kind: 'execution',
                    resourceId: executionId,
                    executionId,
                    threadId: child.threadId,
                    parent: { version: 2, targetId: logicalParent.id },
                    policy,
                    drainOnPause: true
                },
                manager
            )
            if (start) await this.tasks.claim(task.id, manager)
            return task.id
        })
    }

    async terminate(executionIds: string[]) {
        // Stable ordering makes overlapping multi-target requests converge without opposite lock order.
        for (const executionId of [...new Set(executionIds)].sort()) {
            await this.database.transaction((manager) => this.intent(manager, executionId, 'terminated'))
        }
    }

    async has(executionId: string) {
        return this.database.getRepository(ExecutionControl).existsBy({ executionId })
    }

    async isTerminated(executionId: string) {
        const target = await this.database.getRepository(ExecutionControl).findOneBy({ executionId })
        if (!target) return false
        validateExecutionControl(target)
        return this.database.getRepository(ExecutionControl).existsBy({
            executionId: In(target.ancestors),
            desired: 'terminated'
        })
    }

    async shouldAbort(executionId: string) {
        const task = await this.tasks.execution(executionId)
        if (task && (task.currentExecutionId !== executionId || (await this.tasks.desired(task.id)) === 'terminated'))
            return true
        const target = await this.database.getRepository(ExecutionControl).findOneBy({ executionId })
        if (!target) return false
        validateExecutionControl(target)
        return this.database.getRepository(ExecutionControl).exists({
            where: [
                { executionId: In(target.ancestors), desired: 'terminated' },
                { executionId: In(target.ancestors), graphEnded: true }
            ]
        })
    }

    async admit(executionId: string, workId: string, expectedRoot?: string) {
        await currentRunWriter()?.reconfirm()
        await this.database.transaction(async (manager) => {
            const record = await this.lock(manager, executionId)
            if (!record) this.reject(executionId)
            if (expectedRoot && record.root.executionId !== expectedRoot) this.reject(executionId)
            await this.assertLive(manager, record.target)
            if (record.root.work.some((work) => work.id === workId)) this.reject(executionId)
            record.root.work.push({ id: workId, executionId, settled: false, startedAt: new Date().toISOString() })
            await manager.save(record.root)
        })
    }

    async settle(executionId: string, workId: string) {
        const settledAt = new Date().toISOString()
        await this.database.transaction(async (manager) => {
            const record = await this.lock(manager, executionId)
            if (!record) return
            const work = record.root.work.find((work) => work.id === workId && work.executionId === executionId)
            if (work && !work.settled) {
                work.settled = true
                work.settledAt = settledAt
                work.resolution = 'callback'
                await manager.save(record.root)
            }
        })
    }

    async end(manager: EntityManager, executionId: string): Promise<boolean> {
        const record = await this.lock(manager, executionId)
        if (!record) return true
        record.target.graphEnded = true
        await manager.save(record.target)
        return this.drained(record.root)
    }

    /** Background scan only. Each candidate owns a short transaction so a contended
     * execution root can be retried without blocking the remaining Threads. */
    async drainedExecution(manager: EntityManager, executionId: string) {
        await manager.query("SET LOCAL lock_timeout='300ms'")
        const record = await this.lock(manager, executionId)
        return !record || (record.target.graphEnded && this.drained(record.root))
    }

    /** The thread lock protects a revoked process claim or a confirmed force request for this exact stopping run. */
    async settleOrphan(
        manager: EntityManager,
        scope: ExecutionControlScope,
        executionId: string,
        options: { force?: boolean; interrupted?: Set<string> } = {}
    ): Promise<boolean> {
        const record = await this.lock(manager, executionId)
        if (
            !scope.tenantId ||
            !record ||
            record.target.rootExecutionId !== executionId ||
            record.target.tenantId !== scope.tenantId ||
            record.target.organizationId !== (scope.organizationId ?? null) ||
            record.target.threadId !== scope.threadId
        )
            this.reject(executionId)
        const task = await this.tasks.execution(executionId, manager)
        if (
            !task ||
            task.kind !== 'execution' ||
            task.currentExecutionId !== executionId ||
            task.tenantId !== scope.tenantId ||
            task.organizationId !== (scope.organizationId ?? null) ||
            task.threadId !== scope.threadId
        )
            this.reject(executionId)

        // Record provenance in the same transaction as the first barrier, even if settlement
        // needs another scan. Never infer owner loss from a pre-existing termination or pause.
        const lost =
            !options.force &&
            (record.target.desired === 'terminated'
                ? record.target.terminationCause === 'owner_lost'
                : record.target.desired === 'running' && (await this.tasks.desired(task.id, manager)) === 'running')
        await this.intent(manager, executionId, 'terminated', true, false, lost ? 'owner_lost' : 'stopped')
        if ((await this.tasks.read(task.id, manager)).currentExecutionId !== executionId) this.reject(executionId)
        const family = await this.tasks.descendants(task.id, manager)
        if (
            !family.some((child) => child.id === task.id) ||
            family.some(
                (child) =>
                    child.tenantId !== scope.tenantId ||
                    child.organizationId !== (scope.organizationId ?? null) ||
                    child.rootId !== task.rootId ||
                    (child.kind === 'execution' &&
                        (!child.currentExecutionId || !child.attempts.includes(child.currentExecutionId))) ||
                    (child.id !== task.id &&
                        child.kind !== 'invocation' &&
                        !this.isInProcessAttachedChildTask(child, task.id, scope) &&
                        child.state !== 'completed')
            )
        )
            return false

        const executions = new Map(
            family
                .filter((child) => child.kind === 'execution')
                .flatMap((child) => child.attempts.map((attempt) => [attempt, child] as const))
        )
        const controls = await manager.find(ExecutionControl, {
            where: [{ rootExecutionId: executionId }, { executionId: In([...executions.keys()]) }]
        })
        controls.forEach(validateExecutionControl)
        const controlsByExecutionId = new Map(controls.map((control) => [control.executionId, control]))
        const inProcessChildTasks = family.filter((child) => this.isInProcessAttachedChildTask(child, task.id, scope))
        const inProcessExecutionIds = new Set<string>([executionId])
        for (const childTask of inProcessChildTasks) {
            const belongsToRootProcess = childTask.attempts.every((attempt) => {
                const control = controlsByExecutionId.get(attempt)
                return (
                    control?.rootExecutionId === executionId &&
                    control.ownership.policy === 'attached' &&
                    control.threadId === scope.threadId
                )
            })
            if (belongsToRootProcess) {
                for (const attempt of childTask.attempts) inProcessExecutionIds.add(attempt)
            }
        }
        // Missing child ledgers and unregistered attached graphs remain uncertain, even with settled tools.
        if (
            controls.length !== executions.size ||
            inProcessChildTasks.some(
                (childTask) =>
                    !inProcessExecutionIds.has(childTask.currentExecutionId) && childTask.state !== 'completed'
            ) ||
            controls.some(
                (control) =>
                    !executions.has(control.executionId) ||
                    control.tenantId !== scope.tenantId ||
                    control.organizationId !== (scope.organizationId ?? null) ||
                    control.threadId !== executions.get(control.executionId).threadId ||
                    !executions.has(control.rootExecutionId) ||
                    (!inProcessExecutionIds.has(control.executionId) && !control.graphEnded) ||
                    !this.drainedForOrphan(control, executionId, inProcessExecutionIds) ||
                    control.work.some((work) => !executions.has(work.executionId))
            )
        )
            return false

        const invocations = family
            .filter((child) => child.kind === 'invocation' && child.state !== 'completed')
            .sort((a, b) => a.id.localeCompare(b.id))
        const prepared = []
        for (const child of invocations) {
            const commit = await prepareInlineRecovery(
                manager,
                child,
                family,
                controlsByExecutionId,
                inProcessExecutionIds,
                !!options.force
            )
            if (!commit) return false
            prepared.push({ child, commit })
        }

        const rootControl = controlsByExecutionId.get(executionId)
        if (!rootControl) return false
        if (rootControl.work.some((work) => !work.settled && inProcessExecutionIds.has(work.executionId))) {
            const nextWork: TExecutionWorkReceipt[] = rootControl.work.map((work) =>
                !work.settled && inProcessExecutionIds.has(work.executionId)
                    ? { ...work, settled: true, resolution: 'owner_lost' }
                    : work
            )
            const updated = await manager.update(
                ExecutionControl,
                {
                    id: rootControl.id,
                    executionId,
                    tenantId: scope.tenantId,
                    organizationId: scope.organizationId ?? IsNull(),
                    revision: rootControl.revision
                },
                { work: nextWork }
            )
            if (updated.affected !== 1) this.reject(executionId)
        }
        const openInProcessChildren = controls
            .filter(
                (control) =>
                    control.executionId !== executionId &&
                    inProcessExecutionIds.has(control.executionId) &&
                    !control.graphEnded
            )
            .sort((a, b) => a.executionId.localeCompare(b.executionId))
        for (const control of openInProcessChildren) {
            await this.end(manager, control.executionId)
        }
        const openInProcessTasks = inProcessChildTasks
            .filter(
                (childTask) =>
                    inProcessExecutionIds.has(childTask.currentExecutionId) && childTask.state !== 'completed'
            )
            .sort((a, b) => a.id.localeCompare(b.id))
        for (const childTask of openInProcessTasks) {
            await this.tasks.receipt(childTask.id, 'completed', undefined, manager)
        }

        for (const { child, commit } of prepared) {
            if (!(await commit())) this.reject(executionId)
            await this.tasks.receipt(child.id, 'completed', child.claim, manager)
        }
        await this.end(manager, executionId)
        await this.tasks.receipt(task.id, 'completed', undefined, manager)
        for (const id of inProcessExecutionIds) options.interrupted?.add(id)
        return true
    }

    private isInProcessAttachedChildTask(
        child: ExecutionTaskControl,
        rootTaskId: string,
        scope: ExecutionControlScope
    ) {
        return (
            child.id !== rootTaskId &&
            child.kind === 'execution' &&
            child.policy === 'attached' &&
            child.drainOnPause === true &&
            child.threadId === scope.threadId
        )
    }

    private drainedForOrphan(control: ExecutionControl, rootExecutionId: string, inProcessExecutionIds: Set<string>) {
        return control.work.every(
            (work) =>
                work.settled || (control.executionId === rootExecutionId && inProcessExecutionIds.has(work.executionId))
        )
    }

    private drained(root: ExecutionControl) {
        return root.work.every((work) => work.settled)
    }

    private async lock(manager: EntityManager, executionId: string) {
        const target = await manager.findOne(ExecutionControl, { where: { executionId } })
        if (!target) return null
        validateExecutionControl(target)
        const root = await manager.findOneOrFail(ExecutionControl, {
            where: { executionId: target.rootExecutionId },
            lock: { mode: 'pessimistic_write' }
        })
        validateExecutionControl(root)
        return {
            root,
            target:
                executionId === root.executionId
                    ? root
                    : await manager.findOneOrFail(ExecutionControl, { where: { executionId } })
        }
    }

    // A pause drains the current node, including its admitted tool group. Graph guards stop subsequent nodes.
    private async assertLive(manager: EntityManager, target: ExecutionControl) {
        const task = await this.tasks.execution(target.executionId, manager)
        if (
            task &&
            (task.currentExecutionId !== target.executionId ||
                (await this.tasks.desired(task.id, manager)) === 'terminated')
        )
            this.reject(target.executionId)
        const ancestors = await manager.find(ExecutionControl, { where: { executionId: In(target.ancestors) } })
        const root = ancestors.find((record) => record.executionId === target.rootExecutionId)
        if (root?.ownership.policy === 'attached') {
            const thread = await manager.findOne(ChatConversationThread, {
                where: {
                    threadId: root.threadId,
                    tenantId: root.tenantId,
                    organizationId: root.organizationId ?? IsNull()
                }
            })
            if (
                thread?.runControl?.executionId !== root.executionId ||
                !['running', 'pausing'].includes(thread.runControl.state) ||
                !(await acceptsRunWriter(manager, thread.metadata, root.executionId))
            )
                this.reject(target.executionId)
        }

        if (
            ancestors.length !== target.ancestors.length ||
            ancestors.some((record) => record.desired === 'terminated' || record.graphEnded)
        )
            this.reject(target.executionId)
    }

    private reject(executionId: string): never {
        throw new ExecutionCancelledError(executionId, 'Execution ownership ended')
    }
}

const executionOwnershipSchema = z.object({
    ownership: z.object({
        policy: z.enum(['attached', 'detached', 'shared']),
        parentExecutionId: z.string().min(1).optional(),
        rootExecutionId: z.string().min(1)
    }),
    ancestors: z.array(z.string().min(1)).nonempty()
})

const workSchema = z.array(
    z.object({
        id: z.string().min(1),
        executionId: z.string().min(1),
        settled: z.boolean(),
        startedAt: z.string().datetime().optional(),
        settledAt: z.string().datetime().optional(),
        resolution: z.enum(['callback', 'owner_lost']).optional()
    })
)

function validateExecutionOwnership(record: Pick<ExecutionControl, keyof typeof ownershipColumns>) {
    if (
        !executionOwnershipSchema.safeParse(record).success ||
        record.ownership.rootExecutionId !== record.rootExecutionId ||
        record.ancestors[0] !== record.rootExecutionId ||
        record.ancestors[record.ancestors.length - 1] !== record.executionId ||
        new Set(record.ancestors).size !== record.ancestors.length
    )
        throw new ExecutionCancelledError(record.executionId, 'Execution ownership ended')
}

export function validateExecutionControl(record: ExecutionControl) {
    validateExecutionOwnership(record)
    if (!workSchema.safeParse(record.work).success)
        throw new ExecutionCancelledError(record.executionId, 'Execution ownership ended')
}
