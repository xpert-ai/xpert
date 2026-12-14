import { ProjectTaskFileDeliveryService } from './project-task-file-delivery.service'
import { createHash } from 'node:crypto'
import { ProjectReviewEnvironment } from '../review/project-review.environment'
// Invariants: only the responsible caller or an authorized human can decide business completion.
// Execution must be settled, but its exit status does not decide business acceptance.
// A decision, its evidence and the task CAS commit together; retries return the original decision.
// Runtime inspection runs before the project lock; persisted revisions are rechecked under that lock.
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { In, Repository } from 'typeorm'
import {
    ProjectTaskDecisionInput,
    ProjectTaskDecisionToolInput,
    projectTaskDecisionInputSchema,
    projectTaskDecisionSchema
} from '@xpert-ai/contracts'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { sameInvocationData } from '../../agent-invocation/invocation-runtime'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectTask } from '../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../entities/project-task-execution.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { assertOrdinaryTask } from '../services/project-task-ownership'
import { ProjectTaskCaller } from './project-task-dispatch.schema'
import { ProjectTaskRuntimeContextService } from './project-task-runtime-context.service'
import {
    coordinationContext,
    decisionImplementationTask,
    implementationReviews,
    reviewImplementationTask
} from './project-task-review-subtasks'
import { implementationEvidence, reviewReport } from './project-task-evidence'
import { diagnoseReviewReport } from './project-task-review-report-diagnostic'
import { projectTaskRuntimeError } from './project-task-runtime.errors'
import { holdsProjectTaskReservation } from './project-task-reservation'
import { invocationCanRelease } from '../../agent-invocation/invocation-control-evidence'
import {
    decisionBinding,
    decisionRef,
    parseDecisionRef,
    taskCanReceiveDecision,
    ProjectTaskDecisionReferenceError
} from './project-task-decision-reference'

@Injectable()
export class ProjectTaskDecisionService {
    constructor(
        @InjectRepository(XpertProjectTask) private readonly tasks: Repository<XpertProjectTask>,
        private readonly access: XpertProjectAccessService,
        private readonly context: ProjectTaskRuntimeContextService,
        private readonly factory: AgentInvocationFactoryService,
        private readonly reviews: ProjectReviewEnvironment,
        private readonly fileDelivery: ProjectTaskFileDeliveryService
    ) {}

    async decideReference(
        projectId: string,
        input: ProjectTaskDecisionToolInput & { requestId: string },
        caller?: ProjectTaskCaller
    ) {
        await this.access.assertCanEdit(projectId)
        if (caller) await this.context.resolve(projectId, caller)
        const actor = this.context.actor()
        const reference = parseDecisionRef(input.decisionRef)
        const task = await this.tasks.findOne({
            where: {
                id: reference.taskId,
                projectId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId
            },
            relations: ['steps']
        })
        if (!task) throw projectTaskRuntimeError('NotFound')
        assertOrdinaryTask(task)
        const previous = task.decisions?.find((item) => item.requestId === input.requestId)
        if (previous) {
            if (decisionRef(previous) !== input.decisionRef)
                throw new ProjectTaskDecisionReferenceError('ContextChanged', task.id)
            const replay = projectTaskDecisionInputSchema.strip().parse(previous)
            // The original command owns replay authorization and rejects changed outcome/reason/checks.
            // Explicit fields preserve the built contract's required shape in this non-strict Zod consumer.
            return this.decide(
                projectId,
                {
                    requestId: replay.requestId,
                    taskId: replay.taskId,
                    expectedRevision: replay.expectedRevision,
                    implementationExecutionId: replay.implementationExecutionId,
                    specificationDigest: replay.specificationDigest,
                    evidence: replay.evidence,
                    reviewExecutionId: replay.reviewExecutionId,
                    outcome: input.outcome,
                    rationale: input.rationale,
                    checks: input.checks ?? []
                },
                caller
            )
        }
        const { binding } = await decisionBinding(this.tasks.manager, actor, task, reference.implementationExecutionId)
        if (decisionRef(binding) !== input.decisionRef)
            throw new ProjectTaskDecisionReferenceError('ContextChanged', task.id)
        const { reviewResult: _reviewResult, ...command } = binding
        return this.decide(
            projectId,
            {
                ...command,
                requestId: input.requestId,
                outcome: input.outcome,
                rationale: input.rationale,
                checks: input.checks ?? []
            },
            caller,
            input.decisionRef
        )
    }

    /**
     * Record an authorized acceptance or rework decision together with the task status change.
     * Runtime inspection may reconcile execution state, so it runs before acquiring the Project lock.
     * The transaction then reloads and validates the task, evidence and inspected invocation revisions;
     * a revision mismatch rejects the decision instead of accepting a stale inspection result.
     * Reusing requestId returns the recorded decision only for the same actor, actor type and input.
     * A child decision does not finish its summary. A summary decision validates the pinned child
     * and commits both histories atomically; acceptance additionally requires completed siblings.
     */
    async decide(
        projectId: string,
        input: ProjectTaskDecisionInput,
        caller?: ProjectTaskCaller,
        observedReference?: string
    ) {
        const actor = this.context.actor()
        // Even a replay must satisfy current project access and caller authorization.
        await this.access.assertCanEdit(projectId)
        const scope = caller ? await this.context.resolve(projectId, caller) : null
        const previousTask = await this.tasks.findOneBy({
            id: input.taskId,
            projectId,
            tenantId: actor.tenantId,
            organizationId: actor.organizationId
        })
        if (!previousTask) throw projectTaskRuntimeError('NotFound')
        assertOrdinaryTask(previousTask)
        const previousDecision = previousTask.decisions
            ?.map((item) => projectTaskDecisionSchema.parse(item))
            .find((item) => item.requestId === input.requestId)
        // A committed request needs neither another inspection nor another Project lock.
        // Reject requestId reuse with a different actor or payload rather than treating it as a retry.
        if (previousDecision) {
            if (
                previousDecision.actorId !== actor.userId ||
                previousDecision.actorType !== (caller?.type ?? 'user') ||
                !sameInvocationData(projectTaskDecisionInputSchema.strip().parse(previousDecision), input)
            )
                throw projectTaskRuntimeError('Conflict')
            return previousDecision
        }
        // Inspect outside the transaction: runtime reconciliation can wait on other services or DB work.
        // Keep the returned revisions, not the rows read before inspect(), which may already be stale.
        const inspected = new Map<string, number>()
        for (const id of [input.implementationExecutionId, input.reviewExecutionId].filter(Boolean)) {
            // Check persisted ownership and caller scope before contacting the captured runtime.
            // The transaction below still validates task/evidence associations against freshly read rows.
            const attempt = await this.tasks.manager.getRepository(XpertProjectTaskExecution).findOneBy({
                id,
                projectId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId
            })
            if (!attempt?.invocationId) throw projectTaskRuntimeError('Evidence')
            const row = await this.tasks.manager.getRepository(AgentInvocationEntity).findOneBy({
                id: attempt.invocationId,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId,
                ownerId: actor.userId
            })
            if (!row || row.invocation.scope.projectId !== projectId) throw projectTaskRuntimeError('Evidence')
            if (
                id === input.implementationExecutionId &&
                scope &&
                (scope.conversationId !== row.invocation.scope.conversationId ||
                    scope.callerAgentKey !== row.invocation.scope.callerAgentKey ||
                    scope.callerXpertId !== row.invocation.scope.callerXpertId ||
                    scope.callerType !== row.invocation.scope.callerType)
            )
                throw projectTaskRuntimeError('Scope')
            const observed = await this.factory.createCapturedApi(row.invocation.scope).inspect(row.id)
            inspected.set(row.id, observed.revision)
            if (id === input.implementationExecutionId && !invocationCanRelease(observed))
                throw new ProjectTaskDecisionReferenceError('CandidatePending', input.taskId)
            if (
                input.outcome === 'accept' &&
                attempt.purpose?.type === 'review' &&
                attempt.purpose.mode === 'execution'
            ) {
                // Avoid environment I/O for an unfinished, malformed or already failing review.
                // The environment adapter owns candidate verification; Project rechecks the same revision under its lock below.
                if (observed.status !== 'succeeded' || !invocationCanRelease(observed))
                    throw projectTaskRuntimeError('State')
                const report = reviewReport(attempt.purpose, observed.result?.text)
                if (!report)
                    throw projectTaskRuntimeError(
                        'ReviewReport',
                        diagnoseReviewReport(attempt.purpose, observed.result?.text)
                    )
                if (!(await this.reviews.verify(row.invocation.scope, row.id)))
                    throw projectTaskRuntimeError('ReviewCandidateChanged')
            }
        }
        await this.fileDelivery.validate(previousTask, input, actor, this.tasks.manager)
        // Only persisted-state validation and the atomic decision/status write belong under the lock.
        return this.tasks.manager.transaction(async (manager) => {
            const where = { tenantId: actor.tenantId, organizationId: actor.organizationId }
            await manager
                .getRepository(XpertProject)
                .findOneOrFail({ where: { ...where, id: projectId }, lock: { mode: 'pessimistic_write' } })
            const task = await manager.getRepository(XpertProjectTask).findOne({
                where: { ...where, projectId, id: input.taskId },
                relations: ['steps'],
                lock: undefined
            })
            if (!task) throw projectTaskRuntimeError('NotFound')
            assertOrdinaryTask(task)
            const decisions = (task.decisions ?? []).map((item) => projectTaskDecisionSchema.parse(item))
            const existing = decisions.find((item) => item.requestId === input.requestId)
            // Another request may have committed this decision while inspection was in flight.
            // Replay it before checking expectedRevision, since that commit advanced the task revision.
            if (existing) {
                if (
                    existing.actorId !== actor.userId ||
                    existing.actorType !== (caller?.type ?? 'user') ||
                    !sameInvocationData(projectTaskDecisionInputSchema.strip().parse(existing), input)
                )
                    throw projectTaskRuntimeError('Conflict')
                return existing
            }
            if (!sameInvocationData(task.fileDelivery ?? null, previousTask.fileDelivery ?? null))
                throw projectTaskRuntimeError('Conflict')
            if (task.revision !== input.expectedRevision || !taskCanReceiveDecision(task))
                throw projectTaskRuntimeError('Conflict')
            const implementation = await decisionImplementationTask(
                manager,
                task,
                actor,
                input.implementationExecutionId,
                input.outcome === 'accept'
            )
            const { latest, invocation } = await implementationEvidence(
                manager,
                implementation,
                actor,
                input.implementationExecutionId,
                input.specificationDigest,
                input.evidence
            )
            if (
                scope &&
                (scope.conversationId !== invocation.scope.conversationId ||
                    scope.callerAgentKey !== invocation.scope.callerAgentKey ||
                    scope.callerXpertId !== invocation.scope.callerXpertId ||
                    scope.callerType !== invocation.scope.callerType)
            )
                throw projectTaskRuntimeError('Scope')
            // Inspection does not lock an invocation; reject a different revision on the transactional read.
            if (inspected.get(invocation.id) !== invocation.revision) throw projectTaskRuntimeError('Conflict')
            if (!invocationCanRelease(invocation))
                throw new ProjectTaskDecisionReferenceError('CandidatePending', task.id)
            // Children can be accepted independently without accepting their summary. Recheck the
            // host-pinned parent so reparenting or changed parent requirements cannot reuse old evidence.
            if (
                implementation.id === task.id &&
                latest.purpose?.type === 'implementation' &&
                !sameInvocationData(
                    await coordinationContext(manager, implementation, actor),
                    latest.purpose.coordination
                )
            )
                throw projectTaskRuntimeError('Evidence')
            const reviews = await implementationReviews(manager, implementation, actor)
            const latestReview = reviews.find(
                (attempt) =>
                    attempt.purpose?.type === 'review' &&
                    attempt.purpose.implementationExecutionId === input.implementationExecutionId
            )
            if (observedReference && latestReview?.id !== input.reviewExecutionId)
                throw new ProjectTaskDecisionReferenceError('ContextChanged', task.id)
            const reviewer = latest.purpose?.type === 'implementation' ? latest.purpose.reviewer : undefined
            if (input.outcome === 'accept' && reviewer && !latestReview)
                throw projectTaskRuntimeError('ReviewerRequired')
            if (input.outcome === 'accept' && latestReview && input.reviewExecutionId !== latestReview.id)
                throw projectTaskRuntimeError('Evidence')
            let reviewResult: { invocationId: string; revision: number; sha256: string } | undefined
            if (input.reviewExecutionId) {
                const review = await manager.getRepository(XpertProjectTaskExecution).findOneBy({
                    ...where,
                    projectId,
                    id: input.reviewExecutionId,
                    createdById: actor.userId
                })
                if (
                    !review?.invocationId ||
                    review.purpose?.type !== 'review' ||
                    review.purpose.implementationExecutionId !== input.implementationExecutionId ||
                    !sameInvocationData(review.purpose.evidence, input.evidence)
                )
                    throw projectTaskRuntimeError('Evidence')
                const reviewTask = await manager.getRepository(XpertProjectTask).findOne({
                    where: { ...where, projectId, id: review.taskId },
                    relations: ['steps']
                })
                if (
                    !reviewTask ||
                    reviewTask.status === 'cancelled' ||
                    (await reviewImplementationTask(manager, reviewTask, actor, review.purpose)).id !==
                        implementation.id
                )
                    throw projectTaskRuntimeError('Evidence')
                const row = await manager
                    .getRepository(AgentInvocationEntity)
                    .findOneBy({ ...where, id: review.invocationId, ownerId: actor.userId })
                if (!row || row.invocation.status !== 'succeeded' || !invocationCanRelease(row.invocation))
                    throw projectTaskRuntimeError('State')
                const reference = row.invocation.request.dispatch?.projectTask
                if (
                    reference?.projectId !== projectId ||
                    reference.projectTaskId !== review.taskId ||
                    reference.taskExecutionId !== review.id ||
                    !sameInvocationData(reference.purpose, review.purpose)
                )
                    throw projectTaskRuntimeError('Evidence')
                // Read the report only from the same review revision returned by inspection.
                if (inspected.get(row.id) !== row.invocation.revision) throw projectTaskRuntimeError('Conflict')
                if (
                    reviewer &&
                    (row.invocation.request.target.bindingId !== reviewer.bindingId ||
                        (review.purpose.mode ?? 'evidence_only') !== reviewer.mode)
                )
                    throw projectTaskRuntimeError('Evidence')
                const report = reviewReport(review.purpose, row.invocation.result?.text)
                // Explain missing report delivery without rewriting the report or deciding its meaning.
                if (!report)
                    throw projectTaskRuntimeError(
                        'ReviewReport',
                        diagnoseReviewReport(review.purpose, row.invocation.result?.text)
                    )
                reviewResult = {
                    invocationId: row.id,
                    revision: row.invocation.revision,
                    sha256: createHash('sha256').update(report.markdown).digest('hex')
                }
                if (input.outcome === 'accept' && review.purpose.mode === 'execution') {
                    // Under the project lock, recheck work that could have changed the candidate after verification.
                    const attempts = await manager.getRepository(XpertProjectTaskExecution).find({
                        where: { ...where, projectId },
                        relations: ['task'],
                        select: {
                            id: true,
                            invocationId: true,
                            agentExecutionId: true,
                            status: true,
                            task: { controlKind: true }
                        }
                    })
                    const ids = attempts.flatMap((attempt) => (attempt.invocationId ? [attempt.invocationId] : []))
                    const records = ids.length
                        ? await manager.getRepository(AgentInvocationEntity).findBy({ ...where, id: In(ids) })
                        : []
                    const invocationById = new Map(records.map((record) => [record.id, record.invocation]))
                    if (
                        attempts.some((attempt) =>
                            holdsProjectTaskReservation(
                                attempt,
                                attempt.invocationId ? invocationById.get(attempt.invocationId) : undefined
                            )
                        )
                    )
                        throw projectTaskRuntimeError('Busy')
                }
            }
            if (observedReference && decisionRef({ ...input, reviewResult }) !== observedReference)
                throw new ProjectTaskDecisionReferenceError('ContextChanged', task.id)
            const decision = projectTaskDecisionSchema.parse({
                ...input,
                actorId: actor.userId,
                actorType: caller?.type ?? 'user',
                executionId: caller?.executionId,
                reviewResult,
                decidedAt: new Date().toISOString(),
                taskRevision: task.revision + 1
            })
            // Commit the decision and status together; CAS prevents overwriting a newer task revision.
            const updated = await manager.getRepository(XpertProjectTask).update(
                { ...where, id: task.id, revision: task.revision },
                {
                    status: input.outcome === 'accept' ? 'done' : 'todo',
                    decisions: [...decisions, decision],
                    revision: task.revision + 1
                }
            )
            if (updated.affected !== 1) throw projectTaskRuntimeError('Conflict')
            // A concurrent child change must roll back the parent decision as well.
            if (implementation.id !== task.id) {
                const childDecision = projectTaskDecisionSchema.parse({
                    ...decision,
                    taskId: implementation.id,
                    expectedRevision: implementation.revision,
                    taskRevision: implementation.revision + 1
                })
                const changed = await manager.getRepository(XpertProjectTask).update(
                    { ...where, id: implementation.id, revision: implementation.revision },
                    {
                        status: input.outcome === 'accept' ? 'done' : 'todo',
                        revision: implementation.revision + 1,
                        decisions: [...(implementation.decisions ?? []), childDecision]
                    }
                )
                if (changed.affected !== 1) throw projectTaskRuntimeError('Conflict')
            }
            return decision
        })
    }
}
