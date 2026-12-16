import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource, EntityTarget, FindOneOptions, FindOptionsWhere } from 'typeorm'
import { init } from 'i18next'
import { AIPermissionsEnum, ITenantSetting, IUser, OrganizationOnboardingContext, RolesEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Organization, ResolveUserOrganizationAccessCommand, TenantSettingGetCommand } from '@xpert-ai/server-core'
import { OrganizationOnboardingController } from './organization-onboarding.controller'
import { OrganizationOnboardingService } from './organization-onboarding.service'
import { OrganizationOnboardingScopeService } from './organization-onboarding-scope.service'
import { OrganizationOnboarding, UserOrganizationOnboarding } from './organization-onboarding.entity'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import {
    OrganizationApplicationsController,
    OrganizationApplicationsContextController,
    OrganizationApplicationsGuard
} from './organization-applications.controller'
import { OrganizationSettingsService } from '../../plugin-resource/application-setup/organization-settings.service'
import { ApplicationNotificationsService } from '../../plugin-resource/application-setup/application-notifications.service'

type ProgressRecord = OrganizationOnboarding | UserOrganizationOnboarding

/** Transaction fixture retains committed rows only, so rejected writes cannot mutate stored JSON. */
class ProgressRepository<T extends ProgressRecord> {
    rows: T[] = []
    private match(row: T, where: FindOptionsWhere<T>) {
        return Object.entries(where).every(([key, value]) => Reflect.get(row, key) === value)
    }
    async findOneBy(where: FindOptionsWhere<T>) {
        const row = this.rows.find((item) => this.match(item, where))
        return row ? structuredClone(row) : null
    }
    async findOneByOrFail(where: FindOptionsWhere<T>) {
        const row = await this.findOneBy(where)
        if (!row) throw new Error('Missing progress fixture')
        return row
    }
    async findOneOrFail(options: FindOneOptions<T>) {
        if (!options.where || Array.isArray(options.where)) throw new Error('Expected one scoped selector')
        expect(options.lock).toEqual({ mode: 'pessimistic_write' })
        return this.findOneByOrFail(options.where)
    }
    createQueryBuilder() {
        let value: T
        const builder = {
            insert: () => builder,
            values: (input: T) => {
                value = structuredClone(input)
                return builder
            },
            orIgnore: () => builder,
            execute: async () => {
                this.rows.push(Object.assign(value, { id: `${this.rows.length + 1}` }))
                return {}
            }
        }
        return builder
    }
    async save(row: T) {
        const index = this.rows.findIndex((item) => item.id === row.id)
        this.rows[index] = structuredClone(row)
        return row
    }
}

describe('organization entry authorization and independent HTTP progress', () => {
    let app: INestApplication, origin: string
    let organizationId: string, userId: string, grants: string[], settings: ITenantSetting, allowed: boolean
    let roleName: RolesEnum
    const organizations = { findOneBy: jest.fn() }
    const organizationProgress = new ProgressRepository<OrganizationOnboarding>()
    const personalProgress = new ProgressRepository<UserOrganizationOnboarding>()
    const catalog = { identities: jest.fn(), catalog: jest.fn(), assertPluginsReady: jest.fn() }
    const applications = { getDetail: jest.fn(), initialize: jest.fn() }
    const commands = { execute: jest.fn() },
        queries = { execute: jest.fn() }
    const getRepository = (entity: EntityTarget<ProgressRecord>) =>
        entity === OrganizationOnboarding ? organizationProgress : personalProgress
    const database = {
        getRepository,
        transaction: async <T>(work: (manager: { getRepository: typeof getRepository }) => Promise<T>) =>
            work({ getRepository })
    }
    const identity = { pluginName: '@example/application', appName: 'example' }
    const request = (path = '', method = 'GET', body?: object) =>
        fetch(`${origin}/organization-onboarding${path}`, {
            method,
            headers: { 'content-type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {})
        })
    const read = async (): Promise<OrganizationOnboardingContext> => (await request()).json()

    beforeAll(async () => {
        await init({ lng: 'en' })
        const module = await Test.createTestingModule({
            controllers: [
                OrganizationOnboardingController,
                OrganizationApplicationsController,
                OrganizationApplicationsContextController
            ],
            providers: [
                OrganizationOnboardingService,
                OrganizationOnboardingScopeService,
                OrganizationApplicationsGuard,
                { provide: OrganizationSettingsService, useValue: {} },
                { provide: ApplicationNotificationsService, useValue: {} },
                { provide: DataSource, useValue: database },
                { provide: CommandBus, useValue: commands },
                { provide: QueryBus, useValue: queries },
                { provide: getRepositoryToken(Organization), useValue: organizations },
                { provide: OnboardingApplicationCatalogService, useValue: catalog },
                { provide: PluginApplicationService, useValue: applications }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        organizationProgress.rows = []
        personalProgress.rows = []
        organizationId = 'organization-a'
        userId = 'user-a'
        allowed = true
        roleName = RolesEnum.TRIAL
        settings = {}
        grants = [AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.XPERT_EDIT]
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockImplementation(() => organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockImplementation(() => userId)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        organizations.findOneBy.mockImplementation(async ({ id }) => ({
            id,
            tenantId: 'tenant',
            isDefault: id === 'default'
        }))
        commands.execute.mockImplementation(
            async (command: ResolveUserOrganizationAccessCommand | TenantSettingGetCommand) => {
                if (command instanceof TenantSettingGetCommand) return settings
                if (!allowed) return null
                const user: IUser = {
                    id: userId,
                    tenantId: 'tenant',
                    roleId: 'role',
                    role: {
                        id: 'role',
                        name: roleName,
                        rolePermissions: grants.map((permission) => ({
                            tenantId: 'tenant',
                            roleId: 'role',
                            role: { id: 'role', name: roleName },
                            permission,
                            enabled: true
                        }))
                    }
                }
                return user
            }
        )
        queries.execute.mockResolvedValue('not_started')
        catalog.identities.mockResolvedValue([identity])
        catalog.catalog.mockResolvedValue([{ ...identity, availability: 'available' }])
        catalog.assertPluginsReady.mockResolvedValue(undefined)
        applications.getDetail.mockResolvedValue({ status: { status: 'ready' } })
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app.close())

    it('scopes the shared application APIs to the selected non-default organization', async () => {
        const response = await fetch(`${origin}/organization/setup/apps/context`)
        expect(response.status).toBe(200)
        expect((await response.json()).organization.id).toBe('organization-a')
        expect((await fetch(`${origin}/organization/setup/apps/catalog`)).status).toBe(200)
        expect(catalog.catalog).toHaveBeenCalledWith({ setup: true })
        applications.getDetail.mockResolvedValue({ application: { config: { scope: 'organization' } } })
        const detail = await fetch(`${origin}/organization/setup/apps/detail?${new URLSearchParams(identity)}`)
        expect(detail.status).toBe(200)
        expect(applications.getDetail).toHaveBeenCalledWith(identity.pluginName, identity.appName, 'organization', {
            setup: true
        })
        expect(commands.execute).toHaveBeenCalledWith(
            new ResolveUserOrganizationAccessCommand({
                tenantId: 'tenant',
                organizationId: 'organization-a',
                userId: 'user-a'
            })
        )
        expect(organizations.findOneBy).toHaveBeenCalledWith({
            id: 'organization-a',
            tenantId: 'tenant',
            isActive: true
        })
        applications.initialize.mockResolvedValue({ status: 'ready' })
        const initialized = await fetch(`${origin}/organization/setup/apps/initialize`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ...identity, operationId: 'operation' })
        })
        expect(initialized.status).toBe(201)
        expect(applications.initialize).toHaveBeenCalledWith({
            ...identity,
            operationId: 'operation',
            installationScope: 'organization'
        })
    })
    it('protects all current-organization application entry points from non-managers and scope overrides', async () => {
        grants = []
        expect((await fetch(`${origin}/organization/setup/apps/context`)).status).toBe(403)
        expect((await fetch(`${origin}/organization/setup/apps/catalog`)).status).toBe(403)
        expect(
            (
                await fetch(`${origin}/organization/setup/apps/ensure-plugin`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(identity)
                })
            ).status
        ).toBe(403)
        grants = [AIPermissionsEnum.APPLICATION_INSTALL]
        expect(
            (
                await fetch(`${origin}/organization/setup/apps/initialize`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ ...identity, operationId: 'operation', organizationId: 'foreign' })
                })
            ).status
        ).toBe(400)
        expect(applications.initialize).not.toHaveBeenCalled()
    })
    it.each([RolesEnum.TRIAL, RolesEnum.ADMIN, RolesEnum.AI_BUILDER])(
        'uses effective grants for %s without requiring ALL_ORG_EDIT',
        async (role) => {
            roleName = role
            const context = await read()
            expect(context.canManageApplications).toBe(true)
            expect(context.applications.status).toBe('not_started')
            expect(context.organization.id).toBe('organization-a')
        }
    )
    it('does not grant management based on a role name or stale request permissions', async () => {
        roleName = RolesEnum.ADMIN
        grants = []
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const context = await read()
        expect(context.applications).toBeNull()
        expect(context.canCreateBosi).toBe(false)
        expect((await request('/complete', 'POST', { revision: 0 })).status).toBe(403)
        expect((await request('/defer', 'POST', { task: 'applications' })).status).toBe(403)
        expect(organizationProgress.rows).toHaveLength(0)
    })
    it('allows members to save menu learning without enabling management or Bosi', async () => {
        grants = []
        const context = await read()
        const menu = { status: 'completed', currentStep: 'account', deferred: false }
        expect(
            (await request('/personal', 'PUT', { task: 'menu', revision: context.personal.revision, progress: menu }))
                .status
        ).toBe(200)
        expect((await read()).personal.menu).toEqual(menu)
        expect(
            (await request('/personal', 'PUT', { task: 'bosi', revision: 1, progress: context.personal.bosi })).status
        ).toBe(403)
    })
    it('rejects missing membership and missing identity before touching progress', async () => {
        allowed = false
        expect((await request()).status).toBe(403)
        allowed = true
        userId = ''
        expect((await request()).status).toBe(403)
        expect(personalProgress.rows).toHaveLength(0)
    })
    it('inherits completed system setup only for the persisted default organization', async () => {
        settings = { onboardingStep: 'complete' }
        expect((await read()).applications.status).toBe('not_started')
        organizationId = 'default'
        expect((await read()).applications.status).toBe('completed')
    })
    it('shares organization completion while keeping each user and organization personal progress separate', async () => {
        let context = await read()
        await request('/progress', 'PUT', {
            revision: 0,
            selectedApplications: [identity],
            currentApplication: identity
        })
        expect((await request('/complete', 'POST', { revision: 1 })).status).toBe(201)
        await request('/personal', 'PUT', {
            task: 'menu',
            revision: 0,
            progress: { status: 'completed', currentStep: 'account', deferred: false }
        })
        context = await read()
        expect(context.applications.status).toBe('completed')
        expect(context.bosiState).toBe('not_started')
        userId = 'user-b'
        context = await read()
        expect(context.applications.status).toBe('completed')
        expect(context.personal.menu.status).toBe('not_started')
        organizationId = 'organization-b'
        context = await read()
        expect(context.applications.status).toBe('not_started')
        expect(context.personal.menu.status).toBe('not_started')
    })
    it('persists a Bosi draft and menu position without completing either the organization or the Assistant', async () => {
        const context = await read()
        const progress = {
            ...context.personal.bosi,
            step: 'capabilities',
            capabilities: ['search'],
            modelId: 'model-1'
        }
        await request('/personal', 'PUT', { task: 'bosi', revision: 0, progress })
        await request('/personal', 'PUT', {
            task: 'menu',
            revision: 1,
            progress: { status: 'in_progress', currentStep: 'workspace', deferred: false }
        })
        const reloaded = await read()
        expect(reloaded.personal.bosi).toEqual(progress)
        expect(reloaded.personal.menu.currentStep).toBe('workspace')
        expect(reloaded.applications.status).toBe('not_started')
        expect(reloaded.bosiState).toBe('not_started')
    })
    it('defers only the acting user and does not change the other two tasks', async () => {
        const before = await read()
        await request('/defer', 'POST', { task: 'applications' })
        const after = await read()
        expect(after.applications).toEqual(before.applications)
        expect(after.personal.bosi).toEqual(before.personal.bosi)
        expect(after.personal.menu).toEqual(before.personal.menu)
        expect(after.personal.applicationsDeferred).toBe(true)
        userId = 'user-b'
        expect((await read()).personal.applicationsDeferred).toBe(false)
    })
    it('validates both progress fields against visible identities without checking application health', async () => {
        const foreign = { ...identity, pluginName: 'other' }
        const input = { revision: 0, selectedApplications: [identity], currentApplication: identity }
        for (const invalid of [{ currentApplication: foreign }, { selectedApplications: [foreign] }]) {
            expect((await request('/progress', 'PUT', { ...input, ...invalid })).status).toBe(400)
        }
        expect((await request('/progress', 'PUT', input)).status).toBe(200)
        expect(catalog.catalog).not.toHaveBeenCalled()
        expect(catalog.assertPluginsReady).not.toHaveBeenCalled()
        expect(applications.getDetail).not.toHaveBeenCalled()
        expect((await read()).applications.revision).toBe(1)
        grants = []
        expect((await request('/progress', 'PUT', { ...input, revision: 1 })).status).toBe(403)
        expect(catalog.identities).toHaveBeenCalledTimes(3)
    })

    it('rejects stale revisions and leaves newer progress intact', async () => {
        await read()
        const input = { revision: 0, selectedApplications: [identity], currentApplication: identity }
        expect((await request('/progress', 'PUT', input)).status).toBe(200)
        expect((await request('/progress', 'PUT', { ...input, selectedApplications: [] })).status).toBe(409)
        expect((await read()).applications.selectedApplications).toEqual([identity])
    })
    it('does not complete while selected applications or their plugins are not ready', async () => {
        await read()
        await request('/progress', 'PUT', {
            revision: 0,
            selectedApplications: [identity],
            currentApplication: identity
        })
        applications.getDetail.mockResolvedValue({ status: { status: 'configuring' } })
        expect((await request('/complete', 'POST', { revision: 1 })).status).toBe(409)
        expect((await read()).applications.status).toBe('in_progress')
    })
    it('requires an explicit choice unless the catalog is empty', async () => {
        await read()
        expect((await request('/complete', 'POST', { revision: 0 })).status).toBe(400)
        catalog.identities.mockResolvedValue([])
        expect((await request('/complete', 'POST', { revision: 0 })).status).toBe(201)
    })
    it('validates HTTP shapes, scope overrides, duplicates and client-forged completion', async () => {
        await read()
        const input = { revision: 0, selectedApplications: [identity], currentApplication: identity }
        for (const body of [
            { ...input, organizationId: 'other' },
            { ...input, status: 'completed' },
            { ...input, selectedApplications: [identity, identity] },
            { ...input, revision: -1 }
        ])
            expect((await request('/progress', 'PUT', body)).status).toBe(400)
        expect((await read()).applications.revision).toBe(0)
    })
})
