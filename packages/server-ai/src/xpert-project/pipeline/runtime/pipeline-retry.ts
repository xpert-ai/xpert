import type { ProjectPipelineExtensionDescriptor } from '@xpert-ai/contracts'
import type {
    ProjectPipelineNodeEntity,
    ProjectPipelineOperationEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'
import { pipelineRunTimedOut } from './pipeline-run-timeout'

/** Shared by normal and administrator retries. Recovery of evidence has no replay authority. */
export function permitsPipelineReplay(
    operation: ProjectPipelineOperationEntity,
    descriptor: ProjectPipelineExtensionDescriptor
) {
    if (
        operation.cancelRequestedAt ||
        descriptor.kind !== 'operation' ||
        descriptor.retry !== 'after_confirmed_failure'
    )
        return false
    const receipt = operation.receipt
    if (receipt?.status !== 'failed') return false
    if (receipt.code === 'ASSISTANT_OWNER_LOST_UNCONFIRMED') return false
    const control = receipt.control
    if (control?.source !== 'platform' || control.desired !== 'terminated')
        return receipt.code !== 'ASSISTANT_OWNER_LOST'
    return (
        receipt.code === 'ASSISTANT_OWNER_LOST' &&
        receipt.execution?.kind === 'assistant_task' &&
        control.state === 'settled' &&
        control.subject.id === operation.id &&
        control.executionId === operation.id &&
        receipt.execution.executionId === operation.id &&
        receipt.execution.status === 'failed' &&
        (descriptor.effects === 'read_only' ||
            (descriptor.effects === 'isolated_write' && descriptor.idempotency === 'keyed_receipt'))
    )
}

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
        !permitsPipelineReplay(operation, descriptor) ||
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
