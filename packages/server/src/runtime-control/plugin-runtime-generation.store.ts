/**
 * Invariants:
 * - Desired requirements and the outcome outlive expiring operation history.
 * - A failed generation stays blocked until a new generation is explicitly published.
 * - Catch-up admission checks the current outcome atomically with acquiring the active operation.
 * - Pending publications retain their frozen manifest until terminal. Catch-up never replays an old publication.
 */
import type { IRuntimePluginRequirement, RuntimeRestartStatus } from '@xpert-ai/contracts'
import type {
	PluginGenerationChange,
	PluginGenerationState,
	RestartOperationMetadata,
	RestartTargetState,
	RuntimeRestartRedisClient
} from './runtime-restart.types'
import { stalePluginRestart } from './plugin-restart-conflict'

export const PLUGIN_GENERATION_KEY = 'xpert:system:plugin-runtime:generation'
const PLUGIN_GENERATION_PREFIX = 'xpert:system:plugin-runtime:generation:'
const PLUGIN_GENERATION_TTL_SECONDS = 24 * 60 * 60
const PUBLICATIONS_KEY = 'xpert:system:plugin-runtime:publications'
const ACTIVE_PLUGINS_KEY = 'xpert:system:plugin-runtime:active'
const DESIRED_PLUGINS_KEY = 'xpert:system:plugin-runtime:desired'
export const REPLICA_ATTEMPTS_KEY = 'xpert:system:plugin-runtime:attempts'
const SNAPSHOT_SCRIPT = `
local function manifest(key)
  local desired = redis.call('hgetall', key)
  local requirements = {}
  for i = 1, #desired, 2 do
    if desired[i] ~= 'generation' and desired[i] ~= 'status' then
      table.insert(requirements, cjson.decode(desired[i + 1]))
    end
  end
  return cjson.encode(requirements)
end
-- A completed legacy manifest can outlive its generation history. Preserve it before changing its status.
local function preserveCompleted(desired, active)
  local previous = redis.call('hget', desired, 'generation')
  if previous and redis.call('hget', desired, 'status') == 'completed' and
     tonumber(previous) > tonumber(redis.call('hget', active, 'generation') or '-1') then
    local snapshot = manifest(desired)
    redis.call('del', active)
    redis.call('hset', active, 'generation', previous, 'requirements', snapshot)
  end
end
`
const PUBLISH_PLUGIN_GENERATION_SCRIPT = `
-- xpert-publish-plugin-generation
local change = cjson.decode(ARGV[1])
-- Check before any write: stale tabs must never replace the current desired manifest.
if ARGV[3] ~= '' then
  if (redis.call('get', KEYS[1]) or '0') ~= ARGV[3] then return -1 end
  for _, requirement in ipairs(change['requirements']) do
    local value = redis.call('hget', KEYS[2], cjson.encode({requirement['scopeKey'], requirement['pluginName']}))
    if not value then return -1 end
    local current = cjson.decode(value)
    if current['state'] ~= requirement['state'] or current['version'] ~= requirement['version'] or
       current['runtimeRevision'] ~= requirement['runtimeRevision'] then return -1 end
  end
end
local publicationKey = nil
if change['publicationId'] then
  if #change['requirements'] ~= 1 then return redis.error_reply('Publication requires one installation') end
  local requirement = change['requirements'][1]
  publicationKey = cjson.encode({requirement['scopeKey'], requirement['pluginName']})
  local receipt = redis.call('hget', KEYS[3], publicationKey)
  if receipt then
    local previous = cjson.decode(receipt)
    if previous['id'] == change['publicationId'] then return previous['generation'] end
  end
end
${SNAPSHOT_SCRIPT}
if not redis.call('get', KEYS[1]) and not redis.call('hget', KEYS[2], 'generation') then
  redis.call('hset', KEYS[4], 'generation', '0', 'requirements', '[]')
else
  preserveCompleted(KEYS[2], KEYS[4])
end
local generation = redis.call('incr', KEYS[1])
change['generation'] = generation
local state = { generation = generation, status = 'in_progress' }
redis.call('set', ARGV[2] .. generation .. ':change', cjson.encode(change))
redis.call('set', ARGV[2] .. generation .. ':status', cjson.encode(state))
for _, requirement in ipairs(change['requirements']) do
  redis.call('hset', KEYS[2], cjson.encode({requirement['scopeKey'], requirement['pluginName']}), cjson.encode(requirement))
end
redis.call('hset', KEYS[2], 'generation', tostring(generation), 'status', 'in_progress')
redis.call('set', ARGV[2] .. generation .. ':requirements', manifest(KEYS[2]))
if publicationKey then
  redis.call('hset', KEYS[3], publicationKey, cjson.encode({id = change['publicationId'], generation = generation}))
end
return generation
`

const WRITE_GENERATION_STATE_SCRIPT = `
-- xpert-write-generation-state
local active = redis.call('get', KEYS[3])
if ARGV[5] == 'lost-catch-up' then
  if active then return 0 end
  local value = redis.call('get', KEYS[1])
  if not value then return 0 end
  local previous = cjson.decode(value)
  if previous['source'] ~= 'plugin-catch-up' or previous['status'] ~= 'in_progress' or
     previous['restartId'] ~= ARGV[4] then return 0 end
elseif ARGV[4] ~= '' and active ~= ARGV[4] then return 0 end
local current = redis.call('hget', KEYS[2], 'generation') == ARGV[2]
if current and redis.call('hget', KEYS[2], 'status') == 'failed' then return 0 end
local next = cjson.decode(ARGV[1])
if next['status'] == 'awaiting_restart' then
  -- Capacity was sampled outside Redis; a rollout may have started or finished since then.
  if redis.call('get', KEYS[3]) then return 0 end
  local previous = redis.call('get', KEYS[1])
  if not previous then return 0 end
  previous = cjson.decode(previous)
  -- Keep the operation fence even after its active lock has been released.
  if previous['restartId'] or
     (previous['status'] ~= 'in_progress' and previous['status'] ~= 'awaiting_restart') then return 0 end
end
-- A batch may acknowledge several complete published manifests. Only replace the previous
-- set at its head, without completing or granting downtime to any queued publication.
if next['status'] == 'completed' and ARGV[2] == ARGV[6] then
  local previous = redis.call('hget', KEYS[6], 'generation') or '-1'
  local settled = redis.call('hget', KEYS[6], 'rollout') or previous
  if not ARGV[7] then return redis.error_reply('Missing acknowledged plugin generation') end
  if (tonumber(ARGV[6]) > tonumber(settled) and tonumber(ARGV[7]) >= tonumber(previous)) or
     (ARGV[5] == 'serving-only' and tonumber(ARGV[7]) > tonumber(previous)) then
    local fields = {'rollout', ARGV[6], 'generation', ARGV[7]}
    for i = 7, #ARGV do
      local manifest = ARGV[i] == '0' and '[]' or redis.call('get', KEYS[i])
      if not manifest and ARGV[i] == previous then manifest = redis.call('hget', KEYS[6], 'requirements') end
      if not manifest then return redis.error_reply('Missing completed plugin manifest') end
      table.insert(fields, i == 7 and 'requirements' or 'manifest:' .. ARGV[i])
      table.insert(fields, manifest)
    end
    redis.call('del', KEYS[6])
    redis.call('hset', KEYS[6], unpack(fields))
  end
end
if ARGV[5] == 'serving-only' then return 1 end
redis.call('set', KEYS[1], ARGV[1])
if next['status'] == 'completed' or next['status'] == 'failed' then
  for _, key in ipairs({KEYS[1], KEYS[4], KEYS[5]}) do redis.call('expire', key, tonumber(ARGV[3])) end
elseif next['source'] ~= 'plugin-catch-up' then
  -- Adopt pending history written by an older replica while its records still exist.
  redis.call('persist', KEYS[4])
  redis.call('persist', KEYS[5])
end
if current then redis.call('hset', KEYS[2], 'status', next['status']) end
return 1
`
const CLAIM_RESTART_SCRIPT = `
-- xpert-claim-runtime-restart
if (redis.call('get', KEYS[1]) or '0') ~= ARGV[1] then return -1 end
if redis.call('set', KEYS[2], ARGV[2], 'NX', 'PX', tonumber(ARGV[3])) then return 1 end
return 0
`
const START_CATCH_UP_SCRIPT = `
-- xpert-start-plugin-catch-up
if redis.call('hget', KEYS[1], 'generation') ~= ARGV[1] or
   redis.call('hget', KEYS[1], 'status') ~= 'completed' then return 0 end
${SNAPSHOT_SCRIPT}
preserveCompleted(KEYS[1], KEYS[4])
if not redis.call('set', KEYS[2], ARGV[2], 'NX', 'PX', tonumber(ARGV[3])) then return 0 end
redis.call('hset', KEYS[1], 'status', 'in_progress')
redis.call('set', KEYS[3], cjson.encode({generation = tonumber(ARGV[1]), status = 'in_progress',
  source = 'plugin-catch-up', restartId = ARGV[2]}))
return 1
`
const ACTIVE_RESTART_KEY = 'xpert:system:runtime:restart:active'

export class PluginRuntimeGenerationStore {
	constructor(private readonly redis: RuntimeRestartRedisClient) {}

	async publish(change: PluginGenerationChange, expectedGeneration?: number): Promise<number> {
		if (!this.redis.eval) {
			throw new Error('Redis scripting is required for atomic plugin generation publication')
		}
		const generation = Number(
			await this.redis.eval(PUBLISH_PLUGIN_GENERATION_SCRIPT, {
				keys: [PLUGIN_GENERATION_KEY, DESIRED_PLUGINS_KEY, PUBLICATIONS_KEY, ACTIVE_PLUGINS_KEY],
				arguments: [
					JSON.stringify(change),
					PLUGIN_GENERATION_PREFIX,
					expectedGeneration === undefined ? '' : `${expectedGeneration}`
				]
			})
		)
		if (generation === -1) throw stalePluginRestart()
		if (!Number.isInteger(generation) || generation <= 0) {
			throw new Error('Redis returned an invalid plugin runtime generation')
		}
		return generation
	}

	async readDesired(): Promise<{
		generation: number
		status: RuntimeRestartStatus
		requirements: IRuntimePluginRequirement[]
	} | null> {
		// One hash read gives an atomic manifest snapshot, retained beyond the status/history TTL.
		const { generation: value, status: outcome, ...plugins } = await this.redis.hGetAll(DESIRED_PLUGINS_KEY)
		if (!value) return null
		const generation = Number(value)
		if (!Number.isSafeInteger(generation) || generation <= 0) throw new Error('Invalid desired plugin generation')
		const requirements = Object.values(plugins).map((plugin) => {
			const parsed: unknown = JSON.parse(plugin)
			if (!this.isRuntimePluginRequirement(parsed)) throw new Error('Invalid desired plugin requirement')
			return parsed
		})
		// Fail closed for older manifests with no retained outcome after history expiration.
		const status = outcome ?? (await this.readState(generation))?.status ?? 'failed'
		if (status !== 'in_progress' && status !== 'completed' && status !== 'failed' && status !== 'awaiting_restart')
			throw new Error('Invalid desired plugin outcome')
		return { generation, status, requirements }
	}

	async readActive(verifiedGeneration?: number) {
		const active = await this.redis.hGetAll(ACTIVE_PLUGINS_KEY)
		if (active.generation === undefined || !active.requirements) return null
		const generation = verifiedGeneration === undefined ? active.generation : String(verifiedGeneration)
		const requirements = generation === active.generation ? active.requirements : active[`manifest:${generation}`]
		if (!requirements) return null
		const id = Number(generation)
		if (!Number.isSafeInteger(id) || id < 0 || String(id) !== generation)
			throw new Error('Invalid active plugin generation')
		const manifest = this.parseManifest(requirements)
		if ((id === 0) !== (manifest.length === 0)) throw new Error('Invalid active plugin manifest')
		return { generation: id, requirements: manifest }
	}

	async hasAttempted(replicaId: string, generation: number): Promise<boolean> {
		const attempts = await this.redis.hGetAll(REPLICA_ATTEMPTS_KEY)
		return Number(attempts[replicaId] ?? 0) >= generation
	}

	async readRequirements(generation: number): Promise<IRuntimePluginRequirement[] | undefined> {
		if (generation === 0) return []
		const value = await this.redis.get(`${PLUGIN_GENERATION_PREFIX}${generation}:requirements`)
		if (!value) {
			const desired = await this.readDesired()
			return desired?.generation === generation ? desired.requirements : undefined
		}
		return this.parseManifest(value)
	}

	private parseManifest(value: string): IRuntimePluginRequirement[] {
		const parsed: unknown = JSON.parse(value)
		if (!Array.isArray(parsed) || !parsed.every((item) => this.isRuntimePluginRequirement(item)))
			throw new Error('Invalid plugin generation admission manifest')
		return parsed
	}

	async current(): Promise<number> {
		const value = await this.redis.get(PLUGIN_GENERATION_KEY)
		const parsed = Number.parseInt(value ?? '0', 10)
		return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
	}

	async readChanges(from: number, to: number): Promise<PluginGenerationChange[]> {
		const changes: PluginGenerationChange[] = []
		for (let generation = from; generation <= to; generation += 1) {
			const value = await this.redis.get(this.pluginChangeKey(generation))
			if (!value) throw new Error(`Plugin runtime generation ${generation} is missing`)
			const parsed = this.parsePluginGenerationChange(JSON.parse(value) as unknown)
			if (!parsed || parsed.generation !== generation) {
				throw new Error(`Plugin runtime generation ${generation} is invalid`)
			}
			changes.push(parsed)
		}
		return changes
	}

	async readChange(generation: number): Promise<PluginGenerationChange | null> {
		const value = await this.redis.get(this.pluginChangeKey(generation))
		if (!value) return null
		const change = this.parsePluginGenerationChange(JSON.parse(value) as unknown)
		return change?.generation === generation ? change : null
	}

	private parsePluginGenerationChange(value: unknown): PluginGenerationChange | null {
		if (typeof value !== 'object' || value === null || !('generation' in value)) return null
		if (typeof value.generation !== 'number') return null

		const requirements =
			'requirements' in value && Array.isArray(value.requirements)
				? value.requirements
				: 'requirement' in value
					? [value.requirement]
					: []
		if (
			!requirements.length ||
			!requirements.every((requirement) => this.isRuntimePluginRequirement(requirement))
		) {
			return null
		}

		return {
			generation: value.generation,
			...('approvalId' in value && typeof value.approvalId === 'string' ? { approvalId: value.approvalId } : {}),
			...('requestedAt' in value && typeof value.requestedAt === 'string'
				? { requestedAt: value.requestedAt }
				: {}),
			requirements,
			source: 'source' in value && value.source === 'interactive' ? 'interactive' : 'plugin-change',
			...('allowDowntime' in value && value.allowDowntime === true ? { allowDowntime: true } : {}),
			...('reason' in value && typeof value.reason === 'string' ? { reason: value.reason } : {}),
			...('actorUserId' in value && typeof value.actorUserId === 'string'
				? { actorUserId: value.actorUserId }
				: {}),
			...('tenantId' in value && typeof value.tenantId === 'string' ? { tenantId: value.tenantId } : {}),
			...('sourceIp' in value && typeof value.sourceIp === 'string' ? { sourceIp: value.sourceIp } : {})
		}
	}

	private isRuntimePluginRequirement(value: unknown): value is IRuntimePluginRequirement {
		return (
			typeof value === 'object' &&
			value !== null &&
			'scopeKey' in value &&
			typeof value.scopeKey === 'string' &&
			'pluginName' in value &&
			typeof value.pluginName === 'string' &&
			'state' in value &&
			(value.state === 'loaded' || value.state === 'absent') &&
			(!('version' in value) || value.version === undefined || typeof value.version === 'string') &&
			(!('runtimeRevision' in value) ||
				value.runtimeRevision === undefined ||
				typeof value.runtimeRevision === 'string')
		)
	}

	async finishRollout(
		{
			pluginGenerations,
			pluginGeneration,
			restartId
		}: Pick<RestartOperationMetadata, 'pluginGenerations' | 'pluginGeneration' | 'restartId'>,
		targets: RestartTargetState[],
		status: 'completed' | 'failed',
		error?: string
	): Promise<void> {
		// Older coordinators did not record the generation on acknowledgements.
		const verified = [...new Set(targets.map((target) => target.verifiedGeneration ?? pluginGeneration))].sort(
			(a, b) => b - a
		)
		if (!pluginGenerations.length && status === 'completed' && verified[0] > pluginGeneration) {
			await this.updateState(
				{ generation: pluginGeneration, status, restartId },
				'serving-only',
				pluginGeneration,
				verified
			)
		}
		for (const generation of pluginGenerations) {
			await this.updateState(
				{ generation, status, restartId, ...(error ? { error } : {}) },
				'normal',
				pluginGeneration,
				generation === pluginGeneration && status === 'completed' ? verified : []
			)
		}
	}

	async writeState(state: PluginGenerationState, rolloutGeneration = state.generation): Promise<void> {
		await this.updateState(state, 'normal', rolloutGeneration)
	}

	private async updateState(
		state: PluginGenerationState,
		mode: 'normal' | 'lost-catch-up' | 'serving-only',
		rolloutGeneration = state.generation,
		verified = state.status === 'completed' && state.generation === rolloutGeneration ? [rolloutGeneration] : []
	): Promise<void> {
		if (!this.redis.eval) throw new Error('Redis scripting is required for durable plugin outcomes')
		await this.redis.eval(WRITE_GENERATION_STATE_SCRIPT, {
			keys: [
				this.pluginGenerationStateKey(state.generation),
				DESIRED_PLUGINS_KEY,
				ACTIVE_RESTART_KEY,
				this.pluginChangeKey(state.generation),
				`${PLUGIN_GENERATION_PREFIX}${state.generation}:requirements`,
				ACTIVE_PLUGINS_KEY,
				...verified.map((generation) => `${PLUGIN_GENERATION_PREFIX}${generation}:requirements`)
			],
			arguments: [
				JSON.stringify(state),
				`${state.generation}`,
				`${PLUGIN_GENERATION_TTL_SECONDS}`,
				state.restartId ?? '',
				mode,
				String(rolloutGeneration),
				...verified.map(String)
			]
		})
	}

	async claimRestart(generation: number, restartId: string, ttlMs: number): Promise<boolean> {
		if (!this.redis.eval) throw new Error('Redis scripting is required for guarded runtime restart')
		const result = Number(
			await this.redis.eval(CLAIM_RESTART_SCRIPT, {
				keys: [PLUGIN_GENERATION_KEY, ACTIVE_RESTART_KEY],
				arguments: [String(generation), restartId, String(ttlMs)]
			})
		)
		if (result === -1) throw stalePluginRestart()
		return result === 1
	}

	async claimCatchUp(generation: number, restartId: string, ttlMs: number): Promise<boolean> {
		if (!this.redis.eval) throw new Error('Redis scripting is required for guarded plugin catch-up')
		return (
			Number(
				await this.redis.eval(START_CATCH_UP_SCRIPT, {
					keys: [
						DESIRED_PLUGINS_KEY,
						ACTIVE_RESTART_KEY,
						this.pluginGenerationStateKey(generation),
						ACTIVE_PLUGINS_KEY
					],
					arguments: [`${generation}`, restartId, `${ttlMs}`]
				})
			) === 1
		)
	}

	async readPending(): Promise<PluginGenerationChange[]> {
		// Waiting generations must be reconsidered when healthy capacity returns, without republishing.
		// Stop at terminal outcomes so failed rollouts still require an explicit new generation.
		const current = await this.current()
		let first = current + 1
		for (let generation = current; generation > 0; generation -= 1) {
			const state = await this.readState(generation)
			if (state?.status !== 'in_progress' && state?.status !== 'awaiting_restart') break
			if (state.source === 'plugin-catch-up' && state.restartId) {
				// This publication completed before catch-up was admitted. Only its lost attempt can fail here.
				await this.updateState(
					{ ...state, status: 'failed', error: 'Plugin catch-up lost its active restart' },
					'lost-catch-up'
				)
				break
			}
			first = generation
		}
		return first <= current ? this.readChanges(first, current) : []
	}

	async readState(generation: number): Promise<PluginGenerationState | null> {
		const value = await this.redis.get(this.pluginGenerationStateKey(generation))
		if (!value) return null
		try {
			const parsed = JSON.parse(value) as PluginGenerationState
			return parsed.generation === generation ? parsed : null
		} catch {
			return null
		}
	}

	private pluginChangeKey(generation: number) {
		return `${PLUGIN_GENERATION_PREFIX}${generation}:change`
	}

	private pluginGenerationStateKey(generation: number) {
		return `${PLUGIN_GENERATION_PREFIX}${generation}:status`
	}
}
