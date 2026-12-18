import type { ManagedQueueExecutionPool } from '@xpert-ai/plugin-sdk'
import type { Job } from 'bullmq'
import { taskControlId, TaskControlRejected, type TaskControlScope } from '../task-control/task-control.store'
import type { ManagedQueueEnvelope } from './constants'

export function requireJobId(jobId: string) {
	if (!jobId || jobId !== jobId.trim()) throw new TaskControlRejected('scope')
	return jobId
}

// BullMQ deduplicates across a whole physical queue. Only a scoped, stable key may cross that boundary.
// Keep the original ID in the publication so handlers and snapshots see exactly the same business ID.
export function controlledJobIdentity(scope: TaskControlScope, pool: ManagedQueueExecutionPool, jobId: string) {
	if (!scope.tenantId) throw new TaskControlRejected('scope')
	requireJobId(jobId)
	const registration = {
		tenantId: scope.tenantId,
		organizationId: scope.organizationId ?? null,
		kind: 'managed-queue' as const,
		resourceId: pool + '/' + jobId
	}
	const targetId = taskControlId(registration)
	return { registration, pool, targetId, transportId: `xpert-mq-v3-${targetId}`, jobId }
}

export type ControlledJobIdentity = ReturnType<typeof controlledJobIdentity>

export function managedJobFields(job: Job<ManagedQueueEnvelope>, logicalId?: string) {
	return {
		id: logicalId ?? String(job.id),
		name: job.data.jobName,
		attemptsMade: job.attemptsMade,
		opts: { ...job.opts, ...(logicalId !== undefined ? { jobId: logicalId } : {}) }
	}
}
