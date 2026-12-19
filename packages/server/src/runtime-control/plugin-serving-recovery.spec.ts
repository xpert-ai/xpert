import { PluginRuntimeGenerationStore } from './plugin-runtime-generation.store'
import {
	advance,
	createNode,
	FakeRedis,
	loadedPluginState,
	requirement,
	type RuntimeNode
} from './runtime-restart.test-fixture'

describe('serving manifest revalidation', () => {
	let redis: FakeRedis
	let store: PluginRuntimeGenerationStore
	let node: RuntimeNode
	const active = { ...requirement, runtimeRevision: 'v1' }
	const candidate = { ...requirement, runtimeRevision: 'v2' }
	beforeEach(async () => {
		jest.useFakeTimers()
		redis = new FakeRedis()
		store = new PluginRuntimeGenerationStore(redis)
		node = await createNode(redis, 'api', 'boot', loadedPluginState('v1'))
	})
	afterEach(async () => {
		await node.destroy()
		jest.useRealTimers()
	})

	async function waitForApproval() {
		const first = await node.coordinator.recordPluginChange(active)
		await advance(6_000)
		expect(await store.readActive()).toEqual({ generation: first.generation, requirements: [active] })
		const pending = await node.coordinator.recordPluginChange(candidate)
		await advance(6_000)
		expect(await store.readState(pending.generation)).toMatchObject({ status: 'awaiting_restart' })
		return pending.generation
	}

	function missValidation() {
		jest.setSystemTime(Date.now() + 5_200)
		expect(node.lifecycle.readiness().admission?.reason).toBe('validation-expired')
		expect(node.lifecycle.trackRequest()).toBeNull()
	}

	it('records an already-current boot even if desired skips the completed generation', async () => {
		await advance(6_000)
		const first = await node.coordinator.recordPluginChange(active)
		const next = await node.coordinator.recordPluginChange(candidate)
		await advance(10_000)
		expect(await store.readActive()).toEqual({ generation: first.generation, requirements: [active] })
		expect(await store.readState(next.generation)).toMatchObject({ status: 'awaiting_restart' })
		missValidation()
		await advance(20_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it('retains the actual intermediate replacement manifest without approving its queued successors', async () => {
		await advance(6_000)
		const { generation } = await node.coordinator.recordPluginChange(candidate)
		const approved = await node.coordinator.requestRestart({
			source: 'interactive',
			allowDowntime: true,
			expectedGeneration: generation,
			runtimeRequirements: [candidate]
		})
		await advance(10_000)
		expect(node.signaler.signal).toHaveBeenCalledTimes(1)
		await node.destroy()
		const intermediate = { ...candidate, runtimeRevision: 'v3' }
		const loaded = await node.coordinator.recordPluginChange(intermediate)
		const next = await node.coordinator.recordPluginChange({ ...candidate, runtimeRevision: 'v4' })
		node = await createNode(redis, 'api', 'new-boot', loadedPluginState('v3'))
		await advance(15_000)
		if (approved.pluginGeneration === undefined) throw new Error('Missing approved generation')
		expect(await store.readState(approved.pluginGeneration)).toMatchObject({ status: 'completed' })
		expect(await store.readActive()).toEqual({ generation: loaded.generation, requirements: [intermediate] })
		for (const change of [loaded, next])
			expect(await store.readState(change.generation)).toMatchObject({ status: 'awaiting_restart' })
		missValidation()
		await advance(20_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it('rechecks an exact preflight isolation against the active manifest without satisfying the candidate', async () => {
		const isolated = { ...active, pluginName: 'other' }
		const generation = await store.publish({
			generation: 0,
			source: 'plugin-change',
			requirements: [active, isolated]
		})
		await store.writeState({ generation, status: 'completed' })
		const runtime = loadedPluginState('v1')
		runtime.failures.push({
			scopeKey: isolated.scopeKey,
			pluginName: isolated.pluginName,
			error: 'conflicting provider',
			isolation: {
				stage: 'provider-preflight',
				version: isolated.version,
				runtimeRevision: isolated.runtimeRevision
			}
		})
		node.reportPluginState(runtime)
		await advance(6_000)
		const pending = await node.coordinator.recordPluginChange(candidate)
		await advance(6_000)
		missValidation()
		await advance(10_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(await store.readState(pending.generation)).toMatchObject({ status: 'awaiting_restart' })
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it.each(['unchanged', 'changed', 'unattested', 'new'])(
		'checks %s unrelated failures against the stable boot',
		async (scenario) => {
			const state = loadedPluginState('v1')
			const failure = {
				scopeKey: active.scopeKey,
				pluginName: 'other',
				error: 'conflicting provider',
				isolation: { stage: 'provider-preflight' as const, version: '1', runtimeRevision: 'other-1' }
			}
			if (scenario !== 'new')
				state.failures.push(scenario === 'unattested' ? { ...failure, isolation: undefined } : failure)
			node.reportPluginState(state)
			await waitForApproval()
			missValidation()
			if (scenario === 'changed' || scenario === 'new')
				node.reportPluginState({
					...state,
					failures: [{ ...failure, isolation: { ...failure.isolation, runtimeRevision: 'other-2' } }]
				})
			await advance(10_000)
			expect(node.lifecycle.readiness().admission?.reason).toBe(
				scenario === 'unchanged' ? 'ready' : 'plugin-not-admitted'
			)
			expect(node.signaler.signal).not.toHaveBeenCalled()
		}
	)

	it('recovers the unchanged serving boot after a validation gap across multiple pending uploads', async () => {
		const pending = await waitForApproval()
		missValidation()
		await advance(2_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(await store.readState(pending)).toMatchObject({ status: 'awaiting_restart' })
		const next = await node.coordinator.recordPluginChange({ ...candidate, runtimeRevision: 'v3' })
		missValidation()
		await advance(60_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(await store.readActive()).toEqual({ generation: 1, requirements: [active] })
		expect(await store.readState(next.generation)).toMatchObject({ status: 'awaiting_restart' })
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it('recovers the stable pre-publication boot without admitting a returning process', async () => {
		await node.coordinator.recordPluginChange(candidate)
		await advance(10_000)
		missValidation()
		await advance(2_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		await node.destroy()
		node = await createNode(redis, 'api', 'new-boot', loadedPluginState('v1'))
		await advance(8_000)
		expect(node.lifecycle.readiness().admission?.reason).toBe('plugin-not-admitted')
	})

	it('retains the last serving manifest across a failed rollout without relaunching it', async () => {
		const generation = await waitForApproval()
		await store.writeState({ generation, status: 'failed' })
		missValidation()
		await advance(10_000)
		expect(node.lifecycle.readiness().status).toBe('ready')
		expect(await store.readActive()).toEqual({ generation: 1, requirements: [active] })
		expect(await store.readState(generation)).toMatchObject({ status: 'failed' })
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})

	it.each([
		'lease renewed after loss',
		'runtime revision changed',
		'newer completed generation',
		'missing active snapshot',
		'withdrawal',
		'drain'
	])('does not re-admit a stale boot after %s', async (reason) => {
		const generation = await waitForApproval()
		missValidation()
		if (reason === 'lease renewed after loss') jest.setSystemTime(Date.now() + 46_000)
		if (reason === 'runtime revision changed') node.reportPluginState(loadedPluginState('unpublished'))
		if (reason === 'newer completed generation') {
			await store.writeState({ generation, status: 'completed' })
			await store.publish({
				generation: 0,
				source: 'plugin-change',
				requirements: [{ ...candidate, runtimeRevision: 'v3' }]
			})
		}
		if (reason === 'missing active snapshot') await redis.expire('xpert:system:plugin-runtime:active', 0)
		if (reason === 'withdrawal') node.lifecycle.beginWithdrawal({ restartId: 'other', requestedAt: '' })
		if (reason === 'drain') node.lifecycle.beginDrain({ restartId: 'other', requestedAt: '' })
		await advance(10_000)
		expect(node.lifecycle.trackRequest()).toBeNull()
		expect(await node.registry.getReadyInstances()).toEqual([])
		expect(node.signaler.signal).not.toHaveBeenCalled()
	})
})
