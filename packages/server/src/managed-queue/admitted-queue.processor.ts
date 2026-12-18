import { Injectable, ServiceUnavailableException } from '@nestjs/common'
import { Processor } from '@nestjs/bullmq'
import { DelayedError, type Job } from 'bullmq'
import { verifyAdmittedJob } from './controlled-job'
import { ControlRuntimeAdmissionService, TaskControlRunner, TaskControlStore } from '../task-control'
import { ManagedQueueIdentityAdapter } from './managed-queue-identity.adapter'
import { ManagedQueueHandlerRegistryService } from './managed-queue-handler-registry.service'
import {
	ManagedQueueProcessor,
	managedQueuePoolAutorun,
	MANAGED_QUEUE_WORKER_CONCURRENCY,
	SANDBOX_BROWSER_EXECUTOR_CONCURRENCY
} from './managed-queue.processor'
import {
	MANAGED_QUEUE_ADMITTED_NAME,
	MANAGED_QUEUE_ADMITTED_BROWSER_NAME,
	type ManagedQueueEnvelope
} from './constants'

async function admit(
	store: TaskControlStore,
	admission: ControlRuntimeAdmissionService,
	job: Job<ManagedQueueEnvelope>
) {
	const admitted = await verifyAdmittedJob(store, job)
	try {
		await admission.requireLocal('managedQueue', admitted.target.drainOnPause)
		return admitted
	} catch (error) {
		if (!(error instanceof ServiceUnavailableException)) throw error
		await job.moveToDelayed(Date.now() + 1000, job.token)
		throw new DelayedError()
	}
}

@Injectable()
@Processor(MANAGED_QUEUE_ADMITTED_NAME, {
	concurrency: MANAGED_QUEUE_WORKER_CONCURRENCY,
	autorun: managedQueuePoolAutorun('default')
})
export class AdmittedManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		private readonly taskStore: TaskControlStore,
		runner: TaskControlRunner,
		private readonly admission: ControlRuntimeAdmissionService
	) {
		super(registry, identities, taskStore, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		const admitted = await admit(this.taskStore, this.admission, job)
		return this.processForPool(job, 'default', admitted)
	}
}

@Injectable()
@Processor(MANAGED_QUEUE_ADMITTED_BROWSER_NAME, {
	concurrency: SANDBOX_BROWSER_EXECUTOR_CONCURRENCY,
	autorun: managedQueuePoolAutorun('sandbox-browser')
})
export class AdmittedBrowserManagedQueueProcessor extends ManagedQueueProcessor {
	constructor(
		registry: ManagedQueueHandlerRegistryService,
		identities: ManagedQueueIdentityAdapter,
		private readonly taskStore: TaskControlStore,
		runner: TaskControlRunner,
		private readonly admission: ControlRuntimeAdmissionService
	) {
		super(registry, identities, taskStore, runner)
	}
	async process(job: Job<ManagedQueueEnvelope>) {
		const admitted = await admit(this.taskStore, this.admission, job)
		return this.processForPool(job, 'sandbox-browser', admitted)
	}
}
