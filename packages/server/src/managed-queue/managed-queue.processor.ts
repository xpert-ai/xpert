import { getConfig } from '@xpert-ai/server-config'
import { TaskControlRunner, TaskControlStore } from '../task-control'
import { runControlledJob } from './controlled-job'
import { parseControlledEnvelope } from './managed-queue.service'
import { MANAGED_QUEUE_CONTROLLED_NAME, MANAGED_QUEUE_CONTROLLED_BROWSER_NAME } from './constants'
import { controlAdmissionUnavailable } from '../task-control/control-schema'
import { Processor, WorkerHost } from '@nestjs/bullmq'
import { Injectable, Logger } from '@nestjs/common'
import type { ManagedQueueExecutionPool, ManagedQueueJob, ManagedQueueJobContext } from '@xpert-ai/plugin-sdk'
import type { Job } from 'bullmq'
import { DelayedError } from 'bullmq'
import { ManagedQueueIdentityAdapter } from './managed-queue-identity.adapter'
import { MANAGED_QUEUE_PHYSICAL_QUEUE_NAME, MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME } from './constants'
import type { ManagedQueueEnvelope } from './constants'
import { ManagedQueueHandlerRegistryService } from './managed-queue-handler-registry.service'

export const MANAGED_QUEUE_WORKER_CONCURRENCY = getConfig().managedQueueOptions?.concurrency ?? 10

@Injectable()
@Processor(MANAGED_QUEUE_PHYSICAL_QUEUE_NAME, {
	concurrency: MANAGED_QUEUE_WORKER_CONCURRENCY,
	autorun: managedQueuePoolAutorun('default')
})
export class ManagedQueueProcessor extends WorkerHost {
	private readonly logger = new Logger(ManagedQueueProcessor.name)

	constructor(
		private readonly registry: ManagedQueueHandlerRegistryService,
		private readonly identities: ManagedQueueIdentityAdapter,
		private readonly controls: TaskControlStore,
		private readonly controlRunner: TaskControlRunner
	) {
		super()
	}

	async process(job: Job<ManagedQueueEnvelope>): Promise<void> {
		return this.processForPool(job, 'default')
	}

	protected async processForPool(
		job: Job<ManagedQueueEnvelope>,
		executionPool: ManagedQueueExecutionPool
	): Promise<void> {
		const envelope = job.data
		if ((envelope.executionPool ?? 'default') !== executionPool) {
			throw new Error(`Managed queue job ${job.id} was delivered to the wrong execution pool`)
		}
		const handler = this.registry.resolve({
			pluginName: envelope.pluginName,
			queueName: envelope.queueName,
			jobName: envelope.jobName,
			scopeKey: envelope.scopeKey,
			controlContract: envelope.controlContract
		})
		if (envelope.controlProtocol === 3 && (!envelope.control || !envelope.controlContract))
			throw controlAdmissionUnavailable('protocol')
		if (envelope.controlProtocol === 3 && !handler) {
			await job.moveToDelayed(Date.now() + 5000, job.token)
			throw new DelayedError()
		}
		if (!handler) {
			throw new Error(
				`No managed queue handler registered for ${envelope.pluginName}/${envelope.queueName}/${envelope.jobName}`
			)
		}

		const managedJob: ManagedQueueJob = {
			id: String(job.id),
			name: envelope.jobName,
			data: envelope.payload,
			attemptsMade: job.attemptsMade,
			opts: job.opts as Record<string, unknown>,
			updateData: async (payload) => {
				await job.updateData({ ...job.data, payload })
				managedJob.data = payload
			}
		}
		await this.identities.run(envelope, async (userId) => {
			const jobContext: ManagedQueueJobContext = {
				pluginName: envelope.pluginName,
				queueName: envelope.queueName,
				jobName: envelope.jobName,
				scopeKey: envelope.scopeKey ?? null,
				tenantId: envelope.tenantId ?? null,
				organizationId: envelope.organizationId ?? null,
				userId
			}

			this.logger.debug(
				`Processing managed queue job ${managedJob.id} ${envelope.pluginName}/${envelope.queueName}/${envelope.jobName}`
			)
			if (envelope.control) {
				await runControlledJob(this.controls, this.controlRunner, job, executionPool, (control) =>
					Promise.resolve(handler(managedJob, { ...jobContext, control }))
				)
			} else await handler(managedJob, jobContext)
		})
	}
}

export const SANDBOX_BROWSER_EXECUTOR_CONCURRENCY = getConfig().managedQueueOptions?.sandboxBrowserConcurrency ?? 1

/** Browser-heavy API-local consumer, isolated in its own pool with a conservative default concurrency. */
@Injectable()
@Processor(MANAGED_QUEUE_SANDBOX_BROWSER_QUEUE_NAME, {
	concurrency: SANDBOX_BROWSER_EXECUTOR_CONCURRENCY,
	autorun: managedQueuePoolAutorun('sandbox-browser')
})
export class SandboxBrowserManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}

	async process(job: Job<ManagedQueueEnvelope>): Promise<void> {
		return this.processForPool(job, 'sandbox-browser')
	}
}

/** Process roles are read through server-config before Nest constructs consumers. */
export function managedQueuePoolAutorun(
	_pool: ManagedQueueExecutionPool,
	options = getConfig().managedQueueOptions
): boolean {
	return options?.autorun ?? true
}

@Injectable()
@Processor(MANAGED_QUEUE_CONTROLLED_NAME, {
	concurrency: MANAGED_QUEUE_WORKER_CONCURRENCY,
	autorun: managedQueuePoolAutorun('default')
})
export class ControlledManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		job.data = parseControlledEnvelope(job.data)
		if (job.data.controlProtocol) throw controlAdmissionUnavailable('protocol')
		return super.process(job)
	}
}

@Injectable()
@Processor(MANAGED_QUEUE_CONTROLLED_BROWSER_NAME, {
	concurrency: SANDBOX_BROWSER_EXECUTOR_CONCURRENCY,
	autorun: managedQueuePoolAutorun('sandbox-browser')
})
export class ControlledBrowserManagedQueueProcessor extends SandboxBrowserManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		controls: TaskControlStore,
		runner: TaskControlRunner
	) {
		super(registry, identities, controls, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		job.data = parseControlledEnvelope(job.data)
		if (job.data.controlProtocol) throw controlAdmissionUnavailable('protocol')
		return super.process(job)
	}
}
