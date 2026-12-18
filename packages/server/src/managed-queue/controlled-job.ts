// A transport redelivery cannot prove that an earlier handler exited.
// Keep the durable claim on ambiguous failure; only the real handler's return settles it.
import type { ControlledJobIdentity } from './managed-queue-job-id'
import { parseControlledEnvelope, readControlledPublication, verifyControlledDelivery } from './managed-queue-envelope'
import { DelayedError, UnrecoverableError, Job } from 'bullmq'
import { TaskControlRunner } from '../task-control/task-control.runner'
import { TaskControlStore, TaskControlRejected } from '../task-control/task-control.store'
import type { TaskControlContext } from '@xpert-ai/plugin-sdk'
import type { ManagedQueueEnvelope } from './constants'

export async function readControlledTarget(store: TaskControlStore, identity: ControlledJobIdentity) {
	const target = await store.read(identity.targetId)
	if (!target) return null
	const { registration } = identity
	if (
		target.id !== identity.targetId ||
		target.tenantId !== registration.tenantId ||
		target.organizationId !== registration.organizationId ||
		target.kind !== registration.kind ||
		target.resourceId !== registration.resourceId
	)
		throw new TaskControlRejected('scope')
	return target
}

export async function verifyAdmittedJob(store: TaskControlStore, job: Job<ManagedQueueEnvelope>) {
	const envelope = parseControlledEnvelope(job.data)
	const publication = readControlledPublication(await store.publication(envelope.control.targetId))
	job.data = verifyControlledDelivery(job, publication, envelope)
	const target = await readControlledTarget(store, publication.identity)
	if (!target) throw new TaskControlRejected('missing')
	return { identity: publication.identity, target }
}

export type AdmittedJob = Awaited<ReturnType<typeof verifyAdmittedJob>>

export async function runControlledJob(
	store: TaskControlStore,
	runner: TaskControlRunner,
	job: Job<ManagedQueueEnvelope>,
	admitted: AdmittedJob,
	handler: (control: TaskControlContext) => Promise<void>
) {
	const { target } = admitted
	try {
		await runner.run({ version: 2, targetId: target.id }, handler)
	} catch (error) {
		if (!(error instanceof TaskControlRejected)) throw error
		const current = await store.read(target.id)
		if (current.state === 'completed') {
			if (current.outcome === 'failed')
				throw new UnrecoverableError('The original handler failed; automatic replay withheld')
			return
		}
		if (error.reason === 'terminated' && !current.claim) {
			await store.receipt(target.id, 'completed')
			return
		}
		if (error.reason === 'paused' || error.reason === 'claimed' || error.reason === 'terminated') {
			await job.moveToDelayed(Date.now() + (error.reason === 'paused' ? 5000 : 30000), job.token)
			throw new DelayedError()
		}
		throw error
	}
}
