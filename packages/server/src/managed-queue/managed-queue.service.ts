import {
	type ControlledJobIdentity,
	controlledJobIdentity,
	managedJobFields,
	requireJobId
} from './managed-queue-job-id'
import {
	assertOrdinaryEnvelope,
	CONTROL_PROTOCOL,
	parseControlledEnvelope,
	readControlledPublication,
	verifyControlledDelivery
} from './managed-queue-envelope'
import { readControlledTarget } from './controlled-job'
import { queuedInitiatorSchema } from '../core/context/request-initiator'
import {
	MANAGED_QUEUE_TRANSPORT,
	TaskControlStore,
	publicationDiagnostic,
	ControlRuntimeAdmissionService,
	controlAdmissionUnavailable
} from '../task-control'
import { Interval } from '@nestjs/schedule'
import { randomUUID } from 'node:crypto'
import { captureManagedQueueIdentity } from './managed-queue-identity'
import { InjectQueue } from '@nestjs/bullmq'
import { Injectable } from '@nestjs/common'
import type {
	ManagedQueueCancelInput,
	ManagedQueueCancelResult,
	ManagedQueueEnqueueInput,
	ManagedQueueEnqueueResult,
	ManagedQueueExecutionPool,
	ManagedQueueExecutionPoolHealth,
	ManagedQueueJobSnapshot,
	ManagedQueueRemoveOption,
	ManagedQueueRedis,
	ManagedQueueService as ManagedQueueServiceContract
} from '@xpert-ai/plugin-sdk'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { Job, JobsOptions, Queue } from 'bullmq'
import {
	MANAGED_QUEUE_ADMITTED_NAME,
	MANAGED_QUEUE_ADMITTED_BROWSER_NAME,
	MANAGED_QUEUE_PHYSICAL_QUEUE_NAME,
	MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME
} from './constants'
import type { ManagedQueueEnvelope } from './constants'

type LocatedJob =
	| { kind: 'ordinary'; job: Job<ManagedQueueEnvelope> }
	| { kind: 'controlled'; job?: Job<ManagedQueueEnvelope>; identity: ControlledJobIdentity; pending: boolean }

@Injectable()
export class ManagedQueueService implements ManagedQueueServiceContract {
	constructor(
		@InjectQueue(MANAGED_QUEUE_PHYSICAL_QUEUE_NAME)
		private readonly defaultQueue: Queue<ManagedQueueEnvelope>,
		@InjectQueue(MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME)
		private readonly sandboxBrowserQueue: Queue<ManagedQueueEnvelope>,
		private readonly controls: TaskControlStore,
		@InjectQueue(MANAGED_QUEUE_ADMITTED_NAME) private readonly admittedQueue: Queue<ManagedQueueEnvelope>,
		@InjectQueue(MANAGED_QUEUE_ADMITTED_BROWSER_NAME)
		private readonly admittedBrowserQueue: Queue<ManagedQueueEnvelope>,
		private readonly admission: ControlRuntimeAdmissionService
	) {}

	async enqueue<TPayload = unknown>(input: ManagedQueueEnqueueInput<TPayload>): Promise<ManagedQueueEnqueueResult> {
		const executionPool = input.executionPool ?? 'default'
		const { actor, delegation } = captureManagedQueueIdentity(input)
		const origin = RequestContext.currentInitiator()
		const envelope: ManagedQueueEnvelope<TPayload> = {
			pluginName: this.requireValue(input.pluginName, 'pluginName'),
			queueName: this.requireValue(input.queueName, 'queueName'),
			jobName: this.requireValue(input.jobName, 'jobName'),
			payload: input.payload,
			tenantId: input.tenantId ?? null,
			organizationId: input.organizationId ?? null,
			scopeKey: input.scopeKey ?? null,
			userId: actor?.userId ?? input.userId ?? null,
			...(origin?.userId && actor && origin.tenantId === input.tenantId
				? { initiator: queuedInitiatorSchema.parse(origin) }
				: {}),
			...(actor ? { actor } : {}),
			...(delegation ? { delegation } : {}),
			executionPool,
			enqueuedAt: new Date().toISOString()
		}
		// Only explicitly controlled jobs participate in task admission.
		const parent = input.controlPolicy ? await this.controls.producer() : undefined
		if (input.controlPolicy && !parent) throw controlAdmissionUnavailable('protocol')
		if (parent) {
			if (!envelope.tenantId) throw new Error('Controlled queue requires tenant scope')
			const controlContract = input.controlContract?.trim()
			if (!controlContract || controlContract.length > 160) throw controlAdmissionUnavailable('handler')
			await this.admission.requireQueueWorker(
				{
					pluginName: envelope.pluginName,
					queueName: envelope.queueName,
					jobName: envelope.jobName,
					scopeKey: envelope.scopeKey ?? null,
					controlContract
				},
				executionPool,
				input.controlPolicy === 'attached' && input.drainOnPause === true
			)
			const identity = controlledJobIdentity(
				{ tenantId: envelope.tenantId, organizationId: envelope.organizationId },
				executionPool,
				input.jobId ?? randomUUID()
			)
			const { targetId, jobId } = identity
			const registration = {
				...identity.registration,
				parent,
				policy: input.controlPolicy,
				drainOnPause: input.drainOnPause ?? false
			}
			const previous = await this.controls.publication(targetId)
			const controlled = parseControlledEnvelope({
				...envelope,
				enqueuedAt: previous
					? readControlledPublication(previous, identity).envelope.enqueuedAt
					: envelope.enqueuedAt,
				control: { version: 2, targetId },
				controlContract,
				controlProtocol: CONTROL_PROTOCOL
			})
			const options = { jobId, ...this.delayOption(input.delayMs) }
			const task = await this.controls.publish(registration, { envelope: controlled, options })
			if (task.state === 'completed' || task.desired === 'terminated') return { jobId }
			await this.deliver(identity, controlled, options)
			return { jobId }
		}
		const job = await this.queueFor(executionPool).add(envelope.jobName, envelope, this.toJobOptions(input))
		return { jobId: String(job.id) }
	}

	async cancel(input: ManagedQueueCancelInput): Promise<ManagedQueueCancelResult> {
		const jobId = requireJobId(input.jobId)
		const match = await this.findJob(jobId, input.executionPool)
		if (!match) return { success: false, jobId, reason: 'not_found' }
		if (match.kind === 'controlled' && !match.job) {
			if (!match.pending) return { success: false, jobId, reason: 'not_found' }
			await this.controls.change(match.identity.targetId, 'terminated')
			const stopped = await this.controls.settleUnstarted(match.identity.targetId)
			return stopped ? { success: true, jobId, state: 'cancelled' } : { success: false, jobId, reason: 'active' }
		}
		const { job } = match
		const state = await job.getState().catch(() => undefined)
		if (state === 'completed' || state === 'failed') {
			return { success: false, jobId, state, reason: state }
		}
		if (match.kind === 'controlled') await this.controls.change(match.identity.targetId, 'terminated')
		if (state === 'active') {
			return { success: false, jobId, state, reason: 'active' }
		}
		const removableStates = new Set(['waiting', 'delayed', 'prioritized', 'waiting-children', 'paused'])
		if (state && !removableStates.has(state)) {
			return { success: false, jobId, state, reason: 'not_removable' }
		}

		try {
			await job.remove()
			if (match.kind === 'controlled') await this.controls.settleUnstarted(match.identity.targetId)
			return { success: true, jobId, state }
		} catch (error) {
			return {
				success: false,
				jobId,
				state,
				reason: 'failed',
				error: error instanceof Error ? error.message : String(error)
			}
		}
	}

	async getJob<TPayload = unknown>(input: {
		jobId: string
		executionPool?: ManagedQueueExecutionPool
	}): Promise<ManagedQueueJobSnapshot<TPayload> | null> {
		const match = await this.findJob(requireJobId(input.jobId), input.executionPool)
		if (!match?.job) return null
		const { job } = match
		return {
			...managedJobFields(job, match.kind === 'controlled' ? match.identity.jobId : undefined),
			data: job.data.payload as TPayload,
			state: await job.getState().catch(() => undefined),
			failedReason: job.failedReason || undefined,
			timestamp: job.timestamp,
			processedOn: job.processedOn,
			finishedOn: job.finishedOn
		}
	}

	/** Returns Worker readiness without coupling callers to BullMQ queue internals. */
	async getExecutionPoolHealth(input: {
		executionPool: ManagedQueueExecutionPool
	}): Promise<ManagedQueueExecutionPoolHealth> {
		try {
			const workerCount = await this.queueFor(input.executionPool).getWorkersCount()
			return {
				executionPool: input.executionPool,
				available: workerCount > 0,
				workerCount,
				...(workerCount > 0
					? {}
					: {
							warning: `No active Managed Queue worker is consuming the ${input.executionPool} execution pool.`
						})
			}
		} catch (error) {
			return {
				executionPool: input.executionPool,
				available: false,
				workerCount: 0,
				warning: `Unable to inspect the ${input.executionPool} execution pool: ${
					error instanceof Error ? error.message : String(error)
				}`
			}
		}
	}

	async getRedis(): Promise<ManagedQueueRedis> {
		return (await (this.defaultQueue as unknown as { client: Promise<ManagedQueueRedis> })
			.client) as ManagedQueueRedis
	}

	private publishing = false
	@Interval(2000)
	async reconcilePublications() {
		if (this.publishing) return
		this.publishing = true
		try {
			for (const row of await this.controls.publications(MANAGED_QUEUE_TRANSPORT)) {
				let publication: ReturnType<typeof readControlledPublication>
				try {
					publication = readControlledPublication(row)
				} catch (error) {
					await this.controls.published(row.targetId, false, publicationDiagnostic(error))
					continue
				}
				await this.deliver(publication.identity, publication.envelope, publication.options)
			}
		} finally {
			this.publishing = false
		}
	}

	private queueFor(executionPool: ManagedQueueExecutionPool) {
		return executionPool === 'sandbox-browser' ? this.sandboxBrowserQueue : this.defaultQueue
	}

	private admittedQueueFor(pool: ManagedQueueExecutionPool) {
		return pool === 'sandbox-browser' ? this.admittedBrowserQueue : this.admittedQueue
	}

	private async deliver(
		identity: ControlledJobIdentity,
		envelope: ManagedQueueEnvelope,
		options: { delay?: number }
	) {
		try {
			await this.admittedQueueFor(envelope.executionPool).add(envelope.jobName, envelope, {
				...options,
				jobId: identity.transportId,
				attempts: 1,
				removeOnComplete: false,
				removeOnFail: false
			})
			await this.controls.published(identity.targetId, true)
		} catch (error) {
			await this.controls.published(identity.targetId, false, publicationDiagnostic(error))
		}
	}

	/** Pending publications reserve their logical ID even while Redis is unavailable. */
	private async findJob(jobId: string, executionPool?: ManagedQueueExecutionPool): Promise<LocatedJob | null> {
		const pools = executionPool ? [executionPool] : (['default', 'sandbox-browser'] as const)
		const tenantId = RequestContext.currentTenantId()
		const organizationId = RequestContext.getOrganizationId() ?? null
		if (tenantId) {
			for (const pool of pools) {
				const identity = controlledJobIdentity({ tenantId, organizationId }, pool, jobId)
				const target = await readControlledTarget(this.controls, identity)
				if (!target) continue
				const row = await this.controls.publication(identity.targetId)
				if (!row) return { kind: 'controlled', job: undefined, identity, pending: false }
				const publication = readControlledPublication(row, identity)
				const job = await this.admittedQueueFor(pool).getJob(identity.transportId)
				if (job) verifyControlledDelivery(job, publication)
				return { kind: 'controlled', job, identity, pending: !row.publishedAt && target.state === 'queued' }
			}
		}
		for (const pool of pools) {
			const job = await this.queueFor(pool).getJob(jobId)
			if (!job) continue
			assertOrdinaryEnvelope(job.data)
			if (job.data.tenantId && job.data.tenantId !== tenantId) continue
			if ((job.data.organizationId ?? null) !== organizationId) continue
			return { kind: 'ordinary', job }
		}
		return null
	}

	private delayOption(delayMs?: number) {
		return Number.isFinite(delayMs) && delayMs > 0 ? { delay: Math.trunc(delayMs) } : {}
	}

	private toJobOptions(input: ManagedQueueEnqueueInput): JobsOptions {
		return {
			...(input.jobId !== undefined ? { jobId: requireJobId(input.jobId) } : {}),
			...this.delayOption(input.delayMs),
			...(Number.isFinite(input.attempts) && input.attempts > 0 ? { attempts: Math.trunc(input.attempts) } : {}),
			...(input.backoffMs ? { backoff: this.toBackoff(input.backoffMs) } : {}),
			...(input.removeOnComplete !== undefined
				? { removeOnComplete: this.toKeepJobs(input.removeOnComplete) }
				: {}),
			...(input.removeOnFail !== undefined ? { removeOnFail: this.toKeepJobs(input.removeOnFail) } : {})
		}
	}

	private toBackoff(backoff: ManagedQueueEnqueueInput['backoffMs']): JobsOptions['backoff'] {
		if (typeof backoff === 'number') {
			return {
				type: 'fixed',
				delay: backoff
			}
		}
		return {
			type: backoff?.type ?? 'fixed',
			delay: backoff?.delay ?? 0
		}
	}

	private toKeepJobs(option: ManagedQueueRemoveOption): JobsOptions['removeOnComplete'] {
		if (typeof option === 'object' && option !== null) {
			return {
				...option,
				age: option.age ?? 0
			} as JobsOptions['removeOnComplete']
		}
		return option as JobsOptions['removeOnComplete']
	}

	private requireValue(value: string | null | undefined, field: string): string {
		const normalized = `${value ?? ''}`.trim()
		if (!normalized) {
			throw new Error(`ManagedQueue ${field} is required`)
		}
		return normalized
	}
}
