import type { EntityManager } from 'typeorm'
import { projectTaskDecisionSchema } from '@xpert-ai/contracts'
import type { ProjectTaskAcceptanceReceipt } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity } from '../../../agent-invocation/invocation.entity'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { projectTaskRuntimeError } from '../../runtime/project-task-runtime.errors'

// The caller authorizes Project access. Historical reads use the recorded decision,
// not today's task status, requirement text, latest attempt or current Artifact version.
export async function readRecordedTaskAcceptance(
    manager: EntityManager,
    task: XpertProjectTask,
    decisionId: string
): Promise<ProjectTaskAcceptanceReceipt | null> {
    const raw = task.decisions?.find((entry) => entry.requestId === decisionId)
    if (!raw) return null
    const decision = projectTaskDecisionSchema.parse(raw)
    if (decision.taskId !== task.id) throw projectTaskRuntimeError('Evidence')
    if (decision.outcome !== 'accept') return null
    const scope = { tenantId: task.tenantId, organizationId: task.organizationId, projectId: task.projectId }
    const attempt = await manager.findOneBy(XpertProjectTaskExecution, {
        ...scope,
        id: decision.implementationExecutionId
    })
    if (
        !attempt?.invocationId ||
        attempt.purpose?.type !== 'implementation' ||
        (attempt.taskId !== task.id && attempt.purpose.coordination?.taskId !== task.id)
    )
        throw projectTaskRuntimeError('Evidence')
    const invocation = await manager.findOneBy(AgentInvocationEntity, {
        tenantId: task.tenantId,
        organizationId: task.organizationId,
        id: attempt.invocationId,
        ownerId: attempt.createdById
    })
    const reference = invocation?.invocation.request.dispatch?.projectTask
    const conversationId = invocation?.invocation.scope.conversationId
    if (
        !conversationId ||
        invocation.invocation.scope.projectId !== task.projectId ||
        reference?.projectId !== task.projectId ||
        reference.projectTaskId !== attempt.taskId ||
        reference.taskExecutionId !== attempt.id
    )
        throw projectTaskRuntimeError('Evidence')
    let review: ProjectTaskAcceptanceReceipt['review'] = null
    if (decision.reviewExecutionId) {
        const execution = await manager.findOneBy(XpertProjectTaskExecution, {
            ...scope,
            id: decision.reviewExecutionId
        })
        const purpose = execution?.purpose
        if (
            purpose?.type !== 'review' ||
            purpose.implementationExecutionId !== attempt.id ||
            purpose.implementationInvocationId !== attempt.invocationId ||
            execution.invocationId !== decision.reviewResult?.invocationId ||
            !decision.reviewResult
        )
            throw projectTaskRuntimeError('Evidence')
        review = {
            executionId: execution.id,
            mode: purpose.mode ?? 'evidence_only',
            reportDigest: decision.reviewResult.sha256
        }
    }
    return {
        projectId: task.projectId,
        taskId: task.id,
        taskRevision: decision.taskRevision,
        conversationId,
        decisionId: decision.requestId,
        review,
        artifacts: decision.evidence.flatMap((item) =>
            item.type === 'artifact' ? [{ artifactId: item.artifactId, versionId: item.versionId }] : []
        )
    }
}
