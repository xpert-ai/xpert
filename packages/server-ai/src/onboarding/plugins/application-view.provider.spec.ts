import { getRepositoryToken } from '@nestjs/typeorm'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { ApplicationAccessService } from '../../plugin-resource/application/application-access.service'
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { XpertWorkspaceService } from '../../xpert-workspace/workspace.service'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { ApplicationManagementService } from '../../plugin-resource/application-management/application-management.service'
import { ApplicationTeamService } from './application-team.service'
import { ApplicationModelSetupService } from '../../plugin-resource/application-setup/application-model-setup.service'
import { ApplicationRoleSharingService } from '../../plugin-resource/role-sharing/role-sharing.service'
import { BadRequestException, ForbiddenException, NotFoundException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { OrganizationSettingsService } from '../../plugin-resource/application-setup/organization-settings.service'
import { ApplicationNotificationsService } from '../../plugin-resource/application-setup/application-notifications.service'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { OrganizationOnboardingService } from '../organization/organization-onboarding.service'
import { OrganizationOnboardingScopeService } from '../organization/organization-onboarding-scope.service'
import { SystemApplicationsScopeService } from '../system/system-applications-scope.service'
import {
    MarketplaceApplicationViewController,
    SystemApplicationViewController
} from './embedded-application-view.controller'
import { OrganizationViewHost } from './application-view.controller'
import { ApplicationViewProvider } from './application-view.provider'
import { applicationSlot, viewRequest } from './application-view.schema'
import { ALL_CATALOG_SLOT } from '../../xpert-marketplace/all-catalog-view.provider'
import { CONNECTOR_CATALOG_SLOT } from '../../xpert-marketplace/connector-catalog-view.provider'
import { EXPERT_CATALOG_SLOT } from '../../xpert-marketplace/xpert-marketplace-view.provider'
import { SKILL_CATALOG_SLOT } from '../../xpert-marketplace/skill-catalog-view.provider'
import { TEMPLATE_CATALOG_SLOT } from '../../xpert-marketplace/template-catalog-view.provider'

describe('organization application remote views', () => {
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        hostId: 'org',
        hostType: 'organization',
        userId: 'user',
        slots: []
    }
    const catalog = { catalog: jest.fn(), assertPluginsReady: jest.fn(), ensurePlugin: jest.fn() }
    const queries = { execute: jest.fn() }
    const templates = { getPluginAvatars: jest.fn() }
    const sharing = { form: jest.fn(), candidates: jest.fn() }
    const management = {
        assertInstalledConfiguration: jest.fn(),
        detail: jest.fn(),
        preview: jest.fn(),
        reset: jest.fn()
    }
    const models = { run: jest.fn() }
    const apps = {
        getOverview: jest.fn(),
        updateApplication: jest.fn(),
        updateProgress: jest.fn(),
        getDefinition: jest.fn(),
        resolveSharingApplication: jest.fn(),
        getCardImages: jest.fn(),
        getCards: jest.fn(),
        getViewDetail: jest.fn(),
        getDetail: jest.fn(),
        initialize: jest.fn(),
        prepare: jest.fn(),
        bindConnector: jest.fn()
    }
    const onboarding = {
        applicationContext: jest.fn(),
        defer: jest.fn(),
        saveApplications: jest.fn(),
        completeApplications: jest.fn()
    }
    const scope = { context: jest.fn(), assertScope: jest.fn() }
    let http: INestApplication
    let provider: ApplicationViewProvider, host: OrganizationViewHost
    const target = { pluginName: '@example/app', appName: 'office', installationScope: 'organization' }
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [MarketplaceApplicationViewController, SystemApplicationViewController],
            providers: [
                { provide: SystemApplicationsScopeService, useValue: scope },
                ApplicationViewProvider,
                { provide: ApplicationManagementService, useValue: management },
                { provide: ApplicationTeamService, useValue: { run: jest.fn() } },
                { provide: ApplicationRoleSharingService, useValue: sharing },
                { provide: XpertTemplateService, useValue: templates },
                { provide: QueryBus, useValue: queries },
                OrganizationViewHost,
                { provide: PluginApplicationService, useValue: apps },
                { provide: OnboardingApplicationCatalogService, useValue: catalog },
                { provide: OrganizationOnboardingScopeService, useValue: scope },
                { provide: OrganizationOnboardingService, useValue: onboarding },
                { provide: ApplicationModelSetupService, useValue: models },
                { provide: OrganizationSettingsService, useValue: { form: jest.fn() } },
                { provide: ApplicationNotificationsService, useValue: { form: jest.fn() } }
            ]
        }).compile()
        provider = module.get(ApplicationViewProvider)
        host = module.get(OrganizationViewHost)
        http = module.createNestApplication({ logger: false })
        await http.listen(0, '127.0.0.1')
    })
    afterAll(() => http.close())
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        scope.context.mockResolvedValue(context)
    })
    afterEach(() => jest.restoreAllMocks())
    it('declares every Explore catalog slot on the organization host', () => {
        expect(host.slots.map((slot) => slot.key)).toEqual([
            applicationSlot,
            EXPERT_CATALOG_SLOT,
            ALL_CATALOG_SLOT,
            CONNECTOR_CATALOG_SLOT,
            SKILL_CATALOG_SLOT,
            TEMPLATE_CATALOG_SLOT
        ])
    })
    it('limits ordinary organization members to discovery without setup and preflight', async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        expect(provider.getViewManifests(context, applicationSlot).map((item) => item.key)).toEqual(['discover'])
        await expect(provider.getViewData(context, 'setup')).rejects.toThrow(ForbiddenException)
        for (const action of [
            'initialize',
            'detail',
            'role-sharing',
            'update',
            'settings',
            'management',
            'reset-preview',
            'reset',
            'save-settings',
            'save-notifications',
            'initialize-with-sharing'
        ]) {
            await expect(provider.embeddedAction('single', action, target)).rejects.toThrow(ForbiddenException)
            await expect(provider.executeViewAction(context, 'discover', action, { input: target })).rejects.toThrow(
                ForbiddenException
            )
        }
        await expect(provider.embeddedAction('single', 'team', target)).resolves.toMatchObject({ success: true })
        expect(apps.getViewDetail).not.toHaveBeenCalled()
    })

    it('keeps embedded views out of the general registry and forbids switching onboarding owners', async () => {
        for (const mode of ['system', 'single'] as const) {
            const manifest = provider.embeddedManifest(mode)
            expect(manifest.key).toBe('platform.application-management__' + mode)
            expect(manifest.hostType).toBe(mode)
            expect(provider.getViewManifests(context, applicationSlot).some((m) => m.key === mode)).toBe(false)
            await expect(provider.executeViewAction(context, mode, 'detail', { input: target })).rejects.toThrow(
                ForbiddenException
            )
            for (const key of [
                'progress',
                'defer',
                'complete',
                'other',
                ...(mode === 'single' ? ['ensure-plugin'] : [])
            ]) {
                await expect(provider.embeddedAction(mode, key, target)).rejects.toThrow(ForbiddenException)
            }
        }
        expect(onboarding.saveApplications).not.toHaveBeenCalled()
        expect(catalog.ensurePlugin).not.toHaveBeenCalled()
    })
    it('lists system setup apps without reading organization progress and refuses personal installation', async () => {
        catalog.catalog.mockResolvedValueOnce([])
        expect(await provider.systemDirectory()).toEqual({ items: [] })
        expect(catalog.catalog).toHaveBeenCalledWith({ setup: true })
        expect(onboarding.applicationContext).not.toHaveBeenCalled()
        await expect(
            provider.embeddedAction('system', 'initialize', {
                ...target,
                installationScope: 'personal',
                operationId: 'id'
            })
        ).rejects.toThrow(ForbiddenException)
        expect(apps.initialize).not.toHaveBeenCalled()
    })
    it('allows personal details but refuses tenant or missing scope and restricts recipients to organizations', async () => {
        apps.getViewDetail.mockResolvedValueOnce({ application: { config: { scope: 'personal' } }, preflight: {} })
        await provider.embeddedAction('single', 'detail', { ...target, installationScope: 'personal' })
        expect(apps.getViewDetail).toHaveBeenCalledWith(target.pluginName, target.appName, 'personal', { setup: false })
        for (const installationScope of ['tenant', undefined])
            await expect(provider.embeddedAction('single', 'detail', { ...target, installationScope })).rejects.toThrow(
                BadRequestException
            )
        await expect(
            provider.embeddedAction('single', 'share-users', { ...target, installationScope: 'personal' })
        ).rejects.toThrow(BadRequestException)
        expect(apps.resolveSharingApplication).not.toHaveBeenCalled()
        await provider.embeddedAction('single', 'share-groups', { ...target, search: ' team ', skip: 10 })
        expect(sharing.candidates).toHaveBeenCalledWith({ ...target, search: 'team', skip: 10 }, true)
        expect(apps.resolveSharingApplication).toHaveBeenCalledTimes(1)
    })
    const id = '00000000-0000-4000-8000-000000000001'
    it('reads discovery metadata without starting setup or accepting a workspace', async () => {
        const input = { ...target, installationScope: 'tenant' }
        await provider.executeViewAction(context, 'discover', 'overview', { input })
        expect(apps.getOverview).toHaveBeenCalledWith(input)
        await expect(provider.executeViewAction(context, 'setup', 'overview', { input })).rejects.toThrow(
            ForbiddenException
        )
        await expect(
            provider.executeViewAction(context, 'discover', 'overview', { input: { ...input, workspaceId: 'other' } })
        ).rejects.toThrow(BadRequestException)
        expect(apps.getViewDetail).not.toHaveBeenCalled()
        expect(apps.initialize).not.toHaveBeenCalled()
    })
    it('keeps reset previews and decisions inside an authorized, bound organization installation', async () => {
        const version = '1234567890123.' + 'a'.repeat(64)
        for (const action of ['management', 'reset-preview', 'reset']) {
            await expect(provider.embeddedAction('system', action, target)).rejects.toThrow(ForbiddenException)
            await expect(provider.executeViewAction(context, 'setup', action, { input: target })).rejects.toThrow(
                ForbiddenException
            )
            await expect(
                provider.embeddedAction('single', action, { ...target, installationScope: 'personal' })
            ).rejects.toThrow(ForbiddenException)
            await expect(
                provider.embeddedAction('single', action, { ...target, workspaceId: 'injected' })
            ).rejects.toThrow(BadRequestException)
        }
        await expect(provider.embeddedAction('single', 'reset', target)).rejects.toThrow(BadRequestException)
        expect(management.reset).not.toHaveBeenCalled()
        await provider.embeddedAction('single', 'management', target)
        await provider.executeViewAction(context, 'discover', 'reset-preview', { input: target })
        await provider.embeddedAction('single', 'reset', { ...target, version, acknowledgeArchive: true })
        expect(management.assertInstalledConfiguration).toHaveBeenCalledWith(target.pluginName, target.appName, true)
        expect(management.detail).toHaveBeenCalledWith(target)
        expect(management.preview).toHaveBeenCalledWith(target)
        expect(management.reset).toHaveBeenCalledWith({ ...target, version, acknowledgeArchive: true })
    })
    it('checks management again before configuration reads, saves or resets', async () => {
        for (const key of [
            'detail',
            'role-sharing',
            'initialize',
            'settings',
            'save-settings',
            'notifications',
            'save-notifications',
            'prepare-connector',
            'bind-connector',
            'update',
            'reset'
        ]) {
            management.assertInstalledConfiguration.mockRejectedValueOnce(new ForbiddenException())
            await expect(provider.embeddedAction('single', key, target)).rejects.toThrow(ForbiddenException)
        }
        expect(apps.getViewDetail).not.toHaveBeenCalled()
        expect(apps.initialize).not.toHaveBeenCalled()
        expect(management.reset).not.toHaveBeenCalled()
    })
    it('limits scoped releases to detail and discovery, without accepting resource bindings', async () => {
        const update = { ...target, operationId: id, resume: true }
        await provider.embeddedAction('single', 'update-progress', target)
        expect(apps.updateProgress).toHaveBeenCalledWith(target)
        await provider.executeViewAction(context, 'discover', 'update', { input: update })
        expect(apps.updateApplication).toHaveBeenCalledWith(update)
        for (const key of ['update', 'update-progress']) {
            await expect(provider.embeddedAction('system', key, target)).rejects.toThrow(ForbiddenException)
            await expect(provider.executeViewAction(context, 'setup', key, { input: target })).rejects.toThrow(
                ForbiddenException
            )
            for (const installationScope of ['tenant', undefined])
                await expect(provider.embeddedAction('single', key, { ...target, installationScope })).rejects.toThrow(
                    ForbiddenException
                )
        }
        await expect(
            provider.embeddedAction('single', 'update', { ...update, resume: false, standaloneBindings: [] })
        ).rejects.toThrow(BadRequestException)
        await expect(
            provider.embeddedAction('single', 'update', { ...update, workspaceId: 'foreign' })
        ).rejects.toThrow(BadRequestException)
        expect(apps.updateApplication).toHaveBeenCalledTimes(1)
    })
    it('uses the authorized model service and rejects invalid scopes, operations and receipts', async () => {
        const app = { config: { scope: 'organization' } }
        apps.getDefinition.mockResolvedValue(app)
        const operation = { ...target, step: 'connections' }
        await provider.executeViewAction(context, 'discover', 'model-setup', { input: operation })
        expect(models.run).toHaveBeenCalledWith(app, operation)
        for (const input of [
            { ...operation, installationScope: 'personal' },
            { ...operation, step: 'bootstrap-apply' },
            { ...operation, organizationId: 'other' }
        ])
            await expect(provider.embeddedAction('single', 'model-setup', input)).rejects.toThrow(BadRequestException)
        expect(models.run).toHaveBeenCalledTimes(1)
        expect(apps.initialize).not.toHaveBeenCalled()
    })
    const groupId = '00000000-0000-4000-8000-000000000002'
    const initialization = {
        ...target,
        operationId: 'action',
        roleAssignments: { 'assistant:primary': { roleKey: 'reader', appointmentId: null } },
        systemIntegrations: { storage: { kind: 'integration', integrationId: id } }
    }
    const grants = { 'assistant:primary': { revision: null, userIds: [id], groupIds: [groupId] } }
    const payload = { initialization, sharing: grants }

    describe('embedded organization configuration guard', () => {
        const row = { tenantId: 'tenant', organizationId: 'org', workspaceId: 'previous', status: 'ready' }
        const workspaces = { findOne: jest.fn() }
        const installations = { findOneBy: jest.fn(), manager: { getRepository: () => workspaces } }
        const access = { assertMembership: jest.fn() }
        const workspaceAccess = { assertCanManage: jest.fn() }

        beforeAll(async () => {
            const module = await Test.createTestingModule({
                providers: [
                    ApplicationManagementService,
                    { provide: getRepositoryToken(PluginApplicationInstallation), useValue: installations },
                    { provide: PluginApplicationService, useValue: apps },
                    { provide: ApplicationAccessService, useValue: access },
                    { provide: XpertWorkspaceService, useValue: {} },
                    { provide: XpertWorkspaceAccessService, useValue: workspaceAccess },
                    { provide: AssistantSharingService, useValue: {} }
                ]
            }).compile()
            const guard = module.get(ApplicationManagementService)
            management.assertInstalledConfiguration.mockImplementation(guard.assertInstalledConfiguration.bind(guard))
        })
        afterAll(() => {
            management.assertInstalledConfiguration.mockReset()
            apps.getViewDetail.mockReset()
            apps.getDetail.mockReset()
            apps.prepare.mockReset()
        })
        beforeEach(() => {
            installations.findOneBy.mockResolvedValue(row)
            workspaces.findOne.mockResolvedValue(null)
            workspaceAccess.assertCanManage.mockRejectedValue(new NotFoundException())
        })
        async function post(actionKey: string, input: object = target) {
            return fetch((await http.getUrl()) + '/plugin-applications/view/action', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ actionKey, input })
            })
        }

        it.each(['ready', 'degraded'])('opens setup for a %s installation after hard deletion', async (status) => {
            installations.findOneBy.mockResolvedValue({ ...row, status })
            apps.getViewDetail.mockResolvedValueOnce({ status: { status: 'not_installed' }, preflight: {} })
            const detail = await post('detail')
            expect(detail.status).toBe(201)
            expect(await detail.json()).toMatchObject({ data: { status: { status: 'not_installed' } } })
            expect(access.assertMembership).toHaveBeenCalled()
            expect(workspaces.findOne).toHaveBeenCalledWith({
                where: { id: row.workspaceId, tenantId: row.tenantId, organizationId: row.organizationId },
                select: { id: true },
                withDeleted: true
            })
            for (const key of ['settings', 'notifications', 'role-sharing', 'share-users', 'share-groups'])
                expect((await post(key)).status).toBe(201)
            expect((await post('model-setup', { ...target, step: 'connections' })).status).toBe(201)
            apps.getDetail.mockResolvedValueOnce({
                status: { initializationAccess: 'allowed' },
                preflight: { connectorRequirements: [{ key: 'files', providerAvailable: true }] }
            })
            apps.prepare.mockResolvedValueOnce({ workspaceId: 'replacement' })
            const prepared = await post('prepare-connector', { ...target, key: 'files' })
            expect(await prepared.json()).toMatchObject({ data: { workspaceId: 'replacement' } })
            installations.findOneBy.mockResolvedValueOnce({ ...row, workspaceId: 'replacement', status: 'configuring' })
            expect((await post('bind-connector', { ...target, key: 'files', bindingId: id })).status).toBe(201)
            expect((await post('initialize', initialization)).status).toBe(201)
            expect((await post('initialize-with-sharing', payload)).status).toBe(201)
            expect(apps.initialize).toHaveBeenCalledTimes(2)
            expect(workspaceAccess.assertCanManage).not.toHaveBeenCalled()
        })

        it.each(['ready', 'degraded'])(
            'rejects actions targeting the previous %s installation after hard deletion',
            async (status) => {
                installations.findOneBy.mockResolvedValue({ ...row, status })
                for (const action of [
                    'management',
                    'reset-preview',
                    'reset',
                    'save-settings',
                    'save-notifications',
                    'update',
                    'update-progress'
                ])
                    expect((await post(action)).status).toBe(409)
                expect(workspaceAccess.assertCanManage).not.toHaveBeenCalled()
                expect(management.reset).not.toHaveBeenCalled()
            }
        )

        it('rejects nonmembers before looking up a detached workspace', async () => {
            access.assertMembership.mockRejectedValueOnce(new ForbiddenException())
            expect((await post('detail')).status).toBe(403)
            expect(workspaces.findOne).not.toHaveBeenCalled()
            expect(apps.getViewDetail).not.toHaveBeenCalled()
        })

        it('keeps recoverable workspaces, running updates and denied managers out of fresh setup', async () => {
            workspaces.findOne.mockImplementation(async ({ withDeleted }) =>
                withDeleted ? { id: row.workspaceId } : null
            )
            expect((await post('initialize', initialization)).status).toBe(404)
            workspaces.findOne.mockResolvedValue(null)
            installations.findOneBy.mockResolvedValueOnce({ ...row, updateRelease: { status: 'running' } })
            expect((await post('initialize', initialization)).status).toBe(404)
            workspaces.findOne.mockResolvedValue({ id: row.workspaceId })
            workspaceAccess.assertCanManage.mockRejectedValueOnce(new ForbiddenException())
            expect((await post('initialize', initialization)).status).toBe(403)
            expect(workspaceAccess.assertCanManage).toHaveBeenCalledTimes(3)
            expect(apps.initialize).not.toHaveBeenCalled()
        })
    })

    it.each(['system', 'single', 'setup', 'discover'] as const)(
        'uses one organization role and sharing workflow in %s',
        async (mode) => {
            const embedded = mode === 'single' || mode === 'system'
            const manifest = embedded
                ? provider.embeddedManifest(mode)
                : provider.getViewManifests(context, applicationSlot).find((view) => view.key === mode)
            const run = (action: string, input: Record<string, unknown>) =>
                embedded
                    ? provider.embeddedAction(mode, action, input)
                    : provider.executeViewAction(context, mode, action, { input })
            const actions = ['role-sharing', 'share-users', 'share-groups', 'initialize-with-sharing']
            expect(manifest?.actions?.map((item) => item.key)).toEqual(expect.arrayContaining(actions))
            const resolved = { application: target }
            apps.resolveSharingApplication.mockResolvedValue(resolved)
            sharing.form.mockResolvedValueOnce({ canManage: false, canUseGroups: false, rows: {} })
            await expect(run('role-sharing', target)).resolves.toMatchObject({ data: { canManage: false } })
            expect(sharing.form).toHaveBeenCalledWith(resolved)
            await run('share-users', target)
            await run('share-groups', { ...target, search: ' team ', skip: 10 })
            expect(sharing.candidates).toHaveBeenCalledWith({ ...target, search: '', skip: 0 }, false)
            expect(sharing.candidates).toHaveBeenCalledWith({ ...target, search: 'team', skip: 10 }, true)
            expect(apps.resolveSharingApplication).toHaveBeenCalledTimes(3)
            await expect(
                run('initialize-with-sharing', {
                    ...payload,
                    initialization: { ...initialization, roleAssignments: {} }
                })
            ).rejects.toThrow(BadRequestException)
            await expect(
                run('initialize-with-sharing', {
                    ...payload,
                    initialization: { ...initialization, installationScope: 'personal' }
                })
            ).rejects.toThrow(BadRequestException)
            await expect(run('share-users', { ...target, organizationId: 'other' })).rejects.toThrow(
                BadRequestException
            )
            apps.resolveSharingApplication.mockRejectedValueOnce(new ForbiddenException())
            await expect(run('share-groups', target)).rejects.toThrow(ForbiddenException)
            expect(sharing.candidates).toHaveBeenCalledTimes(2)
            if (mode === 'setup' || mode === 'system') {
                catalog.assertPluginsReady.mockRejectedValueOnce(new Error('activating'))
                await expect(run('initialize-with-sharing', payload)).rejects.toThrow('activating')
                expect(catalog.assertPluginsReady).toHaveBeenCalledWith(target.pluginName, target.appName)
            }
            expect(apps.initialize).not.toHaveBeenCalled()
            await run('initialize-with-sharing', payload)
            expect(apps.initialize).toHaveBeenCalledTimes(1)
            expect(apps.initialize).toHaveBeenCalledWith(initialization, {}, grants)
            expect(onboarding.saveApplications).not.toHaveBeenCalled()
        }
    )

    it.each(['system/setup/apps/view', 'plugin-applications/view'])(
        'validates recipient queries and a ready edit through the %s HTTP boundary',
        async (path) => {
            const url = (await http.getUrl()) + '/' + path + '/action'
            const post = (actionKey: string, input: object) =>
                fetch(url, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ actionKey, input })
                })
            if (path.startsWith('system')) {
                scope.assertScope.mockRejectedValueOnce(new ForbiddenException())
                expect((await post('role-sharing', target)).status).toBe(403)
                expect(apps.resolveSharingApplication).not.toHaveBeenCalled()
            }
            expect((await post('share-users', { ...target, skip: '5' })).status).toBe(201)
            expect(sharing.candidates).toHaveBeenCalledWith({ ...target, search: '', skip: 5 }, false)
            expect((await post('share-groups', { ...target, tenantId: 'other' })).status).toBe(400)
            expect((await post('initialize-with-sharing', { ...payload, mode: 'single' })).status).toBe(400)
            expect(apps.initialize).not.toHaveBeenCalled()
            const edit = {
                initialization: {
                    ...target,
                    operationId: 'save',
                    roleAssignments: { 'assistant:primary': { roleKey: 'reader', appointmentId: id } }
                },
                sharing: { 'assistant:primary': { userIds: [], groupIds: [groupId], revision: id } }
            }
            expect((await post('initialize-with-sharing', edit)).status).toBe(201)
            expect(apps.initialize).toHaveBeenCalledWith(edit.initialization, {}, edit.sharing)
            apps.initialize.mockRejectedValueOnce(new ForbiddenException())
            expect((await post('initialize-with-sharing', edit)).status).toBe(403)
        }
    )
    it('binds the organization host to the current member and checks active membership before serving a view', async () => {
        expect(host.resolve('another')).toBeNull()
        expect(await host.canRead(context)).toBe(true)
        expect(scope.context).toHaveBeenCalledWith(false)
        for (const mismatch of [
            { hostId: 'other' },
            { userId: 'other' },
            { tenantId: 'other' },
            { organizationId: 'other' }
        ]) {
            const other = { ...context, ...mismatch }
            expect(await host.canRead(other)).toBe(false)
            expect(provider.getViewManifests(other, applicationSlot)).toEqual([])
            await expect(provider.executeViewAction(other, 'setup', 'defer', { input: {} })).rejects.toThrow(
                ForbiddenException
            )
        }
        scope.context.mockRejectedValueOnce(new ForbiddenException())
        await expect(host.canRead(context)).rejects.toThrow(ForbiddenException)
    })
    it('shares one entry, keeping progress and plugin installation exclusive to the organization guide', async () => {
        const views = provider.getViewManifests(context, applicationSlot)
        expect(views.map((v) => v.key)).toEqual(['setup', 'discover'])
        expect(views[0].view).toEqual(views[1].view)
        expect(views[0].clientCommands).toContainEqual({ key: 'integrations' })
        expect(views[1].clientCommands).not.toContainEqual({ key: 'integrations' })
        for (const key of ['progress', 'complete', 'defer', 'ensure-plugin']) {
            expect(views[1].actions?.some((a) => a.key === key)).toBe(false)
            await expect(provider.executeViewAction(context, 'discover', key, { input: {} })).rejects.toThrow(
                ForbiddenException
            )
        }
        apps.getCards.mockResolvedValue([{ application: { id: 'app' } }])
        expect(await provider.getViewData(context, 'discover')).toEqual({
            items: [{ application: { id: 'app' }, availability: 'available' }]
        })
        expect(onboarding.applicationContext).not.toHaveBeenCalled()
        expect(onboarding.defer).not.toHaveBeenCalled()
        expect(catalog.catalog).not.toHaveBeenCalled()
    })
    it('batches template portraits without changing their order or exposing template data', async () => {
        const face = 'https://example.org/face.webp'
        templates.getPluginAvatars.mockResolvedValueOnce(new Map([['demo:lead', { url: face, extra: 'private' }]]))
        apps.getCards.mockResolvedValueOnce([
            { application: { id: 'one' }, assistantTemplateIds: ['demo:lead', 'demo:missing'] },
            { application: { id: 'two' }, assistantTemplateIds: ['demo:lead'] }
        ])
        expect(await provider.getViewData(context, 'discover')).toEqual({
            items: [
                { application: { id: 'one' }, availability: 'available', assistantAvatars: [face, null] },
                { application: { id: 'two' }, availability: 'available', assistantAvatars: [face] }
            ]
        })
        expect(templates.getPluginAvatars).toHaveBeenCalledTimes(1)
        expect(templates.getPluginAvatars.mock.calls[0][0]).toEqual(['demo:lead', 'demo:missing'])
        expect(apps.getCardImages).not.toHaveBeenCalled()
    })
    it('loads the declared cover only on request and rejects caller-supplied image sources', async () => {
        apps.getCardImages.mockResolvedValueOnce({ cover: 'https://example.org/cover.webp', icon: 'icon' })
        await expect(
            provider.executeViewAction(context, 'discover', 'cover', { input: { ...target, url: 'other' } })
        ).rejects.toThrow(BadRequestException)
        expect(apps.getCardImages).not.toHaveBeenCalled()
        await expect(provider.executeViewAction(context, 'setup', 'cover', { input: target })).resolves.toEqual({
            success: true,
            data: { cover: 'https://example.org/cover.webp' }
        })
        expect(apps.getCardImages).toHaveBeenCalledWith(target.pluginName, target.appName)
    })
    it('resolves the same authorized provider only once across model types, without requesting external URLs', async () => {
        const model = { provider: { id: 'example', iconUrl: 'http://localhost/assets/icon_small/en_US' } }
        apps.getViewDetail.mockResolvedValueOnce({
            preflight: { primaryModels: [model, model], visionModels: [model] }
        })
        queries.execute.mockResolvedValueOnce([
            Buffer.from(
                '<svg width="12" height="12" xmlns="http://www.w3.org/2000/svg"><rect width="12" height="12"/></svg>'
            ),
            'image/svg+xml'
        ])
        const response = await provider.executeViewAction(context, 'discover', 'detail', { input: target })
        expect(response.data).toMatchObject({
            providerIcons: { example: expect.stringMatching(/^data:image\/webp;base64,/) }
        })
        expect(queries.execute).toHaveBeenCalledTimes(1)
        expect(queries.execute).toHaveBeenCalledWith(
            expect.objectContaining({ provider: 'example', iconType: 'icon_small' })
        )
    })
    it('only the authenticated server resolves the scope, app definition and progress owner', async () => {
        expect(viewRequest.safeParse({ actionKey: 'progress', input: {}, organizationId: 'other' }).success).toBe(false)
        await expect(
            provider.executeViewAction(context, 'setup', 'prepare-connector', {
                input: { ...target, installationScope: 'personal' }
            })
        ).rejects.toThrow(ForbiddenException)
        await expect(
            provider.executeViewAction(context, 'discover', 'detail', { input: { ...target, userId: 'other' } })
        ).rejects.toThrow(BadRequestException)
        expect(apps.getViewDetail).not.toHaveBeenCalled()
        apps.getViewDetail.mockResolvedValueOnce({ preflight: {} })
        await provider.executeViewAction(context, 'discover', 'detail', {
            input: { ...target, installationScope: 'personal' }
        })
        expect(apps.getViewDetail).toHaveBeenCalledWith(target.pluginName, target.appName, 'personal', { setup: false })
        expect(catalog.assertPluginsReady).not.toHaveBeenCalled()
        await provider.executeViewAction(context, 'setup', 'defer', { input: {} })
        expect(onboarding.defer).toHaveBeenCalledWith('applications', true)
        const progress = { revision: 4, currentApplication: null, selectedApplications: [] }
        await provider.executeViewAction(context, 'setup', 'progress', { input: progress })
        expect(onboarding.saveApplications).toHaveBeenCalledWith(progress)
        await provider.executeViewAction(context, 'setup', 'complete', { input: { revision: 5 } })
        expect(onboarding.completeApplications).toHaveBeenCalledWith(5)
    })
    it('prepares only declared connectors and resolves workspace and provider from the application', async () => {
        const input = { ...target, key: 'mail' }
        apps.getDetail.mockResolvedValue({
            status: { initializationAccess: 'allowed' },
            preflight: { connectorRequirements: [{ key: 'mail', providerAvailable: true, provider: 'mail-provider' }] }
        })
        apps.prepare.mockResolvedValue({ workspaceId: 'workspace' })
        await expect(
            provider.executeViewAction(context, 'setup', 'prepare-connector', { input: { ...input, key: 'other' } })
        ).rejects.toThrow(ForbiddenException)
        expect(apps.prepare).not.toHaveBeenCalled()
        expect(await provider.executeViewAction(context, 'setup', 'prepare-connector', { input })).toEqual({
            success: true,
            data: { workspaceId: 'workspace', provider: 'mail-provider' }
        })
        expect(apps.prepare).toHaveBeenCalledWith(target)
        await expect(
            provider.executeViewAction(context, 'setup', 'bind-connector', {
                input: { ...input, bindingId: 'wrong', workspaceId: 'other' }
            })
        ).rejects.toThrow(BadRequestException)
        expect(apps.bindConnector).not.toHaveBeenCalled()
    })
    it('forwards the validated organization selection and operation id exactly once after plugin readiness', async () => {
        const input = {
            ...target,
            operationId: '00000000-0000-4000-8000-000000000001',
            primaryModelRole: 'primary',
            systemIntegrations: {
                data: { kind: 'integration', integrationId: '00000000-0000-4000-8000-000000000002' },
                reader: {
                    kind: 'document-transformer',
                    transformerType: 'parser',
                    transformerIntegration: '00000000-0000-4000-8000-000000000003'
                }
            },
            roleAssignments: { 'assistant:primary': { roleKey: 'editor', appointmentId: null } },
            toolsets: []
        }
        const status = { appId: 'office', status: 'ready' }
        apps.initialize.mockResolvedValueOnce(status)
        await expect(provider.executeViewAction(context, 'setup', 'initialize', { input })).resolves.toEqual({
            success: true,
            data: status
        })
        expect(catalog.assertPluginsReady).toHaveBeenCalledWith(target.pluginName, target.appName)
        expect(apps.initialize).toHaveBeenCalledTimes(1)
        expect(apps.initialize).toHaveBeenCalledWith(input)
    })
    it('does not initialize before plugin readiness or accept unknown business actions', async () => {
        catalog.assertPluginsReady.mockRejectedValueOnce(new Error('activating'))
        await expect(provider.executeViewAction(context, 'setup', 'initialize', { input: target })).rejects.toThrow(
            'activating'
        )
        await expect(provider.executeViewAction(context, 'setup', 'unknown', { input: target })).rejects.toThrow(
            BadRequestException
        )
        expect(apps.initialize).not.toHaveBeenCalled()
    })
})
