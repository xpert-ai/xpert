import { INestApplication } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { IUser, PermissionsEnum } from '@xpert-ai/contracts'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MARKETPLACE_CONTROLLERS, MARKETPLACE_ENTITIES, MARKETPLACE_PROVIDERS } from './plugin-marketplace.registration'
import { OfficialPluginCatalogService } from './official-plugin-catalog.service'
import { PluginMarketplaceService } from './plugin-marketplace.service'
import { PluginMarketplaceSnapshot } from './plugin-marketplace-snapshot.entity'
import { PluginInstanceService } from '../plugin-instance.service'
import { LOADED_PLUGINS } from '../types'
import { REDIS_CLIENT } from '../../core/redis/types'
import { RedisLockService } from '../../core/redis/redis-lock.service'
import { PermissionGuard } from '../../shared/guards/permission.guard'

jest.mock('@xpert-ai/server-config', () => ({
	...jest.requireActual('../../../../config/src/plugin-marketplace-config'),
	getConfig: jest.fn(() => ({}))
}))

jest.mock('@xpert-ai/plugin-sdk', () => ({
	GLOBAL_ORGANIZATION_SCOPE: '__global__',
	SYSTEM_GLOBAL_SCOPE: 'system:global',
	derivePluginArtifactNamespace: jest.fn((packageName: string) =>
		packageName
			.trim()
			.replace(/^@[^/]+\//, '')
			.replace(/^plugin[-_]/, '')
			.replace(/([a-z0-9])([A-Z])/g, '$1_$2')
			.replace(/[^A-Za-z0-9]+/g, '_')
			.replace(/_+/g, '_')
			.replace(/^_+|_+$/g, '')
			.toLowerCase()
	),
	resolveTenantGlobalScopeKey: jest.fn((tenantId?: string | null) =>
		tenantId && tenantId !== 'default-tenant' ? `tenant:${tenantId}:global` : '__global__'
	),
	RequestContext: {
		getOrganizationId: jest.fn(() => 'org-1'),
		getScope: jest.fn(() => ({
			tenantId: 'tenant-1',
			organizationId: 'org-1'
		})),
		currentTenantId: jest.fn(() => 'tenant-1'),
		currentUserId: jest.fn(() => 'user-1'),
		hasRole: jest.fn(() => false),
		currentUser: jest.fn(() => undefined)
	}
}))

jest.mock('../plugin-instance.service', () => ({
	PluginInstanceService: class PluginInstanceService {}
}))

jest.mock('./plugin-marketplace-registry-item.entity', () => ({
	PLUGIN_MARKETPLACE_REGISTRY_SECTIONS: ['marketplace', 'official', 'partner', 'community'],
	PluginMarketplaceRegistryItem: class PluginMarketplaceRegistryItem {}
}))

jest.mock('./plugin-marketplace-source.entity', () => ({
	PLUGIN_MARKETPLACE_SOURCE_TYPES: ['url', 'github', 'git'],
	PluginMarketplaceSource: class PluginMarketplaceSource {}
}))

describe('marketplace registration with real HTTP permission guards', () => {
	let app: INestApplication
	let origin: string
	let official: OfficialPluginCatalogService
	const catalog = {
		updatedAt: null,
		total: 1,
		plugins: [
			{
				name: 'official',
				targetApps: ['xpert'],
				tenantId: 'must-not-leak',
				installed: true,
				sourceName: 'must-not-leak'
			}
		]
	}
	const snapshot = Object.assign(new PluginMarketplaceSnapshot(), {
		catalog,
		status: 'success',
		syncedAt: new Date(),
		nextScheduledAt: new Date(Date.now() + 600_000),
		revision: 1,
		refreshToken: null
	})
	const repository = { findOneBy: jest.fn(async () => snapshot), find: jest.fn(async () => []) }

	beforeAll(async () => {
		const module = await Test.createTestingModule({
			controllers: MARKETPLACE_CONTROLLERS,
			providers: [
				...MARKETPLACE_PROVIDERS,
				...MARKETPLACE_ENTITIES.map((entity) => ({
					provide: getRepositoryToken(entity),
					useValue: repository
				})),
				{ provide: LOADED_PLUGINS, useValue: [] },
				{ provide: PluginInstanceService, useValue: { findVisibleInOrganization: async () => [] } },
				{ provide: REDIS_CLIENT, useValue: { get: jest.fn(async () => null) } },
				{ provide: RedisLockService, useValue: { acquireLock: jest.fn(async () => null) } },
				{ provide: CommandBus, useValue: { execute: jest.fn(async () => true) } },
				{ provide: APP_GUARD, useClass: PermissionGuard }
			]
		}).compile()
		official = module.get(OfficialPluginCatalogService)
		expect(module.get(PluginMarketplaceService)['officialCatalog']).toBe(official)
		app = module.createNestApplication({ logger: false })
		await app.listen(0, '127.0.0.1')
		origin = await app.getUrl()
	})
	afterEach(() => {
		jest.mocked(RequestContext.currentUser).mockReturnValue(undefined)
		jest.restoreAllMocks()
	})
	afterAll(() => app?.close())

	it('uses these registrations in the production plugin module and schema entity list', () => {
		const moduleSource = readFileSync(join(__dirname, '../plugin.module.ts'), 'utf8')
		for (const name of ['MARKETPLACE_ENTITIES', 'MARKETPLACE_PROVIDERS', 'MARKETPLACE_CONTROLLERS']) {
			expect(moduleSource).toContain(`...${name}`)
		}
		expect(MARKETPLACE_ENTITIES).toContain(PluginMarketplaceSnapshot)
		expect(readFileSync(join(__dirname, '../../core/entities/index.ts'), 'utf8')).toContain(
			'PluginMarketplaceSnapshot,'
		)
	})

	it('serves the shared official snapshot anonymously through the public HTTP route', async () => {
		const response = await fetch(`${origin}/plugin/marketplace/public?targetApp=xpert`)
		expect(response.status).toBe(200)
		const body = await response.json()
		expect(body.items[0]).toMatchObject({ name: 'official', installed: false })
		expect(body.items[0]).not.toHaveProperty('tenantId')
		expect(body.items[0]).not.toHaveProperty('sourceName')
		expect(body.items[0]).not.toHaveProperty('marketplacePlugin')
	})

	it('denies anonymous and ordinary callers access to official manual refresh', async () => {
		const refresh = jest.spyOn(official, 'refresh')
		const url = `${origin}/plugin/marketplace/sources/builtin-default/refresh`
		expect((await fetch(url, { method: 'POST' })).status).toBe(403)
		jest.mocked(RequestContext.currentUser).mockReturnValue({
			id: 'ordinary',
			tenantId: 'tenant-1',
			roleId: 'role',
			role: { id: 'role', rolePermissions: [] }
		} as IUser)
		expect((await fetch(url, { method: 'POST' })).status).toBe(403)
		expect(refresh).not.toHaveBeenCalled()
	})

	it('routes an authorized refresh to the same global official owner', async () => {
		jest.mocked(RequestContext.currentUser).mockReturnValue({
			id: 'admin',
			tenantId: 'tenant-1',
			roleId: 'role',
			role: {
				id: 'role',
				rolePermissions: [
					{
						enabled: true,
						tenantId: 'tenant-1',
						roleId: 'role',
						permission: PermissionsEnum.SUPER_ADMIN_EDIT
					}
				]
			}
		} as IUser)
		jest.mocked(RequestContext.hasRole).mockReturnValueOnce(true)
		const refresh = jest.spyOn(official, 'refresh').mockResolvedValue(catalog)
		const response = await fetch(`${origin}/plugin/marketplace/sources/builtin-default/refresh`, { method: 'POST' })
		expect(response.status).toBe(201)
		expect(refresh).toHaveBeenCalledTimes(1)
	})
})
