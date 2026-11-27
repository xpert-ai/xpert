import type { ProjectPipelineExtensionDescriptor } from '@xpert-ai/contracts'
import type {
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'
import { pipelineRunTimedOut } from './pipeline-run-timeout'

/**
 * Returns the first reason a regular retry is blocked, or null when it may proceed.
 * A retry requires a confirmed failure on the latest attempt, an available attempt and time left on any run deadline.
 */
export function pipelineRetryReason(
    operation: ProjectPipelineOperationEntity,
    node: ProjectPipelineNodeEntity,
    run: ProjectPipelineRunEntity,
    descriptor: ProjectPipelineExtensionDescriptor | undefined,
    attempts: number,
    now: Date
): string | null {
    if (
        operation.kind !== 'operation' ||
        descriptor?.kind !== 'operation' ||
        descriptor.retry !== 'after_confirmed_failure' ||
        operation.state !== 'failed' ||
        operation.receipt?.status !== 'failed' ||
        !operation.terminalObservedAt ||
        (operation.leaseExpiresAt && operation.leaseExpiresAt > now) ||
        node.projection.state.lifecycle !== 'failed' ||
        node.disposition !== 'active'
    )
        return 'OPERATION_RETRY_UNSAFE'
    const limits = run.bindingSnapshot?.limits
    if (!limits || attempts !== operation.attempt || attempts >= limits.maxTechnicalAttemptsPerNode)
        return 'ATTEMPT_LIMIT_EXCEEDED'
    if (pipelineRunTimedOut(run.createdAt, now, limits.runTimeoutMinutes)) return 'RUN_TIME_LIMIT_EXCEEDED'
    return null
}
