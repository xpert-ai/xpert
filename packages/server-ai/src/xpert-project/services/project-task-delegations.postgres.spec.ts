import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { ExecutionTaskControl } from '@xpert-ai/server-core'
import type { AgentInvocation } from '@xpert-ai/plugin-sdk'
import type { ProjectTaskGraph } from '@xpert-ai/contracts'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../../agent-invocation/invocation.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { readProjectTaskDelegations, readTimelineParents } from './project-task-delegations'
import { attributePipelineExecutions } from '../pipeline/queries/pipeline-execution-attribution'
import { executionSummaryDto, taskIndexDto } from '../views/task-data/task-view.dto'
import { instanceToPlain } from 'class-transformer'
import {
    ProjectPipelineNativeGrantEntity,
    ProjectPipelineOperationEntity
} from '../pipeline/persistence/pipeline.entity'

const url = process.env.XPERT_PIPELINE_TEST_DATABASE_URL
if (url && !new URL(url).pathname.includes('test')) throw new Error('Isolated test database required')
const integration = url ? describe : describe.skip
const uuid = { type: 'uuid' as const },
    text = { type: 'varchar' as const, nullable: true }
const base = {
    id: { ...uuid, primary: true },
    tenantId: uuid,
    organizationId: uuid,
    createdAt: { type: 'timestamptz' as const, createDate: true },
    deletedAt: { type: 'timestamptz' as const, nullable: true, deleteDate: true }
}
integration('task delegation projection from persisted runtime receipts', () => {
    let db: DataSource
    const schema = `task_delegations_${randomUUID().replace(/-/g, '')}`
    const context = {
        projectId: randomUUID(),
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    }
    const scope = { tenantId: context.actor.tenantId, organizationId: context.actor.organizationId }
    const workspaceId = randomUUID(),
        bindingId = randomUUID(),
        conversationId = randomUUID()
    const native = randomUUID(),
        continuation = randomUUID(),
        previousNative = randomUUID(),
        taskId = randomUUID()
    const parent = {
        id: randomUUID(),
        taskId,
        attempt: 2,
        status: 'succeeded' as const,
        runtimeProvider: 'xpert-task',
        agentExecutionId: native
    }
    const old = { ...parent, id: randomUUID(), attempt: 1, agentExecutionId: previousNative }
    const instanceId = randomUUID(),
        roundId = randomUUID(),
        nodeInstanceId = randomUUID()
    beforeAll(async () => {
        db = new DataSource({
            type: 'postgres',
            url,
            schema,
            entities: [
                new EntitySchema({
                    name: 'ProjectPipelineNativeGrantEntity',
                    target: ProjectPipelineNativeGrantEntity,
                    columns: {
                        ...base,
                        createdById: uuid,
                        projectId: uuid,
                        instanceId: uuid,
                        roundId: uuid,
                        nodeInstanceId: uuid,
                        executionId: uuid,
                        conversationId: uuid,
                        consumedAt: { type: 'timestamptz', nullable: true }
                    }
                }),
                new EntitySchema({
                    name: 'ProjectPipelineOperationEntity',
                    target: ProjectPipelineOperationEntity,
                    columns: {
                        ...base,
                        projectId: uuid,
                        instanceId: uuid,
                        roundId: uuid,
                        nodeInstanceId: uuid,
                        kind: text,
                        context: { type: 'jsonb' },
                        assistantIntent: { type: 'jsonb', nullable: true },
                        dispatchStartedAt: { type: 'timestamptz', nullable: true }
                    }
                }),
                new EntitySchema({
                    name: 'AgentInvocationEntity',
                    target: AgentInvocationEntity,
                    columns: {
                        ...base,
                        ownerId: text,
                        invocation: { type: 'jsonb' }
                    }
                }),
                new EntitySchema({
                    name: 'AgentRuntimeBindingEntity',
                    target: AgentRuntimeBindingEntity,
                    columns: {
                        ...base,
                        enabled: { type: 'boolean' },
                        workspaceIds: { type: 'jsonb' }
                    }
                }),
                new EntitySchema({
                    name: 'ExecutionTaskControl',
                    target: ExecutionTaskControl,
                    columns: {
                        ...base,
                        kind: text,
                        attempts: { type: 'jsonb' }
                    }
                }),
                new EntitySchema({
                    name: 'XpertProjectTask',
                    target: XpertProjectTask,
                    columns: {
                        ...base,
                        projectId: uuid,
                        title: text,
                        name: text
                    }
                }),
                new EntitySchema({
                    name: 'XpertProjectTaskExecution',
                    target: XpertProjectTaskExecution,
                    columns: {
                        ...base,
                        projectId: uuid,
                        taskId: uuid,
                        invocationId: uuid,
                        conversationId: uuid,
                        attempt: { type: 'int' },
                        status: text,
                        dispatchState: text,
                        sourceKey: text,
                        purpose: { type: 'jsonb', nullable: true },
                        agentExecutionId: text,
                        xpertId: text,
                        startedAt: { type: 'timestamptz', nullable: true },
                        completedAt: { type: 'timestamptz', nullable: true },
                        outputSummary: text,
                        error: text
                    }
                })
            ]
        })
        await db.initialize()
        await db.query(`CREATE SCHEMA "${schema}"`)
        await db.synchronize()
        await db
            .getRepository(AgentRuntimeBindingEntity)
            .insert({ id: bindingId, ...scope, enabled: true, workspaceIds: [workspaceId] })
        await db
            .getRepository(ExecutionTaskControl)
            .insert({ id: randomUUID(), ...scope, kind: 'execution', attempts: [native, continuation] })
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query(`DROP SCHEMA "${schema}" CASCADE`)
            await db.destroy()
        }
    })
    beforeEach(async () => {
        await db.getRepository(ProjectPipelineNativeGrantEntity).clear()
        await db.getRepository(ProjectPipelineOperationEntity).clear()
        await db.getRepository(AgentInvocationEntity).clear()
        await db.getRepository(XpertProjectTaskExecution).clear()
        await db.getRepository(XpertProjectTask).clear()
    })
    async function delegate(
        parentId: string,
        attempt = 1,
        change?: (invocation: AgentInvocation) => void,
        identity: { taskId?: string; conversationId?: string } = {}
    ) {
        const id = randomUUID(),
            executionId = randomUUID(),
            childTaskId = identity.taskId ?? randomUUID(),
            childConversationId = identity.conversationId ?? conversationId
        const invocation: AgentInvocation = {
            id,
            revision: 1,
            status: 'failed',
            error: 'Reconnecting: network unavailable',
            createdAt: '2026-12-04T00:00:00Z',
            updatedAt: '2026-12-04T00:01:00Z',
            completedAt: '2026-12-04T00:01:00Z',
            progress: { startedAt: '2026-12-04T00:00:00Z' },
            activity: { version: 1, presentation: 'coding' },
            scope: {
                ...scope,
                userId: context.actor.userId,
                workspaceId,
                projectId: context.projectId,
                conversationId: childConversationId,
                parentExecutionId: parentId,
                callerAgentKey: 'engineer'
            },
            request: {
                target: {
                    bindingId,
                    provider: attempt === 4 ? 'claude-computer' : 'codex-computer',
                    reference: 'agent',
                    revision: '1',
                    configuration: {}
                },
                callId: randomUUID(),
                input: { prompt: 'private prompt' },
                dispatch: {
                    version: 1,
                    requestId: randomUUID(),
                    sourceMessageId: randomUUID(),
                    replyTo: {
                        xpertId: randomUUID(),
                        agentKey: 'engineer',
                        conversationId: childConversationId,
                        threadId: randomUUID()
                    },
                    projectTask: {
                        projectId: context.projectId,
                        projectTaskId: childTaskId,
                        taskExecutionId: executionId,
                        purpose: { type: 'implementation' },
                        specification: {
                            digest: 'digest',
                            specification: { version: 1, title: 'Work', requirements: ['Finish'], steps: [] }
                        }
                    }
                }
            }
        }
        change?.(invocation)
        await db
            .getRepository(XpertProjectTask)
            .save({ id: childTaskId, ...scope, projectId: context.projectId, title: 'Same title' })
        await db.getRepository(XpertProjectTaskExecution).insert({
            id: executionId,
            ...scope,
            projectId: context.projectId,
            taskId: childTaskId,
            invocationId: id,
            conversationId: childConversationId,
            attempt,
            status: 'queued'
        })
        await db
            .getRepository(AgentInvocationEntity)
            .save(
                Object.assign(new AgentInvocationEntity(), { id, ...scope, ownerId: context.actor.userId, invocation })
            )
        return { id, executionId, invocation }
    }
    const reserve = (executionId: string, conversation: string, round = roundId) =>
        db.getRepository(ProjectPipelineNativeGrantEntity).insert({
            id: randomUUID(),
            ...scope,
            createdById: context.actor.userId,
            projectId: context.projectId,
            instanceId,
            roundId: round,
            nodeInstanceId,
            executionId,
            conversationId: conversation,
            consumedAt: new Date()
        })
    it('projects only the owned dispatch interval for legacy task runs without granting coding activity access', async () => {
        const owner = await delegate(previousNative)
        const attempts = db.getRepository(XpertProjectTaskExecution)
        await attempts.update(owner.executionId, { agentExecutionId: native })
        const legacy = await delegate(native, 1, (a) => {
            delete a.activity
        })
        const malformed = await delegate(native, 2, (a) => {
            delete a.activity
            a.scope.conversationId = randomUUID()
        })
        const other = await delegate(native, 3, (a) => {
            delete a.activity
        })
        await db.getRepository(AgentInvocationEntity).update(other.id, { ownerId: randomUUID() })
        const foreign = await delegate(native, 4, (a) => {
            delete a.activity
            a.scope.workspaceId = randomUUID()
        })
        const toRow = (item: typeof legacy) => ({
            ...parent,
            id: item.executionId,
            invocationId: item.id,
            runtimeProvider: 'codex-computer'
        })
        const read = () => readTimelineParents(db.manager, context, [legacy, malformed, other, foreign].map(toRow))
        const links = await read()
        expect([...links]).toEqual([
            [legacy.executionId, { parentAttemptId: owner.executionId, registeredAt: legacy.invocation.createdAt }]
        ])
        const timelineParent = links.get(legacy.executionId)
        const item = { ...toRow(legacy), timelineParent }
        expect(instanceToPlain(executionSummaryDto(item)).timelineParent).toEqual(timelineParent)
        expect((await readProjectTaskDelegations(db.manager, context, [parent])).size).toBe(0)
        await attempts.update(owner.executionId, { projectId: randomUUID() })
        expect((await read()).size).toBe(0)
        await attempts.update(owner.executionId, { projectId: context.projectId })
        await attempts.update(malformed.executionId, { agentExecutionId: native })
        expect((await read()).size).toBe(0)
        await attempts.update(malformed.executionId, { agentExecutionId: previousNative })
        await db.getRepository(AgentRuntimeBindingEntity).update(bindingId, { enabled: false })
        try {
            expect((await read()).size).toBe(0)
        } finally {
            await db.getRepository(AgentRuntimeBindingEntity).update(bindingId, { enabled: true })
        }
    })
    it('includes all 23 attempts after manual recovery while isolating reuse of the same task in another round', async () => {
        const childTask = randomUUID(),
            recoveredRoot = randomUUID(),
            laterConversation = randomUUID()
        await reserve(native, conversationId)
        await reserve(previousNative, laterConversation, randomUUID())
        for (let attempt = 1; attempt <= 23; attempt++)
            await delegate(attempt <= 7 ? native : recoveredRoot, attempt, undefined, { taskId: childTask })
        await delegate(previousNative, 24, undefined, { taskId: childTask, conversationId: laterConversation })
        await delegate(randomUUID(), 25, undefined, { taskId: childTask, conversationId: laterConversation })
        await delegate(recoveredRoot, 1) // A different task in the same conversation is not a retry.
        const result = await readProjectTaskDelegations(db.manager, context, [parent, old])
        expect(result.get(parent.id)?.map((item) => item.attempt)).toEqual(Array.from({ length: 23 }, (_, i) => i + 1))
        expect(new Set(result.get(parent.id)?.map((item) => item.id)).size).toBe(23)
        expect(result.get(old.id)?.map((item) => item.attempt)).toEqual([24, 25])
        // Paging away the other parent must not change round ownership.
        expect((await readProjectTaskDelegations(db.manager, context, [parent])).get(parent.id)).toEqual(
            result.get(parent.id)
        )
    })
    it('does not infer recovery ownership from conversations reserved for multiple rounds or nodes', async () => {
        const childTask = randomUUID()
        await reserve(native, conversationId)
        await reserve(previousNative, conversationId, randomUUID())
        const first = await delegate(native, 1, undefined, { taskId: childTask })
        await delegate(randomUUID(), 2, undefined, { taskId: childTask })
        const otherRound = await delegate(previousNative, 3, undefined, { taskId: childTask })
        const result = await readProjectTaskDelegations(db.manager, context, [parent])
        expect(result.get(parent.id)?.map((item) => item.id)).toEqual([first.executionId])
        expect(result.get(parent.id)?.some((item) => item.id === otherRound.executionId)).toBe(false)
    })
    it('supports dispatched platform Assistant reservations without exposing their input', async () => {
        const childTask = randomUUID()
        await db.getRepository(ProjectPipelineOperationEntity).insert({
            id: randomUUID(),
            ...scope,
            projectId: context.projectId,
            instanceId,
            roundId,
            nodeInstanceId,
            kind: 'operation',
            context,
            dispatchStartedAt: new Date(),
            assistantIntent: { executionId: native, conversationId }
        })
        await delegate(native, 1, undefined, { taskId: childTask })
        await delegate(randomUUID(), 2, undefined, { taskId: childTask })
        expect(
            (await readProjectTaskDelegations(db.manager, context, [parent]))
                .get(parent.id)
                ?.map((item) => item.attempt)
        ).toEqual([1, 2])
    })
    it('retains all providers/retries, joins continuations, and scopes nested history to the exact pipeline round', async () => {
        const first = await delegate(native, 1)
        await delegate(continuation, 2)
        await delegate(continuation, 3)
        await delegate(continuation, 4)
        const previous = await delegate(previousNative)
        await delegate(randomUUID()) // Same title and time do not imply ownership.
        const result = await db.transaction('REPEATABLE READ', (manager) =>
            readProjectTaskDelegations(manager, context, [old, parent])
        )
        expect(result.get(parent.id)?.map((item) => item.attempt)).toEqual([1, 2, 3, 4])
        expect(result.get(parent.id)?.map((item) => item.runtimeProvider)).toEqual([
            'codex-computer',
            'codex-computer',
            'codex-computer',
            'claude-computer'
        ])
        expect(result.get(old.id)?.map((item) => item.id)).toEqual([previous.executionId])
        expect(parent.status).toBe('succeeded')
        expect(result.get(parent.id)?.every((item) => item.invocationStatus === 'failed')).toBe(true)
        const executions = [old, parent].map((item) => ({ ...item, delegations: result.get(item.id) }))
        const attributed = attributePipelineExecutions([{ id: 'node', taskIds: [taskId] }], 'round-2', executions, [
            { nodeInstanceId: 'node', roundId: 'round-1', agentExecutionId: previousNative },
            { nodeInstanceId: 'node', roundId: 'round-2', agentExecutionId: native }
        ])
        const current = executions.filter((item) => attributed.nodes[0].executionIds?.includes(item.id))
        expect(current).toHaveLength(1)
        expect(current[0].delegations).toHaveLength(4)
        const dto = instanceToPlain(executionSummaryDto(current[0]))
        expect(dto.delegations[0].id).toBe(first.executionId)
        expect(JSON.stringify(dto)).not.toMatch(/private prompt|configuration|specification|tenantId|ownerId/)
    })
    it('excludes foreign owners/scopes, broken references, revoked bindings and non-coding invocations', async () => {
        const valid = await delegate(native)
        await delegate(native, 2, (item) => {
            item.scope.userId = randomUUID()
        })
        await delegate(native, 3, (item) => {
            item.scope.projectId = randomUUID()
        })
        await delegate(native, 4, (item) => {
            item.scope.tenantId = randomUUID()
        })
        await delegate(native, 5, (item) => {
            item.request.dispatch.projectTask.taskExecutionId = randomUUID()
        })
        await delegate(native, 6, (item) => {
            item.scope.conversationId = randomUUID()
        })
        await delegate(native, 7, (item) => {
            item.scope.workspaceId = randomUUID()
        })
        await delegate(native, 8, (item) => {
            delete item.activity
        })
        const privateRun = await delegate(native)
        await db.getRepository(AgentInvocationEntity).update(privateRun.id, { ownerId: randomUUID() })
        expect(
            (await readProjectTaskDelegations(db.manager, context, [parent])).get(parent.id)?.map((item) => item.id)
        ).toEqual([valid.executionId])
        expect(
            (
                await readProjectTaskDelegations(
                    db.manager,
                    { ...context, actor: { ...context.actor, organizationId: randomUUID() } },
                    [parent]
                )
            ).size
        ).toBe(0)
        await db.getRepository(AgentRuntimeBindingEntity).update(bindingId, { enabled: false })
        expect((await readProjectTaskDelegations(db.manager, context, [parent])).size).toBe(0)
        await db.getRepository(AgentRuntimeBindingEntity).update(bindingId, { enabled: true })
    })
    it('resolves native Assistant Invocation handles without confusing them with delegated CLI handles', async () => {
        const child = await delegate(continuation)
        const nativeInvocation = structuredClone(child.invocation)
        nativeInvocation.id = randomUUID()
        nativeInvocation.request.target.provider = 'xpert-task'
        nativeInvocation.handle = { sessionId: conversationId, runId: native }
        delete nativeInvocation.activity
        await db.getRepository(AgentInvocationEntity).save(
            Object.assign(new AgentInvocationEntity(), {
                id: nativeInvocation.id,
                ...scope,
                ownerId: context.actor.userId,
                invocation: nativeInvocation
            })
        )
        const owner = { ...parent, agentExecutionId: undefined, invocationId: nativeInvocation.id }
        expect(
            (await readProjectTaskDelegations(db.manager, context, [owner])).get(parent.id)?.map((item) => item.id)
        ).toEqual([child.executionId])
        expect(
            (await readProjectTaskDelegations(db.manager, context, [{ ...owner, runtimeProvider: 'codex-computer' }]))
                .size
        ).toBe(0)
    })
    it('refreshes task index version when only delegated status changes', async () => {
        const child = await delegate(native)
        const version = async () => {
            const children = await readProjectTaskDelegations(db.manager, context, [parent])
            const graph: ProjectTaskGraph = {
                projectId: context.projectId,
                cursor: '',
                diagnostics: [],
                tasks: [
                    {
                        id: taskId,
                        title: 'Parent',
                        status: 'done',
                        kind: 'task',
                        parentTaskId: null,
                        predecessorIds: [],
                        providerKey: null,
                        sourceKey: null,
                        revision: 1,
                        plannedStartAt: null,
                        plannedEndAt: null,
                        estimatedDurationMs: null,
                        actualStartAt: null,
                        actualEndAt: null,
                        diagnostic: null,
                        assigneeXpertId: null
                    }
                ],
                executions: [{ ...parent, delegations: children.get(parent.id) }]
            }
            return taskIndexDto(graph)[0].executionVersion
        }
        const before = await version()
        child.invocation.status = 'waiting'
        await db
            .getRepository(AgentInvocationEntity)
            .save(Object.assign(new AgentInvocationEntity(), { id: child.id, invocation: child.invocation }))
        expect(await version()).not.toBe(before)
    })
})
