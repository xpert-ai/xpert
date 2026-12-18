import { randomUUID } from 'node:crypto'
import { RequestContext, type ManagedQueueExecutionPool } from '@xpert-ai/plugin-sdk'
import { TaskControlRejected } from '../task-control/task-control.store'
import { controlledJobIdentity } from './managed-queue-job-id'
import { assertOrdinaryEnvelope, parseControlledEnvelope, readControlledPublication } from './managed-queue-envelope'
import { ManagedQueueService } from './managed-queue.service'
import { ManagedQueueProcessor } from './managed-queue.processor'
import { AdmittedManagedQueueProcessor, AdmittedBrowserManagedQueueProcessor } from './admitted-queue.processor'
import { queueIdentityFixture } from './managed-queue-identity.test-fixture'

const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
const jobId = 'document:重算:result:45'
const contract = { pluginName: 'test', queueName: 'content', jobName: 'index', controlContract: 'index/1' }
const input = { ...scope, ...contract, jobId, payload: { page: 1 }, controlPolicy: 'attached' as const }

afterEach(() => jest.restoreAllMocks())

function fixture(pool: ManagedQueueExecutionPool = 'default') {
	const identity = controlledJobIdentity(scope, pool, jobId)
	const makeQueue = () => ({ getJob: jest.fn(), add: jest.fn() })
	const plain = makeQueue(),
		browser = makeQueue(),
		admitted = makeQueue(),
		isolated = makeQueue()
	const queue = pool === 'default' ? admitted : isolated
	const target = { ...identity.registration, id: identity.targetId, state: 'queued', drainOnPause: false }
	const controls = {
		producer: jest.fn().mockResolvedValue({ version: 2, targetId: randomUUID() }),
		publication: jest.fn(),
		publish: jest.fn().mockResolvedValue(target),
		published: jest.fn(),
		publications: jest.fn(),
		read: jest.fn(async (id: string) => (id === identity.targetId ? target : null)),
		change: jest.fn(),
		settleUnstarted: jest.fn().mockResolvedValue(true)
	}
	const admission = { requireQueueWorker: jest.fn(), requireLocal: jest.fn() }
	const service = new ManagedQueueService(
		plain as never,
		browser as never,
		controls as never,
		admitted as never,
		isolated as never,
		admission as never
	)
	const handler = jest.fn()
	const registry = { resolve: jest.fn().mockReturnValue(handler) }
	const runner = { run: jest.fn(async (control, work) => work(control)) }
	const Processor = pool === 'default' ? AdmittedManagedQueueProcessor : AdmittedBrowserManagedQueueProcessor
	const worker = new Processor(
		registry as never,
		queueIdentityFixture().adapter,
		controls as never,
		runner as never,
		admission as never
	)
	const ordinary = new ManagedQueueProcessor(
		registry as never,
		queueIdentityFixture().adapter,
		controls as never,
		runner as never
	)
	const tenant = jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
	const org = jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
	async function publish() {
		expect(await service.enqueue({ ...input, executionPool: pool, delayMs: 42 })).toEqual({ jobId })
		const [registration, payload] = controls.publish.mock.calls[0]
		expect(registration).toMatchObject(identity.registration)
		expect(payload.options).toEqual({ jobId, delay: 42 })
		const row = {
			...scope,
			transport: 'managed-queue-v3' as const,
			targetId: identity.targetId,
			payload: structuredClone(payload),
			publishedAt: null
		}
		controls.publication.mockImplementation(async (id: string) => (id === row.targetId ? row : null))
		const [, data, opts] = queue.add.mock.calls[0]
		const job = {
			id: opts.jobId,
			data,
			opts,
			attemptsMade: 0,
			getState: jest.fn().mockResolvedValue('delayed'),
			remove: jest.fn()
		}
		queue.getJob.mockImplementation(async (id: string) => (id === job.id ? job : undefined))
		return { job, row }
	}
	return {
		service,
		queue,
		plain,
		browser,
		controls,
		worker,
		ordinary,
		handler,
		runner,
		registry,
		identity,
		tenant,
		org,
		publish
	}
}

it('uses one stable, scoped, delimiter-safe transport key for every logical ID shape', () => {
	const ids = ['1', 'mail', 'a:b', 'a:b:c', jobId, 'xpert-mq-v3-raw', randomUUID()]
	const keys = ids.map((id) => controlledJobIdentity(scope, 'default', id).transportId)
	expect(new Set(keys).size).toBe(ids.length)
	for (const key of keys) expect(key).toMatch(/^xpert-mq-v3-[a-f0-9-]+$/)
	const key = controlledJobIdentity(scope, 'default', jobId).transportId
	expect(key).toEqual(keys[4])
	expect(controlledJobIdentity({ ...scope, tenantId: randomUUID() }, 'default', jobId).transportId).not.toEqual(key)
	expect(controlledJobIdentity({ ...scope, organizationId: randomUUID() }, 'default', jobId).transportId).not.toEqual(
		key
	)
	expect(controlledJobIdentity(scope, 'sandbox-browser', jobId).transportId).not.toEqual(key)
	for (const invalid of ['', ' ', ' padded'])
		expect(() => controlledJobIdentity(scope, 'default', invalid)).toThrow(TaskControlRejected)
})

it.each<ManagedQueueExecutionPool>(['default', 'sandbox-browser'])(
	'shares the ID across publication, retry, lookup and execution in %s',
	async (pool) => {
		const f = fixture(pool)
		f.queue.add.mockRejectedValueOnce(new Error('offline'))
		const { job, row } = await f.publish()
		expect(f.controls.published).toHaveBeenCalledWith(
			f.identity.targetId,
			false,
			expect.objectContaining({ retryable: true })
		)
		f.controls.publications.mockResolvedValue([row])
		await f.service.reconcilePublications()
		expect(f.controls.publications.mock.calls).toEqual([['managed-queue-v3']])
		expect(f.queue.add).toHaveBeenCalledTimes(2)
		expect(f.queue.add.mock.calls[1]).toEqual(f.queue.add.mock.calls[0])
		expect(job.opts).toEqual({
			jobId: f.identity.transportId,
			delay: 42,
			attempts: 1,
			removeOnComplete: false,
			removeOnFail: false
		})
		await expect(f.service.getJob({ jobId })).resolves.toMatchObject({
			id: jobId,
			opts: { jobId },
			data: input.payload
		})
		await f.worker.process(job as never)
		expect(f.handler).toHaveBeenCalledWith(
			expect.objectContaining({ id: jobId, opts: expect.objectContaining({ jobId }) }),
			expect.objectContaining({ control: job.data.control })
		)
		expect(f.handler).toHaveBeenCalledTimes(1)
		expect(f.plain.add).not.toHaveBeenCalled()
		expect(f.browser.add).not.toHaveBeenCalled()
	}
)

it('does not expose or cancel the same logical job from another tenant or organization', async () => {
	const f = fixture()
	const { job } = await f.publish()
	f.tenant.mockReturnValue(randomUUID())
	expect(await f.service.getJob({ jobId })).toBeNull()
	expect(await f.service.cancel({ jobId })).toMatchObject({ success: false, reason: 'not_found' })
	f.tenant.mockReturnValue(scope.tenantId)
	f.org.mockReturnValue(randomUUID())
	expect(await f.service.getJob({ jobId })).toBeNull()
	expect(await f.service.cancel({ jobId })).toMatchObject({ success: false, reason: 'not_found' })
	expect(f.controls.change).not.toHaveBeenCalled()
	expect(job.remove).not.toHaveBeenCalled()
	f.org.mockReturnValue(scope.organizationId)
	expect(await f.service.cancel({ jobId, executionPool: 'default' })).toMatchObject({ success: true, jobId })
	expect(f.controls.change).toHaveBeenCalledWith(f.identity.targetId, 'terminated')
	expect(job.remove).toHaveBeenCalledTimes(1)
})

it.each<ManagedQueueExecutionPool>(['default', 'sandbox-browser'])(
	'cancels a pending %s publication without touching a same-name ordinary job',
	async (pool) => {
		const f = fixture(pool)
		const { job } = await f.publish()
		f.queue.getJob.mockResolvedValue(null)
		const plain = pool === 'default' ? f.plain : f.browser
		plain.getJob.mockResolvedValue({ ...job, id: jobId, data: { ...scope } })
		expect(await f.service.getJob({ jobId })).toBeNull()
		expect(await f.service.cancel({ jobId })).toEqual({ success: true, state: 'cancelled', jobId })
		expect(f.controls.change).toHaveBeenCalledWith(f.identity.targetId, 'terminated')
		expect(f.controls.settleUnstarted).toHaveBeenCalledWith(f.identity.targetId)
		expect(plain.getJob).not.toHaveBeenCalled()
		expect(job.remove).not.toHaveBeenCalled()
	}
)

it('never treats an archived, unrelated or invalid publication as cancellable', async () => {
	const f = fixture()
	const { job, row } = await f.publish()
	f.queue.getJob.mockResolvedValue(null)
	f.controls.publication.mockResolvedValueOnce(null)
	await expect(f.service.cancel({ jobId })).resolves.toMatchObject({ success: false, reason: 'not_found' })
	for (const record of [
		{ ...row, transport: 'managed-queue' },
		{ ...row, organizationId: randomUUID() },
		{ ...row, targetId: randomUUID() },
		{ ...row, payload: { ...row.payload, options: { jobId: 'unrelated' } } }
	]) {
		f.controls.publication.mockResolvedValueOnce(record)
		await expect(f.service.cancel({ jobId })).rejects.toThrow()
	}
	f.controls.publication.mockResolvedValueOnce({ ...row, publishedAt: new Date() })
	expect(await f.service.cancel({ jobId })).toMatchObject({ reason: 'not_found' })
	f.controls.read.mockResolvedValueOnce({
		...f.identity.registration,
		id: row.targetId,
		resourceId: 'default/another',
		state: 'queued',
		drainOnPause: false
	})
	await expect(f.service.cancel({ jobId })).rejects.toThrow(TaskControlRejected)
	expect(f.controls.change).not.toHaveBeenCalled()
	expect(f.controls.settleUnstarted).not.toHaveBeenCalled()
	expect(job.remove).not.toHaveBeenCalled()
	expect(f.plain.getJob).not.toHaveBeenCalled()
})

it('does not cross pool or scope boundaries on a pending cancellation, including missing request scope', async () => {
	const f = fixture()
	await f.publish()
	f.queue.getJob.mockResolvedValue(null)
	expect(await f.service.cancel({ jobId, executionPool: 'sandbox-browser' })).toMatchObject({ reason: 'not_found' })
	f.org.mockReturnValue(randomUUID())
	expect(await f.service.cancel({ jobId })).toMatchObject({ reason: 'not_found' })
	f.org.mockReturnValue(scope.organizationId)
	f.tenant.mockReturnValue(randomUUID())
	expect(await f.service.cancel({ jobId })).toMatchObject({ reason: 'not_found' })
	f.tenant.mockReturnValue(undefined)
	f.controls.read.mockClear()
	expect(await f.service.cancel({ jobId })).toMatchObject({ reason: 'not_found' })
	expect(f.controls.read).not.toHaveBeenCalled()
	expect(f.controls.change).not.toHaveBeenCalled()
	expect(f.controls.settleUnstarted).not.toHaveBeenCalled()
})

it('rejects invalid queue metadata before persisting it or dispatching', async () => {
	const f = fixture()
	await expect(f.service.enqueue({ ...input, tenantId: 'bad' })).rejects.toThrow()
	await expect(f.service.enqueue({ ...input, jobId: ' ' + jobId })).rejects.toThrow()
	await expect(f.service.getJob({ jobId: ' ' + jobId })).rejects.toThrow()
	await expect(f.service.cancel({ jobId: jobId + ' ' })).rejects.toThrow()
	expect(f.controls.publish).not.toHaveBeenCalled()
	expect(f.queue.add).not.toHaveBeenCalled()
})

it('does not downgrade a controlled or obsolete envelope to an ordinary job', () => {
	const plain = {
		...scope,
		pluginName: 'test',
		jobName: 'run',
		queueName: 'work',
		payload: {},
		enqueuedAt: new Date().toISOString()
	}
	const control = { version: 2 as const, targetId: randomUUID() }
	expect(() => assertOrdinaryEnvelope(plain)).not.toThrow()
	for (const extra of [{ control }, { controlContract: 'abc' }, { controlProtocol: 3 as const }, { principal: {} }]) {
		expect(() => assertOrdinaryEnvelope({ ...plain, ...extra })).toThrow()
	}
})

it('rejects malformed envelopes and old transports before any handler or republication', async () => {
	const f = fixture()
	const { job, row } = await f.publish()
	for (const changes of [
		{ controlProtocol: undefined },
		{ controlProtocol: 2 },
		{ control: undefined },
		{ controlContract: ' ' },
		{ controlContract: ' padded ' },
		{ control: { ...job.data.control, unexpected: 1 } },
		{ principal: {} }
	]) {
		const data = { ...job.data, ...changes }
		expect(() => parseControlledEnvelope(data)).toThrow()
		await expect(f.worker.process({ ...job, data } as never)).rejects.toThrow()
	}
	await expect(f.ordinary.process(job as never)).rejects.toThrow()
	expect(f.registry.resolve).not.toHaveBeenCalled()
	const wrong = { ...row, transport: 'managed-queue' as const }
	expect(() => readControlledPublication(wrong)).toThrow()
	f.controls.publications.mockResolvedValue([wrong, { ...row, organizationId: randomUUID() }])
	await f.service.reconcilePublications()
	expect(f.queue.add).toHaveBeenCalledTimes(1)
	expect(f.controls.published).toHaveBeenCalledWith(
		row.targetId,
		false,
		expect.objectContaining({ code: 'protocol', retryable: false })
	)
	expect(f.controls.published).toHaveBeenCalledWith(
		row.targetId,
		false,
		expect.objectContaining({ code: 'scope', retryable: false })
	)
})

it('rejects unbound transport keys and tampering with ownership or routing while allowing payload checkpoints', async () => {
	const f = fixture()
	const { job, row } = await f.publish()
	await expect(f.worker.process({ ...job, id: jobId } as never)).rejects.toThrow()
	for (const changes of [
		{ tenantId: randomUUID() },
		{ executionPool: 'sandbox-browser' },
		{ jobName: 'changed' },
		{ userId: 'changed' },
		{ controlContract: 'different' }
	]) {
		await expect(f.worker.process({ ...job, data: { ...job.data, ...changes } } as never)).rejects.toThrow()
	}
	f.controls.read.mockResolvedValueOnce({
		...f.identity.registration,
		id: row.targetId,
		resourceId: 'default/unrelated',
		state: 'queued',
		drainOnPause: false
	})
	await expect(f.worker.process(job as never)).rejects.toThrow()
	expect(f.runner.run).not.toHaveBeenCalled()
	await f.worker.process({ ...job, data: { ...job.data, payload: { page: 7 } } } as never)
	expect(f.handler).toHaveBeenCalledTimes(1)
	expect(f.handler.mock.calls[0][0].data).toEqual({ page: 7 })
})
