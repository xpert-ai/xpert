import { bindHostPermissions } from './view-host-permissions'
import { CACHE_MANAGER } from '@nestjs/cache-manager'
import { Test } from '@nestjs/testing'
import type { XpertResolvedViewHostContext, XpertViewProjectAccess } from '@xpert-ai/contracts'
import { StrategyBus } from '@xpert-ai/plugin-sdk'
import { ViewExtensionCacheService } from './view-extension.cache.service'

async function createCache() {
	const entries = new Map<string, unknown>()
	const module = await Test.createTestingModule({
		providers: [
			ViewExtensionCacheService,
			{ provide: StrategyBus, useValue: {} },
			{
				provide: CACHE_MANAGER,
				useValue: {
					get: (key: string) => entries.get(key),
					set: (key: string, value: unknown) => entries.set(key, value)
				}
			}
		]
	}).compile()
	return module.get(ViewExtensionCacheService)
}

it('partitions cached menus by supported providers and scoped permissions, independently of order', async () => {
	const cache = await createCache()
	const context: XpertResolvedViewHostContext = {
		tenantId: 'tenant',
		organizationId: 'org',
		userId: 'reviewer',
		hostType: 'agent',
		hostId: 'assistant',
		slots: [],
		permissions: ['read', 'write']
	}
	const load = jest.fn(async () => [])
	const list = (providers: string[], permissions = context.permissions) =>
		cache.getOrSetSlotViews({ ...context, permissions }, 'agent.workbench', 60_000, load, providers)
	await list(['a', 'b'])
	await list(['b', 'a'], ['write', 'read'])
	expect(load).toHaveBeenCalledTimes(1)
	await list(['a'])
	await list(['a'], ['read'])
	expect(load).toHaveBeenCalledTimes(3)
	await list(['a', 'b'])
	expect(load).toHaveBeenCalledTimes(3)
})

it('recomputes project slot manifests when the current user loses project management', async () => {
	const cache = await createCache()
	const scope = (projectAccess: XpertViewProjectAccess): XpertResolvedViewHostContext => ({
		tenantId: 'tenant',
		organizationId: 'org',
		userId: 'reviewer',
		hostType: 'agent',
		hostId: 'assistant',
		slots: [],
		runtimeScope: {
			projectId: 'project',
			conversationId: null,
			dataScopeKey: 'project:project',
			projectAccess,
			workspaceFiles: { catalog: 'projects', projectId: 'project', scopeId: 'project' }
		}
	})
	const manager = scope({ role: 'manager', canManage: true, canEdit: true, canRead: true, canUse: true })
	const editor = scope({ role: 'editor', canManage: false, canEdit: true, canRead: true, canUse: true })
	const load = jest.fn(async () => [])
	bindHostPermissions(manager, { levels: ['read', 'edit', 'manage'], cacheKey: 'manager' })
	bindHostPermissions(editor, { levels: ['read', 'edit'], cacheKey: 'editor' })
	await cache.getOrSetSlotViews(manager, 'agent.workbench', 60_000, load)
	await cache.getOrSetSlotViews(editor, 'agent.workbench', 60_000, load)
	await cache.getOrSetSlotViews(editor, 'agent.workbench', 60_000, load)
	expect(load).toHaveBeenCalledTimes(2)
})

it('does not reuse data after a policy change even when the actor and host access level stay the same', async () => {
	const cache = await createCache()
	const host: XpertResolvedViewHostContext = {
		tenantId: 'tenant',
		organizationId: 'org',
		userId: 'reviewer',
		hostType: 'agent',
		hostId: 'assistant',
		slots: []
	}
	const load = jest.fn(async () => ({ item: 'limited' })).mockResolvedValueOnce({ item: 'full' })
	const read = (cacheKey: string) =>
		cache.getOrSetViewData(
			bindHostPermissions({ ...host }, { levels: ['read'], cacheKey }),
			'files',
			{},
			60_000,
			load
		)
	expect(await read('download-enabled')).toEqual({ item: 'full' })
	expect(await read('download-disabled')).toEqual({ item: 'limited' })
	expect(await read('download-disabled')).toEqual({ item: 'limited' })
	expect(load).toHaveBeenCalledTimes(2)
})
