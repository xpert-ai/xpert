import { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import { RuntimeRestartLocks } from './runtime-restart-locks'
import { ACTIVE_RESTART_KEY } from './runtime-restart-metadata'
import {
	advance,
	createNode,
	FakeRedis,
	oldPluginState,
	requirement,
	type RuntimeNode
} from './runtime-restart.test-fixture'

describe('plugin restart approval and ownership', () => {
	let redis: FakeRedis
	let store: PluginRuntimeGenerationStore
	let node: RuntimeNode
	const approve = { source: 'interactive' as const, allowDowntime: true }
	beforeEach(() => {
		jest.useFakeTimers()
		redis = new FakeRedis()
		store = new PluginRuntimeGenerationStore(redis)
	})
	afterEach(async () => {
		jest.restoreAllMocks()
		await node.destroy()
		jest.useRealTimers()
	})

	it.each(['missing plugin report', 'expired eligibility'])(
		'leaves no executable consent on rejection with %s',
		async (reason) => {
			node = await createNode(redis, 'api', 'boot', reason === 'missing plugin report' ? null : oldPluginState())
			const { generation } = await node.coordinator.recordPluginChange(requirement)
			await advance(6_000)
			jest.setSystemTime(Date.now() + 5_200)
			jest.spyOn(redis, 'publish').mockResolvedValueOnce(0)
			await expect(
				node.coordinator.requestRestart({
					...approve,
					expectedGeneration: generation,
					runtimeRequirements: [requirement]
				})
			).rejects.toMatchObject({ response: { statusCode: 503 } })
			node.reportPluginState(oldPluginState())
			await advance(20_000)
			expect(node.signaler.signal).not.toHaveBeenCalled()
			expect(await store.current()).toBe(generation)
			expect(await store.readState(generation)).toMatchObject({ status: 'awaiting_restart' })
		}
	)

	it('returns a traceable acceptance if dispatch fails after committing approval', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		const { generation } = await node.coordinator.recordPluginChange(requirement)
		await advance(6_000)
		jest.spyOn(redis, 'publish').mockResolvedValueOnce(0)
		redis.onGenerationPublished = async () => {
			jest.spyOn(node.registry, 'getRestartableInstances').mockRejectedValueOnce(
				new Error('transient read error')
			)
		}
		const receipt = await node.coordinator.requestRestart({
			...approve,
			expectedGeneration: generation,
			runtimeRequirements: [requirement]
		})
		expect(receipt).toMatchObject({ accepted: true, pluginGeneration: generation + 1 })
		expect(await node.coordinator.getStatus(receipt.restartId)).toMatchObject({
			pluginGeneration: generation + 1,
			status: 'in_progress'
		})
		await advance(15_000)
		expect(node.signaler.signal).toHaveBeenCalledTimes(1)
		await node.destroy()
		node = await createNode(redis, 'api', 'new-boot', { reportedAt: '', plugins: [requirement], failures: [] })
		await advance(10_000)
		expect(await node.coordinator.getStatus(receipt.restartId)).toMatchObject({
			status: 'completed',
			completedReplicaCount: 1
		})
	})

	it('recognizes its own committed generation after a lost publish reply without replaying consent', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		const { generation } = await node.coordinator.recordPluginChange(requirement)
		await advance(6_000)
		redis.onGenerationPublished = async () => {
			throw new Error('Redis reply lost')
		}
		const result = await node.coordinator.requestRestart({
			...approve,
			expectedGeneration: generation,
			runtimeRequirements: [requirement]
		})
		expect(result.pluginGeneration).toBe(generation + 1)
		await advance(15_000)
		expect(await store.current()).toBe(generation + 1)
		expect(node.signaler.signal).toHaveBeenCalledTimes(1)
	})

	it('does not claim a competing publication as its own approval', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		const { generation } = await node.coordinator.recordPluginChange(requirement)
		await advance(6_000)
		const members = await node.registry.getRestartableInstances()
		jest.spyOn(node.registry, 'getRestartableInstances').mockImplementationOnce(async () => {
			await store.publish({ generation: 0, source: 'plugin-change', requirements: [requirement] })
			return members
		})
		await expect(
			node.coordinator.requestRestart({
				...approve,
				expectedGeneration: generation,
				runtimeRequirements: [requirement]
			})
		).rejects.toMatchObject({ response: { statusCode: 409, errorCode: 'PLUGIN_RUNTIME_REQUIREMENTS_CHANGED' } })
		await advance(15_000)
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it.each(['before request', 'during target selection'])(
		'rejects an empty approval when generation changes %s',
		async (when) => {
			const generation = await store.publish({
				generation: 0,
				source: 'plugin-change',
				requirements: [requirement]
			})
			node = await createNode(redis, 'api', 'boot', oldPluginState())
			await advance(6_000)
			const publishNewer = () =>
				store.publish({
					generation: 0,
					source: 'plugin-change',
					requirements: [{ ...requirement, runtimeRevision: 'v2' }]
				})
			if (when === 'before request') await publishNewer()
			else {
				const members = await node.registry.getRestartableInstances()
				jest.spyOn(node.registry, 'getRestartableInstances').mockImplementationOnce(async () => {
					await publishNewer()
					return members
				})
			}
			await expect(
				node.coordinator.requestRestart({
					...approve,
					expectedGeneration: generation,
					runtimeRequirements: []
				})
			).rejects.toMatchObject({ response: { statusCode: 409, errorCode: 'PLUGIN_RUNTIME_REQUIREMENTS_CHANGED' } })
			await advance(15_000)
			expect(await redis.get(ACTIVE_RESTART_KEY)).toBeNull()
			expect(node.signaler.signal).not.toHaveBeenCalled()
			expect(await store.readState(generation + 1)).toMatchObject({ status: 'awaiting_restart' })
		}
	)

	it('allows an empty request for the current generation, including generation zero', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		await advance(6_000)
		await node.coordinator.requestRestart({ ...approve, expectedGeneration: 0 })
		await advance(15_000)
		expect(node.signaler.signal).toHaveBeenCalledTimes(1)
	})

	it('cleans up a lost slot acknowledgement without releasing another owner', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		const locks = new RuntimeRestartLocks(redis)
		const set = redis.set.bind(redis)
		jest.spyOn(redis, 'set').mockImplementationOnce(async (...args) => {
			await set(...args)
			throw new Error('reply lost')
		})
		await expect(locks.claimSlot('operation', 'first')).rejects.toThrow('reply lost')
		expect(await locks.claimSlot('operation', 'next')).toBe(0)
		expect(await locks.releaseSlot('operation', 0, 'first')).toBe(false)
		expect(await locks.claimSlot('operation', 'third')).toBeNull()
	})

	it('releases the slot on a transient lease read failure before withdrawal', async () => {
		node = await createNode(redis, 'api', 'boot', oldPluginState())
		await advance(6_000)
		const { generation } = await node.coordinator.recordPluginChange(requirement)
		await advance(6_000)
		const check = jest.spyOn(node.registry, 'ownsLiveLease').mockRejectedValueOnce(new Error('temporary failure'))
		await node.coordinator.requestRestart({
			...approve,
			expectedGeneration: generation,
			runtimeRequirements: [requirement]
		})
		await advance(20_000)
		expect(check.mock.calls.length).toBeGreaterThan(1)
		expect(node.signaler.signal).toHaveBeenCalledTimes(1)
	})
})
