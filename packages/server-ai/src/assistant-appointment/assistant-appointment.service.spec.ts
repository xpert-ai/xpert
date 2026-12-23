import { ApplicationRoleSharingService } from '../plugin-resource/role-sharing/role-sharing.service'
import { AssistantSharingModule } from '../xpert/sharing/sharing.module'
import { AssistantSharingService } from '../xpert/sharing/sharing.service'
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { ForbiddenException, Global, Module, NotFoundException } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import {
    WorkflowNodeTypeEnum,
    XpertTypeEnum,
    PLUGIN_APPLICATION_INSTALLATION_STATUS as Status
} from '@xpert-ai/contracts'
import { AgentMiddlewareRegistry, RequestContext, SYSTEM_GLOBAL_SCOPE } from '@xpert-ai/plugin-sdk'
import { LOADED_PLUGINS, type LoadedPluginRecord } from '@xpert-ai/server-core'
import { ListAssistantAppointmentsQuery, ListManagedAppRolesQuery } from './queries/index'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { PluginApplicationInstallation } from '../plugin-resource/plugin-application-installation.entity'
import { AssistantAppointmentModule } from './assistant-appointment.module'
import { XpertAgentModule } from '../xpert-agent/xpert-agent.module'
import { XpertTemplateModule } from '../xpert-template/xpert-template.module'
import { applicationInitializeSchema } from '../plugin-resource/application-toolsets/application-initialize.schema'
import { AssistantAppointmentService } from './assistant-appointment.service'
import { AssistantAppointment } from './assistant-appointment.entity'
import { checkAssignmentInput, planAssignments } from './assistant-appointment-policy'
import { loadedApplications } from '../plugin-resource/application/loaded-applications'

const pluginName = '@example/finance'
const appName = 'finance'
const key = 'assistant:primary'
const role = {
    key: 'review',
    title: { en_US: 'Review', zh_Hans: '复核' },
    requiredFeatures: ['review'],
    access: {
        tools: [{ provider: 'review', toolName: 'review_check', operations: ['read'], projection: 'summary' }],
        views: []
    }
}
const scope = { tenantId: randomUUID(), organizationId: randomUUID(), pluginName, appName }
const user = randomUUID()
const selection = { roleKey: role.key, appointmentId: null }
const settings = { [key]: selection }
function fixture(personal = false) {
    const app = {
        type: 'app',
        name: appName,
        appRoles: [role],
        ...(personal
            ? {
                  projectPipelines: {
                      entrypoints: [{ assistant: { primary: true }, projectTypeKey: 'demo', sopKeys: ['review'] }],
                      scenarios: []
                  }
              }
            : {}),
        appConfig: {
            scope: personal ? ['organization', 'personal'] : 'organization',
            workspace: { name: 'Ledger' },
            assistantTemplateKey: 'primary'
        }
    }
    const plugin = {
        scopeKey: SYSTEM_GLOBAL_SCOPE,
        packageName: pluginName,
        instance: { meta: { name: pluginName, targetAppMeta: { xpert: { marketplace: { contents: [app] } } } } }
    } as unknown as LoadedPluginRecord
    const resolved = loadedApplications([plugin], personal ? 'personal' : 'organization', false)[0]
    const row = Object.assign(new PluginApplicationInstallation(), {
        ...scope,
        id: randomUUID(),
        operationId: randomUUID(),
        scopeKey: personal ? `personal:${scope.organizationId}:${user}` : scope.organizationId,
        status: Status.READY,
        declaredScope: personal ? 'personal' : 'organization',
        ownerUserId: personal ? user : null,
        xpertId: randomUUID(),
        workspaceId: randomUUID()
    })
    const agent = { key: 'main' }
    const tools = { review_check: true }
    const graph = {
        nodes: [
            { key: 'main', type: 'agent', entity: agent },
            {
                key: 'mw',
                type: 'workflow',
                entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'review', tools }
            }
        ],
        connections: [{ from: 'main', to: 'mw', type: 'workflow', key: 'main/mw' }]
    }
    const team = {
        type: XpertTypeEnum.Agent,
        agent,
        options: {
            suggestedAppRoles: [{ pluginName, appName, roleKey: role.key }],
            templateSource: { pluginName, templateKey: 'primary' }
        }
    }
    const published = { ...team, graph, id: row.xpertId, workspaceId: row.workspaceId }
    const origin = { kind: 'plugin', pluginName, scopeKey: SYSTEM_GLOBAL_SCOPE }
    const registry = {
        get: jest.fn(() => ({ meta: { features: ['review'] }, getToolNames: () => ['review_check'] })),
        getSource: jest.fn(() => origin)
    }
    const templates = {
        getTemplateDetail: jest.fn(async () => ({ pluginName, export_data: JSON.stringify({ team, ...graph }) }))
    }
    const terms: AssistantAppointment[] = []
    const workspaces = { findOne: jest.fn().mockResolvedValue({ id: row.workspaceId }) }
    const manager = {
        getRepository: () => workspaces,
        findOne: jest.fn().mockResolvedValue(row),
        find: jest.fn().mockResolvedValue([published]),
        findBy: jest.fn(async () => terms.filter((term) => !term.endsAt)),
        insert: jest.fn(async (_, values) =>
            terms.push(...values.map((term) => Object.assign(new AssistantAppointment(), term, { id: randomUUID() })))
        ),
        update: jest.fn(async (entity, __, values) => {
            Object.assign(entity === PluginApplicationInstallation ? row : terms[0], values)
            return { affected: 1 }
        }),
        save: jest.fn(),
        transaction: jest.fn()
    }
    manager.transaction.mockImplementation((fn) => fn(manager))
    const repo = { manager, findBy: jest.fn(async () => [row]) }
    const service = new AssistantAppointmentService(repo as never, [plugin], registry as never, templates as never)
    return { resolved, plugin, registry, templates, row, graph, origin, tools, terms, manager, repo, service }
}

describe('Assistant appointments in organization app configuration', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(user)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
    })
    afterEach(() => jest.restoreAllMocks())

    it('uses exactly the declared composition and rejects client-provided scope, credentials or appointments for personal apps', () => {
        const { resolved } = fixture()
        const base = { pluginName, appName, operationId: randomUUID(), roleAssignments: settings }
        expect(applicationInitializeSchema.parse(base).roleAssignments).toEqual(settings)
        expect(
            applicationInitializeSchema.safeParse({
                ...base,
                roleAssignments: { [key]: { ...selection, xpertId: randomUUID() } }
            }).success
        ).toBe(false)
        expect(
            applicationInitializeSchema.safeParse({ ...base, roleAssignments: { [key]: { roleKey: 'review' } } })
                .success
        ).toBe(false)
        expect(() => checkAssignmentInput(resolved, undefined, true)).toThrow()
        expect(() => checkAssignmentInput(resolved, { ...settings, extra: selection }, true)).toThrow()
        expect(() => checkAssignmentInput(resolved, { [key]: { ...selection, roleKey: 'system' } }, true)).toThrow()
        expect(() =>
            checkAssignmentInput(
                { ...resolved, application: { ...resolved.application, scope: 'personal' } },
                settings,
                true
            )
        ).toThrow()
        expect(() => checkAssignmentInput(resolved, undefined, false)).not.toThrow()
    })
    it('binds explicit personal appointments to the installation owner and locks the same installation', async () => {
        const { service, resolved, row, manager, repo, terms } = fixture(true)
        expect(() => checkAssignmentInput(resolved, undefined, true)).not.toThrow()
        expect((await service.form(resolved, row)).roleAssignments[key].roleKey).toBeNull()
        expect(terms).toHaveLength(0)
        await service.save(resolved, row, settings)
        expect(manager.findOne).toHaveBeenCalledWith(
            PluginApplicationInstallation,
            expect.objectContaining({
                where: expect.objectContaining({
                    id: row.id,
                    declaredScope: 'personal',
                    ownerUserId: user,
                    scopeKey: row.scopeKey
                }),
                lock: { mode: 'pessimistic_write' }
            })
        )
        expect(await service.list(scope)).toEqual([
            expect.objectContaining({ installationId: row.id, appointmentId: terms[0].id })
        ])
        expect(repo.findBy).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({ declaredScope: 'organization', scopeKey: scope.organizationId }),
                expect.objectContaining({ declaredScope: 'personal', ownerUserId: user, scopeKey: row.scopeKey })
            ])
        )
    })
    it('does not let another user, a mismatched scope, or a mismatched owner key assign personal roles', async () => {
        const { service, resolved, row, manager } = fixture(true)
        await expect(service.save(resolved, { ...row, ownerUserId: randomUUID() }, settings)).rejects.toThrow()
        await expect(service.save(resolved, { ...row, declaredScope: 'organization' }, settings)).rejects.toThrow()
        await expect(service.save(resolved, { ...row, scopeKey: scope.organizationId }, settings)).rejects.toThrow()
        expect(manager.transaction).not.toHaveBeenCalled()
    })
    it('offers only the matching template suggestion before confirmation and never silently refills a cleared choice', async () => {
        const { service, resolved, row, manager, tools } = fixture()
        const initial = await service.form(resolved, null)
        expect(initial.roleAssignments).toEqual(settings)
        expect(initial.roleChoices[key]).toEqual([{ key: role.key, title: role.title }])
        expect(manager.insert).not.toHaveBeenCalled()
        expect((await service.form(resolved, row)).roleAssignments[key]).toEqual({ roleKey: null, appointmentId: null })
        tools.review_check = false
        expect((await service.form(resolved, row)).roleChoices[key]).toEqual([])
    })
    it('updates only changed terms, checks the loaded revision and invalidates a reappointment with the old id', async () => {
        const { service, resolved, row, manager, terms, tools } = fixture()
        await service.save(resolved, row, settings)
        const previous = terms[0].id
        const original = { [key]: { roleKey: role.key, appointmentId: previous } }
        await service.save(resolved, row, original)
        expect(manager.insert).toHaveBeenCalledTimes(1)
        expect(manager.save).not.toHaveBeenCalled()
        await expect(service.save(resolved, row, settings)).rejects.toThrow()
        expect(manager.update).not.toHaveBeenCalled()
        tools.review_check = false
        await service.save(resolved, row, { [key]: { roleKey: null, appointmentId: previous } })
        expect(terms[0].endsAt).toBeInstanceOf(Date)
        expect(await service.list(scope)).toHaveLength(0)
        tools.review_check = true
        await service.save(resolved, row, settings)
        expect(terms[1].id).not.toBe(previous)
        await expect(service.save(resolved, row, original)).rejects.toThrow()
        expect((await service.list(scope))[0].appointmentId).toBe(terms[1].id)
    })
    it('preserves all current terms if another suite member was reassigned or the requested replacement is unavailable', () => {
        const { resolved, row } = fixture()
        const current = Object.assign(new AssistantAppointment(), {
            id: randomUUID(),
            xpertId: row.xpertId,
            roleKey: role.key
        })
        const other = randomUUID()
        row.resourceRefs = { 'role:peer': other }
        resolved.application.config.assistantSuite = { roles: [{ key: 'peer', templateKey: 'other' }] } as never
        const input = {
            [key]: { roleKey: null, appointmentId: current.id },
            'assistant:role:peer': { roleKey: role.key, appointmentId: null }
        }
        expect(() => planAssignments(resolved, row, input, [current], new Map())).toThrow()
        const changed = Object.assign(new AssistantAppointment(), {
            id: randomUUID(),
            xpertId: other,
            roleKey: role.key
        })
        expect(() => planAssignments(resolved, row, input, [current, changed], new Map([[other, [role]]]))).toThrow()
        expect(current.endsAt).toBeFalsy()
        expect(planAssignments(resolved, row, input, [current], new Map([[other, [role]]]))).toEqual({
            end: [current],
            start: [{ xpertId: other, roleKey: role.key }]
        })
    })
    it('checks publish state, exact registered source, tools and feature before writing and again on runtime lookup', async () => {
        const { service, resolved, row, origin, manager, registry, tools } = fixture()
        manager.find.mockResolvedValueOnce([])
        await expect(service.save(resolved, row, settings)).rejects.toThrow()
        expect(manager.insert).not.toHaveBeenCalled()
        await service.save(resolved, row, settings)
        expect(await service.list({ ...scope, xpertId: row.xpertId })).toHaveLength(1)
        const [assistant] = await manager.find()
        manager.find.mockResolvedValueOnce([{ ...assistant, active: false }])
        expect(await service.list(scope)).toHaveLength(0)
        origin.pluginName = '@foreign/finance'
        expect(await service.list(scope)).toHaveLength(0)
        origin.pluginName = pluginName
        tools.review_check = false
        expect(await service.list(scope)).toHaveLength(0)
        tools.review_check = true
        registry.get.mockReturnValueOnce({ meta: { features: [] }, getToolNames: () => ['review_check'] })
        expect(await service.list(scope)).toHaveLength(0)
        await expect(service.list({ ...scope, organizationId: randomUUID() })).rejects.toThrow()
        expect(await service.list({ ...scope, xpertId: randomUUID() })).toHaveLength(0)
    })
    it('holds the installation row lock across first readiness and publication of terms', async () => {
        const { service, resolved, row, manager } = fixture()
        manager.findOne.mockResolvedValueOnce({ ...row, status: Status.INITIALIZING, operationId: randomUUID() })
        await expect(service.save(resolved, row, settings, true)).rejects.toThrow()
        expect(manager.insert).not.toHaveBeenCalled()
        manager.findOne.mockResolvedValueOnce({ ...row, status: Status.INITIALIZING })
        await service.save(resolved, row, settings, true)
        expect(manager.findOne).toHaveBeenLastCalledWith(
            PluginApplicationInstallation,
            expect.objectContaining({ lock: { mode: 'pessimistic_write' } })
        )
        expect(manager.save).toHaveBeenCalledWith(PluginApplicationInstallation, row)
        expect(manager.insert).toHaveBeenCalledTimes(1)
    })
    it('uses the appointment transaction for parser changes and aborts readiness on conflict', async () => {
        const { service, resolved, row, manager } = fixture()
        manager.findOne.mockResolvedValueOnce({ ...row, status: Status.INITIALIZING })
        const conflict = new Error('parser changed')
        const beforeReady = jest.fn().mockRejectedValue(conflict)
        await expect(service.save(resolved, row, settings, true, undefined, beforeReady)).rejects.toBe(conflict)
        expect(manager.transaction).toHaveBeenCalledTimes(1)
        expect(beforeReady).toHaveBeenCalledWith(manager)
        expect(manager.save).not.toHaveBeenCalled()
    })
    it('starts with an empty sharing form without loading assistants from a hard-deleted workspace', async () => {
        const { row, resolved, repo, manager } = fixture()
        manager.getRepository().findOne.mockResolvedValueOnce(null)
        const findOne = jest.fn().mockResolvedValue(row)
        const capabilities = { canManage: true, canUseGroups: true }
        const sharing = { setupDirectoryCapabilities: async () => capabilities, load: jest.fn() }
        const access = new ApplicationRoleSharingService(Object.assign(repo, { findOne }) as never, sharing as never)
        await expect(access.form(resolved)).resolves.toEqual({ ...capabilities, rows: {} })
        expect(findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                select: expect.objectContaining({ tenantId: true, organizationId: true, workspaceId: true })
            })
        )
        expect(sharing.load).not.toHaveBeenCalled()
    })

    it('keeps private or unavailable Assistant access out of the form and reports other lookup errors', async () => {
        const { row, resolved, repo } = fixture()
        Object.assign(repo, { findOne: jest.fn(async () => row) })
        const sharing = {
            setupDirectoryCapabilities: async () => ({ canManage: true, canUseGroups: true }),
            load: jest.fn(),
            setupRecipients: jest.fn()
        }
        const access = new ApplicationRoleSharingService(repo as never, sharing as never)
        for (const error of [new ForbiddenException(), new NotFoundException()]) {
            sharing.load.mockRejectedValueOnce(error)
            await expect(access.form(resolved)).resolves.toEqual({ canManage: false, canUseGroups: false, rows: {} })
        }
        expect(sharing.setupRecipients).not.toHaveBeenCalled()
        sharing.load.mockRejectedValueOnce(new Error('offline'))
        await expect(access.form(resolved)).rejects.toThrow('offline')
    })

    it('installs the active appointment and its access together, preserves it on retry and clears only its own grants on removal', async () => {
        const { service, row, resolved, terms, manager, repo } = fixture()
        const person = randomUUID(),
            group = randomUUID()
        const selected = { userIds: [person], groupIds: [group] }
        const receipt = { ...selected, addedUserIds: [person], addedGroupIds: [] }
        const sharing = {
            setupCapabilities: () => ({ canManage: true, canUseGroups: true }),
            setupDirectoryCapabilities: async () => ({ canManage: true, canUseGroups: true }),
            load: jest.fn(async () => ({ capabilities: { canManageAccess: true } })),
            setupRecipients: jest.fn(async () => ({ users: [{ id: person }], groups: [{ id: group }] })),
            orderedSetupTargets: jest.fn(async (_, ids) => ids),
            syncSetupSharing: jest.fn(async () => receipt)
        }
        Object.assign(repo, { findOne: jest.fn(async () => row) })
        const access = new ApplicationRoleSharingService(repo as never, sharing as never)
        Object.assign(service, { roleSharing: access })
        const changes = { [key]: { ...selected, revision: null } }
        manager.findOne.mockResolvedValueOnce({ ...row, status: Status.INITIALIZING })
        await service.save(resolved, row, settings, true, changes)
        expect(sharing.syncSetupSharing).toHaveBeenCalledWith(
            manager,
            row.xpertId,
            expect.objectContaining({ addedUserIds: [] }),
            selected
        )
        expect(terms).toHaveLength(1)
        const form = await access.form(resolved)
        expect(form.rows[key]).toMatchObject({
            users: [{ id: person }],
            groups: [{ id: group }],
            revision: expect.any(String)
        })
        expect(JSON.stringify(form)).not.toContain('addedUserIds')
        const current = { [key]: { roleKey: role.key, appointmentId: terms[0].id } }
        await service.save(resolved, row, current)
        expect(sharing.syncSetupSharing).toHaveBeenCalledTimes(1)
        await expect(service.save(resolved, row, current, false, changes)).rejects.toThrow()
        expect(sharing.syncSetupSharing).toHaveBeenCalledTimes(1)
        await service.save(resolved, row, { [key]: { roleKey: null, appointmentId: terms[0].id } })
        expect(sharing.syncSetupSharing).toHaveBeenLastCalledWith(
            manager,
            row.xpertId,
            expect.objectContaining(receipt),
            { userIds: [], groupIds: [] }
        )
        expect(terms[0].endsAt).toBeTruthy()
        expect(row.roleSharing).toEqual({})
    })

    it('never issues a term or a ready installation when the share target is unauthorized', async () => {
        const { service, row, resolved, manager } = fixture()
        manager.findOne.mockResolvedValueOnce({ ...row, status: Status.INITIALIZING })
        const apply = jest.fn().mockRejectedValue(new Error('not authorized'))
        Object.assign(service, { roleSharing: { apply } })
        await expect(
            service.save(resolved, row, settings, true, {
                [key]: { revision: null, userIds: [randomUUID()], groupIds: [] }
            })
        ).rejects.toThrow('not authorized')
        expect(manager.insert).not.toHaveBeenCalled()
        expect(manager.save).not.toHaveBeenCalled()
    })
    it('does not apply organization sharing in a personal installation', async () => {
        const { service, row, resolved, manager } = fixture(true)
        await expect(
            service.save(resolved, row, settings, false, {
                [key]: { revision: null, userIds: [randomUUID()], groupIds: [] }
            })
        ).rejects.toThrow()
        expect(manager.transaction).not.toHaveBeenCalled()
    })
    it('resolves the same trusted declarations and active appointments through both server CQRS handlers', async () => {
        const { repo, plugin, registry, templates, resolved, row } = fixture()
        @Global()
        @Module({ providers: [{ provide: LOADED_PLUGINS, useValue: [plugin] }], exports: [LOADED_PLUGINS] })
        class LoadedPluginsModule {}

        @Module({
            providers: [{ provide: AgentMiddlewareRegistry, useValue: registry }],
            exports: [AgentMiddlewareRegistry]
        })
        class AgentStubModule {}

        @Module({
            providers: [{ provide: XpertTemplateService, useValue: templates }],
            exports: [XpertTemplateService]
        })
        class TemplateStubModule {}

        @Module({ providers: [{ provide: AssistantSharingService, useValue: {} }], exports: [AssistantSharingService] })
        class SharingStubModule {}
        const module = await Test.createTestingModule({ imports: [LoadedPluginsModule, AssistantAppointmentModule] })
            .overrideModule(AssistantSharingModule)
            .useModule(SharingStubModule)
            .overrideModule(XpertAgentModule)
            .useModule(AgentStubModule)
            .overrideModule(XpertTemplateModule)
            .useModule(TemplateStubModule)
            .overrideProvider(getRepositoryToken(PluginApplicationInstallation))
            .useValue(repo)
            .overrideProvider(getRepositoryToken(AssistantAppointment))
            .useValue({})
            .compile()
        await module.init()
        try {
            const queries = module.get(QueryBus)
            expect(await queries.execute(new ListManagedAppRolesQuery(scope))).toEqual([role])
            expect(await queries.execute(new ListAssistantAppointmentsQuery(scope))).toHaveLength(0)
            await module.get(AssistantAppointmentService).save(resolved, row, settings)
            expect(await queries.execute(new ListAssistantAppointmentsQuery(scope))).toEqual([
                expect.objectContaining({ xpertId: row.xpertId, roleKey: role.key, access: role.access })
            ])
        } finally {
            await module.close()
        }
    })
})
