import { queuedInitiatorSchema } from '../core/context/request-initiator'
import { executionDelegationSchema } from '../secret-token/execution-delegation'
import { z } from 'zod'
import type { TaskControlPublication } from '../task-control/task-control-publication.entity'
import { controlAdmissionUnavailable } from '../task-control/control-schema'
import type { ManagedQueueEnvelope } from './constants'
import { MANAGED_QUEUE_TRANSPORT, TaskControlRejected } from '../task-control/task-control.store'
import { isDeepStrictEqual } from 'node:util'
import type { Job } from 'bullmq'
import { controlledJobIdentity, type ControlledJobIdentity } from './managed-queue-job-id'

export const CONTROL_PROTOCOL = 3
const controlledEnvelope = z
	.object({
		pluginName: z.string().min(1),
		queueName: z.string().min(1),
		jobName: z.string().min(1),
		payload: z.unknown(),
		tenantId: z.string().uuid(),
		organizationId: z.string().uuid().nullable().optional(),
		scopeKey: z.string().nullable().optional(),
		userId: z.string().nullable().optional(),
		executionPool: z.enum(['default', 'sandbox-browser']),
		enqueuedAt: z.string().datetime(),
		control: z.object({ version: z.literal(2), targetId: z.string().uuid() }).strict(),
		controlProtocol: z.literal(CONTROL_PROTOCOL),
		controlContract: z
			.string()
			.min(1)
			.max(160)
			.refine((value) => value === value.trim()),
		initiator: queuedInitiatorSchema.optional(),
		actor: z
			.object({
				userId: z.string(),
				tenantId: z.string(),
				organizationId: z.string().nullable().optional(),
				type: z.enum(['user', 'delegated_user', 'service'])
			})
			.strict()
			.optional(),
		delegation: executionDelegationSchema.optional()
	})
	.strict()

type ControlledEnvelope = ManagedQueueEnvelope &
	Required<
		Pick<ManagedQueueEnvelope, 'control' | 'controlContract' | 'controlProtocol' | 'tenantId' | 'executionPool'>
	>

export function parseControlledEnvelope(value: unknown): ControlledEnvelope {
	const parsed = controlledEnvelope.safeParse(value)
	if (!parsed.success) throw controlAdmissionUnavailable('protocol')
	// Zod 3 makes required fields optional in the server's non-strict TypeScript build.
	return parsed.data as ControlledEnvelope
}

const publicationSchema = z
	.object({
		envelope: z.unknown(),
		options: z.object({ jobId: z.string().min(1), delay: z.number().int().nonnegative().optional() }).strict()
	})
	.strict()

/** Only a publication bound to this tenant, pool and logical job can authorize a delivery. */
export function readControlledPublication(
	row: Pick<TaskControlPublication, 'transport' | 'targetId' | 'payload' | 'tenantId' | 'organizationId'>,
	expected?: ControlledJobIdentity
) {
	if (row?.transport !== MANAGED_QUEUE_TRANSPORT) throw controlAdmissionUnavailable('protocol')
	const { envelope: raw, options } = publicationSchema.parse(row.payload)
	const envelope = parseControlledEnvelope(raw)
	const identity = controlledJobIdentity(
		{ tenantId: row.tenantId, organizationId: row.organizationId },
		envelope.executionPool,
		options.jobId
	)
	if (
		(expected && expected.targetId !== row.targetId) ||
		row.targetId !== identity.targetId ||
		envelope.control.targetId !== row.targetId ||
		envelope.tenantId !== row.tenantId ||
		(envelope.organizationId ?? null) !== (row.organizationId ?? null)
	)
		throw new TaskControlRejected('scope')
	return { envelope, identity, options }
}

// Only the payload is a handler checkpoint. Every other field must match the durable publication.
export function verifyControlledDelivery(
	job: Job<ManagedQueueEnvelope>,
	publication: ReturnType<typeof readControlledPublication>,
	envelope = parseControlledEnvelope(job.data)
) {
	if (
		publication.identity.transportId !== job.id ||
		!isDeepStrictEqual({ ...publication.envelope, payload: undefined }, { ...envelope, payload: undefined })
	)
		throw controlAdmissionUnavailable('protocol')
	return envelope
}

export function assertOrdinaryEnvelope(data: ManagedQueueEnvelope) {
	if ('principal' in data || 'control' in data || 'controlContract' in data || 'controlProtocol' in data)
		throw controlAdmissionUnavailable('protocol')
}
