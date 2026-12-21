import {
    MarketplaceApplicationViewController,
    SystemApplicationViewController
} from '../plugins/embedded-application-view.controller'
import { ApplicationViewProvider } from '../plugins/application-view.provider'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { ListAgentPluginApplicationsQuery } from '../../agent-plugin/applications/queries/list-applications.query'
import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { init } from 'i18next'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    Organization,
    ResolveUserOrganizationAccessCommand,
    EnsureSetupApplicationPluginCommand,
    GetApplicationPluginReadinessQuery,
    ListSetupApplicationIdentitiesQuery,
    ListSetupApplicationsQuery
} from '@xpert-ai/server-core'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { OrganizationSettingsService } from '../../plugin-resource/application-setup/organization-settings.service'
import { ApplicationNotificationsService } from '../../plugin-resource/application-setup/application-notifications.service'
import { SystemApplicationsContextController, SystemApplicationsController } from './system-applications.controller'
import { SystemApplicationsGuard, SystemApplicationsScopeService } from './system-applications-scope.service'

describe('application onboarding ownership and HTTP boundary', () => {
    let app: INestApplication
    let origin: string
    const organization = { id: 'default-organization', tenantId: 'tenant', name: 'Default', isDefault: true }
    const organizations = { find: jest.fn() }
    const commands = { execute: jest.fn() }
    const queries = { execute: jest.fn() }
    const views = {
        embeddedManifest: jest.fn((mode: string) => ({ key: mode })),
        systemDirectory: jest.fn(() => ({ items: [] })),
        embeddedAction: jest.fn(() => ({ success: true })),
        getRemoteComponentEntry: jest.fn(() => ({ html: '<main></main>' }))
    }
    const applications = {
        getDefinitions: jest.fn(),
        getCatalog: jest.fn(),
        getDetail: jest.fn(),
        initialize: jest.fn(),
        prepare: jest.fn(),
        bindToolset: jest.fn(),
        discardConfiguration: jest.fn(),
        getDefinition: jest.fn(),
        existingResourcesHealthy: jest.fn()
    }
    const settings = { form: jest.fn(), complete: jest.fn() }
    const notifications = { form: jest.fn(), save: jest.fn() }
    const input = { pluginName: '@example/apps', appName: 'example', operationId: 'operation' }
    const call = (path: string, body?: object, method = body ? 'POST' : 'GET') =>
        fetch(`${origin}/system/setup/apps/${path}`, {
            method,
            headers: { 'content-type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {})
        })

    beforeAll(async () => {
        await init({ lng: 'en' })
        const module = await Test.createTestingModule({
            controllers: [
                SystemApplicationsContextController,
                SystemApplicationsController,
                SystemApplicationViewController,
                MarketplaceApplicationViewController
            ],
            providers: [
                { provide: ApplicationViewProvider, useValue: views },
                { provide: QueryBus, useValue: queries },
                OnboardingApplicationCatalogService,
                SystemApplicationsScopeService,
                SystemApplicationsGuard,
                { provide: getRepositoryToken(Organization), useValue: organizations },
                { provide: CommandBus, useValue: commands },
                { provide: PluginApplicationService, useValue: applications },
                { provide: OrganizationSettingsService, useValue: settings },
                { provide: ApplicationNotificationsService, useValue: notifications }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organization.id)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        organizations.find.mockResolvedValue([organization])
        commands.execute.mockResolvedValue({ id: 'user' })
        applications.initialize.mockResolvedValue({ appId: 'example', status: 'ready' })
        applications.prepare.mockResolvedValue({ status: 'configuring' })
        applications.bindToolset.mockResolvedValue({ status: 'configuring' })
        applications.discardConfiguration.mockResolvedValue({ status: 'not_installed' })
        applications.getDefinition.mockResolvedValue({ config: { scope: 'organization' }, scope: 'organization' })
        applications.getCatalog.mockResolvedValue([])
        queries.execute.mockImplementation(async (query) =>
            query instanceof GetApplicationPluginReadinessQuery ? { ready: true, plugins: [] } : []
        )
        applications.getDetail.mockResolvedValue({
            application: { config: { scope: 'organization' } },
            canUpdate: true
        })
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app?.close())

    it('serves a fixed system view and directory through the default organization guard', async () => {
        expect(await (await call('view/manifest')).json()).toEqual({ key: 'system' })
        const entry = await call('view/entry')
        expect(entry.headers.get('cache-control')).toContain('no-store')
        expect(await entry.json()).toEqual({ html: '<main></main>' })
        expect(await (await call('view/data')).json()).toEqual({ items: [] })
        expect((await call('view/action', { actionKey: 'initialize', input })).status).toBe(201)
        expect(views.embeddedAction).toHaveBeenCalledWith('system', 'initialize', input)
    })
    it('rejects the wrong default organization and a missing install permission before serving the view', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('other')
        for (const part of ['manifest', 'entry', 'data']) expect((await call('view/' + part)).status).toBe(403)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organization.id)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        expect((await call('view/action', { actionKey: 'initialize', input })).status).toBe(403)
        expect(views.embeddedAction).not.toHaveBeenCalled()
        expect(views.getRemoteComponentEntry).not.toHaveBeenCalled()
    })
    it('selects single-app mode by route, rejects extra request fields and exposes no onboarding directory', async () => {
        const url = origin + '/plugin-applications/view/'
        const post = (body: object) =>
            fetch(url + 'action', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(body)
            })
        expect(await (await fetch(url + 'manifest')).json()).toEqual({ key: 'single' })
        expect((await fetch(url + 'data')).status).toBe(404)
        expect((await post({ actionKey: 'detail', input, mode: 'system' })).status).toBe(400)
        expect((await post({ actionKey: 'detail', input })).status).toBe(201)
        expect(views.embeddedAction).toHaveBeenCalledTimes(1)
        expect(views.embeddedAction).toHaveBeenCalledWith('single', 'detail', input)
    })

    it('resolves the tenant default even when the selected organization is different', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('other-organization')
        const response = await call('context')
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual({ organization })
        expect(organizations.find).toHaveBeenCalledWith({ where: { tenantId: 'tenant', isDefault: true }, take: 2 })
        expect(commands.execute).toHaveBeenCalledWith(
            new ResolveUserOrganizationAccessCommand({
                tenantId: 'tenant',
                organizationId: organization.id,
                userId: 'user'
            })
        )
    })

    it.each([{ rows: [] }, { rows: [organization, { ...organization, id: 'duplicate' }] }])(
        'rejects missing or ambiguous default organizations',
        async ({ rows }) => {
            organizations.find.mockResolvedValue(rows)
            expect((await call('context')).status).toBe(404)
            expect(commands.execute).not.toHaveBeenCalled()
        }
    )

    it('does not use the previous organization or tenant scope for initialization or configuration', async () => {
        for (const organizationId of ['other-organization', null]) {
            jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
            expect((await call('initialize', input)).status).toBe(403)
            expect((await call('prepare', { pluginName: input.pluginName, appName: input.appName })).status).toBe(403)
        }
        expect(applications.initialize).not.toHaveBeenCalled()
        expect(applications.prepare).not.toHaveBeenCalled()
    })

    it('revalidates default-organization membership and installation permission', async () => {
        commands.execute.mockResolvedValue(null)
        expect((await call('initialize', input)).status).toBe(403)
        commands.execute.mockResolvedValue({ id: 'user' })
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        expect((await call('initialize', input)).status).toBe(403)
        expect(applications.initialize).not.toHaveBeenCalled()
    })

    it('waits for every dependency before exposing configuration or allowing initialization', async () => {
        queries.execute.mockImplementation(async (query) =>
            query instanceof GetApplicationPluginReadinessQuery ? { ready: false, plugins: [] } : []
        )
        expect((await call('detail?pluginName=p&appName=a')).status).toBe(503)
        expect((await call('initialize', input)).status).toBe(503)
        expect(applications.getDetail).not.toHaveBeenCalled()
        expect(applications.initialize).not.toHaveBeenCalled()
    })

    it('accepts a verified organization file package and rechecks visibility before initialization', async () => {
        const identity = { pluginName: 'agent-plugin/example', appName: 'example' }
        const application = { ...identity, id: 'example', config: { scope: 'organization' } }
        applications.getCatalog.mockResolvedValue([{ application, status: { status: 'ready' } }])
        let enabled = true
        queries.execute.mockImplementation(async (query) => {
            if (query instanceof GetApplicationPluginReadinessQuery) return { ready: false, plugins: [] }
            if (query instanceof ListAgentPluginApplicationsQuery && enabled) {
                return [{ source: 'agent-plugin', application }]
            }
            return []
        })
        const response = await call('catalog')
        expect(await response.json()).toMatchObject([{ ...identity, availability: 'available' }])
        expect(queries.execute).toHaveBeenCalledWith(
            new ListAgentPluginApplicationsQuery('organization', false, identity)
        )
        const detail = 'detail?' + new URLSearchParams(identity)
        expect((await call(detail)).status).toBe(200)
        application.config.scope = 'personal'
        expect((await call(detail)).status).toBe(503)
        application.config.scope = 'organization'
        enabled = false
        expect((await call('initialize', { ...input, ...identity })).status).toBe(503)
        expect(applications.initialize).not.toHaveBeenCalled()
    })

    it('keeps a known native dependency plan authoritative while a plugin is activating', async () => {
        queries.execute.mockResolvedValue({ ready: false, plugins: [{ installed: true, ready: false }] })
        expect((await call('detail?pluginName=p&appName=a')).status).toBe(503)
        expect(queries.execute).not.toHaveBeenCalledWith(expect.any(ListAgentPluginApplicationsQuery))
    })

    it('uses the existing initializer with an explicit organization scope, preserving configured selections', async () => {
        const body = {
            ...input,
            primaryModelId: 'model',
            organizationSettings: { revision: 0, members: {}, queries: {} }
        }
        expect((await call('initialize', body)).status).toBe(201)
        expect(applications.initialize).toHaveBeenCalledWith({ ...body, installationScope: 'organization' })
    })

    it.each(['personal', 'tenant'])(
        'rejects %s scope across catalog, details, initialization and configuration',
        async (installationScope) => {
            expect((await call(`catalog?installationScope=${installationScope}`)).status).toBe(400)
            expect((await call(`detail?pluginName=p&appName=a&installationScope=${installationScope}`)).status).toBe(
                400
            )
            for (const path of ['prepare', 'discard-configuration']) {
                expect((await call(path, { pluginName: 'p', appName: 'a', installationScope })).status).toBe(400)
            }
            expect((await call('initialize', { ...input, installationScope })).status).toBe(400)
            expect(applications.initialize).not.toHaveBeenCalled()
        }
    )

    it.each(['organizationId', 'tenantId', 'workspaceId', 'ownerUserId'])(
        'rejects a client supplied %s',
        async (key) => {
            expect((await call('initialize', { ...input, [key]: 'foreign' })).status).toBe(400)
            expect(applications.initialize).not.toHaveBeenCalled()
        }
    )

    it('includes recommendations and organization definitions without readiness or marketplace checks', async () => {
        const curated = { pluginName: 'recommended', appName: 'unavailable' }
        queries.execute.mockResolvedValue([curated])
        applications.getDefinitions.mockResolvedValue([
            { pluginName: 'native', appName: 'personal', config: { scope: 'personal' } },
            { pluginName: 'agent-plugin/a', appName: 'a', config: { scope: ['personal', 'organization'] } }
        ])
        expect(await app.get(OnboardingApplicationCatalogService).identities()).toEqual([
            curated,
            { pluginName: 'agent-plugin/a', appName: 'a' }
        ])
        expect(queries.execute).toHaveBeenCalledTimes(1)
        expect(queries.execute).toHaveBeenCalledWith(new ListSetupApplicationIdentitiesQuery())
        expect(applications.getCatalog).not.toHaveBeenCalled()
    })

    it('only offers applications declaring organization installation, including dual-scope apps', async () => {
        const items = ['personal', 'organization', ['personal', 'organization']].map((scope, index) => ({
            application: { id: String(index), scope: 'organization', config: { scope } },
            status: { status: 'not_installed' }
        }))
        applications.getCatalog.mockResolvedValue(items)
        const response = await call('catalog')
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(
            items
                .slice(1)
                .map((application) => ({ id: application.application.id, availability: 'available', application }))
        )
        expect(applications.getCatalog).toHaveBeenCalledWith('organization', {})
    })

    it('keeps configuration and notification reads in organization scope and disallows personal-only definitions', async () => {
        for (const path of ['organization-settings', 'notification-settings']) {
            expect((await call(`${path}?pluginName=p&appName=a`)).status).toBe(200)
        }
        expect(applications.getDefinition).toHaveBeenCalledWith('p', 'a', 'organization')
        applications.getDefinition.mockResolvedValue({ config: { scope: 'personal' } })
        expect((await call('organization-settings?pluginName=p&appName=a')).status).toBe(400)
    })

    it('dispatches a validated installation only after authorizing the default organization', async () => {
        commands.execute.mockImplementation(async (command) =>
            command instanceof EnsureSetupApplicationPluginCommand ? { success: true } : { id: 'user' }
        )
        const response = await call('ensure-plugin', { pluginName: '@example/app', appName: 'app' })
        expect(response.status).toBe(201)
        expect(await response.json()).toEqual({ success: true })
        expect(commands.execute).toHaveBeenLastCalledWith(
            new EnsureSetupApplicationPluginCommand('@example/app', 'app')
        )
    })

    it('merges uninstalled recommendations through the same catalog endpoint', async () => {
        const recommendation = {
            id: 'p:a',
            pluginName: 'p',
            appName: 'a',
            displayName: 'App',
            availability: 'installable'
        }
        queries.execute.mockResolvedValue([recommendation])
        const response = await call('catalog')
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual([recommendation])
        expect(queries.execute).toHaveBeenCalledWith(new ListSetupApplicationsQuery([]))
    })

    it('validates plugin installation scope and rejects caller-owned installation settings', async () => {
        for (const input of [
            { pluginName: 'p', appName: 'a', installationScope: 'personal' },
            { pluginName: 'p', appName: 'a', organizationId: 'other' },
            { pluginName: 'p', appName: 'a', version: 'untrusted' },
            { pluginName: 'p' }
        ])
            expect((await call('ensure-plugin', input)).status).toBe(400)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('other')
        expect((await call('ensure-plugin', { pluginName: 'p', appName: 'a' })).status).toBe(403)
    })

    it('does not expose separate plugin or recommended resource initialization', async () => {
        expect((await call('resources')).status).toBe(404)
        expect((await call('resources', {})).status).toBe(404)
        expect(applications.initialize).not.toHaveBeenCalled()
        expect((await fetch(`${origin}/system/setup/plugins`, { method: 'POST' })).status).toBe(404)
    })
})
