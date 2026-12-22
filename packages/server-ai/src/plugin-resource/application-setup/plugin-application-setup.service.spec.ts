import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DeepPartial, EntityManager } from 'typeorm'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { Connector } from '../../connector/connector.entity'
import { ConnectorOAuthSession } from '../../connector/connector-oauth-session.entity'
import { ConnectorPersonalGrant } from '../../connector/connector-personal-grant.entity'
import { ConnectorRuntimeAudit } from '../../connector/connector-runtime-audit.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { PluginApplicationToolsetsService } from '../application-toolsets/plugin-application-toolsets.service'
import { PluginApplicationSetupService, ResolvedApplication } from './plugin-application-setup.service'

const resolved: ResolvedApplication = {
    pluginVersion: '1',
    templateId: '@acme/app:assistant',
    templateVersion: '1',
    application: {
        id: '@acme/app:example',
        pluginName: '@acme/app',
        appName: 'example',
        displayName: 'Example',
        scope: 'organization',
        assistantTemplateKey: 'assistant',
        config: {
            scope: 'organization',
            assistantTemplateKey: 'assistant',
            workspace: { mode: 'dedicated', sharing: 'private', name: 'Example Workspace' }
        }
    }
}

describe('application configuration lifecycle', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner')
    })
    afterEach(() => jest.restoreAllMocks())

    async function setup() {
        let generation = 0
        let row: PluginApplicationInstallation | null = null
        let workspace: XpertWorkspace | null = null
        let pending: DeepPartial<PluginApplicationInstallation> = {}
        const insert = {
            insert: jest.fn().mockReturnThis(),
            values: jest.fn(function (value: DeepPartial<PluginApplicationInstallation>) {
                pending = value
                return this
            }),
            orIgnore: jest.fn().mockReturnThis(),
            returning: jest.fn().mockReturnThis(),
            execute: jest.fn(async () => {
                if (row) return { raw: [] }
                row = Object.assign(new PluginApplicationInstallation(), {
                    id: ++generation === 1 ? 'installation' : 'replacement',
                    tenantId: 'tenant',
                    organizationId: 'org',
                    scopeKey: 'org',
                    pluginName: '@acme/app',
                    appName: 'example',
                    status: 'configuring',
                    declaredScope: 'organization',
                    ...pending
                })
                return { raw: [{ id: row.id }] }
            })
        }
        const installations = {
            createQueryBuilder: () => insert,
            findOne: jest.fn(async (_query: { where: object; lock: { mode: string } }) => row),
            save: jest.fn(async (value: PluginApplicationInstallation) => {
                row = value
                return value
            }),
            findOneOrFail: jest.fn(async () => row),
            update: jest.fn(async (_where, changes) => {
                if (changes.archivedAt) row = null
                return { affected: 1 }
            }),
            delete: jest.fn(async () => {
                row = null
                return { affected: 1 }
            })
        }
        const workspaces = {
            findOneBy: jest.fn(async () => workspace),
            findOne: jest.fn(async () => workspace),
            create: (value: DeepPartial<XpertWorkspace>) => Object.assign(new XpertWorkspace(), value),
            save: jest.fn(async (value: XpertWorkspace) => {
                workspace = Object.assign(value, { id: 'workspace' })
                return workspace
            }),
            delete: jest.fn(async () => {
                workspace = null
            })
        }
        const toolsetRepository = { delete: jest.fn() }
        const connectorRepository = {
            find: jest.fn(async () => [{ id: 'connector-draft-1' }]),
            delete: jest.fn()
        }
        const oauthSessionRepository = { delete: jest.fn() }
        const personalGrantRepository = { delete: jest.fn() }
        const runtimeAuditRepository = { delete: jest.fn() }
        const otherResource = {
            createQueryBuilder: jest.fn().mockReturnThis(),
            withDeleted: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            getExists: jest.fn().mockResolvedValue(false)
        }
        // Use the actual EntityManager dispatch so the unit fixture does not cast repositories.
        const manager = new EntityManager(undefined)
        jest.spyOn(manager, 'update').mockResolvedValue({ affected: 0, raw: [], generatedMaps: [] })
        const exists = jest.spyOn(manager, 'exists').mockResolvedValue(false)
        const lock = jest.spyOn(manager, 'query').mockResolvedValue([{ locked: true }])
        const sharing = { revokeSetupSharing: jest.fn() }
        jest.spyOn(manager, 'getRepository').mockImplementation((target) => {
            // Nest provider injection is the mock boundary; callers use their concrete repository contracts.
            return repositories.get(target)
        })
        const repositories = new Map<
            Parameters<EntityManager['getRepository']>[0],
            ReturnType<EntityManager['getRepository']>
        >()
        const module = await Test.createTestingModule({
            providers: [
                PluginApplicationSetupService,
                { provide: AssistantSharingService, useValue: sharing },
                { provide: getRepositoryToken(PluginApplicationInstallation), useValue: installations },
                { provide: getRepositoryToken(XpertWorkspace), useValue: workspaces },
                { provide: getRepositoryToken(XpertToolset), useValue: toolsetRepository },
                { provide: getRepositoryToken(Connector), useValue: connectorRepository },
                { provide: getRepositoryToken(ConnectorOAuthSession), useValue: oauthSessionRepository },
                { provide: getRepositoryToken(ConnectorPersonalGrant), useValue: personalGrantRepository },
                { provide: getRepositoryToken(ConnectorRuntimeAudit), useValue: runtimeAuditRepository },
                { provide: 'other-resource', useValue: otherResource },
                {
                    provide: XpertWorkspaceAccessService,
                    useValue: { assertCanAuthor: jest.fn(), assertCanManage: jest.fn() }
                },
                { provide: PluginApplicationToolsetsService, useValue: { bind: jest.fn() } }
            ]
        }).compile()
        repositories.set(PluginApplicationInstallation, module.get(getRepositoryToken(PluginApplicationInstallation)))
        repositories.set(XpertWorkspace, module.get(getRepositoryToken(XpertWorkspace)))
        repositories.set(XpertToolset, module.get(getRepositoryToken(XpertToolset)))
        repositories.set(Connector, module.get(getRepositoryToken(Connector)))
        repositories.set(ConnectorOAuthSession, module.get(getRepositoryToken(ConnectorOAuthSession)))
        repositories.set(ConnectorPersonalGrant, module.get(getRepositoryToken(ConnectorPersonalGrant)))
        repositories.set(ConnectorRuntimeAudit, module.get(getRepositoryToken(ConnectorRuntimeAudit)))
        repositories.set('other-resource', module.get('other-resource'))
        Object.defineProperty(manager, 'connection', {
            value: {
                entityMetadatas: [
                    { target: Connector, columns: [{ propertyName: 'workspaceId' }] },
                    { target: ConnectorOAuthSession, columns: [{ propertyName: 'workspaceId' }] },
                    { target: ConnectorRuntimeAudit, columns: [{ propertyName: 'workspaceId' }] },
                    { target: 'other-resource', columns: [{ propertyName: 'workspaceId' }] }
                ]
            }
        })
        Object.assign(installations, {
            manager: { transaction: jest.fn(async (run: (tx: EntityManager) => Promise<unknown>) => run(manager)) }
        })
        return {
            service: module.get(PluginApplicationSetupService),
            sharing,
            exists,
            lock,
            installations,
            workspaces,
            toolsetRepository,
            connectorRepository,
            oauthSessionRepository,
            personalGrantRepository,
            runtimeAuditRepository,
            insert,
            otherResource,
            manager,
            access: module.get(XpertWorkspaceAccessService),
            toolsets: module.get(PluginApplicationToolsetsService)
        }
    }

    it('uses the authenticated owner for prepare, bind and discard, including the row lock', async () => {
        const h = await setup()
        const personal: ResolvedApplication = {
            ...resolved,
            application: { ...resolved.application, scope: 'personal' }
        }
        const result = await h.service.prepare(personal)
        expect(result).toMatchObject({
            ownerUserId: 'owner',
            scopeKey: 'personal:org:owner',
            declaredScope: 'personal'
        })
        await h.service.bind(personal.application, { key: 'tools', toolsetId: 'toolset' })
        await h.service.discard(personal.application)
        for (const [query] of h.installations.findOne.mock.calls)
            expect(query).toMatchObject({
                where: {
                    tenantId: 'tenant',
                    organizationId: 'org',
                    ownerUserId: 'owner',
                    scopeKey: 'personal:org:owner',
                    declaredScope: 'personal'
                },
                lock: { mode: 'pessimistic_write' }
            })
        expect(h.installations.delete).toHaveBeenCalledWith(
            expect.objectContaining({ ownerUserId: 'owner', scopeKey: 'personal:org:owner' })
        )
    })

    it('prepares only one private Workspace and restores it on a later visit', async () => {
        const { service, workspaces, installations, insert } = await setup()
        const first = await service.prepare(resolved)
        const second = await service.prepare(resolved)
        expect(first.workspaceId).toBe('workspace')
        expect(second).toMatchObject({
            workspaceId: first.workspaceId,
            status: 'configuring',
            resourceRefs: { workspace: 'workspace' }
        })
        expect(workspaces.save).toHaveBeenCalledTimes(1)
        expect(workspaces.save.mock.calls[0][0]).toMatchObject({
            ownerId: 'owner',
            tenantId: 'tenant',
            organizationId: 'org',
            settings: { access: { visibility: 'private' } }
        })
        expect(insert.orIgnore).toHaveBeenCalled()
        expect(installations.findOne).toHaveBeenCalledWith({
            where: {
                tenantId: 'tenant',
                organizationId: 'org',
                scopeKey: 'org',
                pluginName: '@acme/app',
                appName: 'example'
            },
            lock: { mode: 'pessimistic_write' }
        })
        expect(first.xpertId).toBeUndefined()
        expect(first.knowledgebaseIds).toBeUndefined()
    })

    it('retains configuration after a failed activation and binds inside the installation lock', async () => {
        const { service, toolsets, manager, workspaces } = await setup()
        const row = await service.prepare(resolved)
        row.status = 'failed'
        row.resourceRefs['toolset:images'] = 'saved-toolset'
        const result = await service.prepare(resolved)
        expect(result.resourceRefs['toolset:images']).toBe('saved-toolset')
        const selection = { key: 'images', toolsetId: 'saved-toolset' }
        await service.bind(resolved.application, selection)
        expect(toolsets.bind).toHaveBeenCalledWith(resolved.application, selection, row, manager)
        expect(workspaces.save).toHaveBeenCalledTimes(1)
    })

    it.each(['initializing', 'ready', 'degraded'] as const)('refuses discard or binding while %s', async (status) => {
        const { service, workspaces, toolsetRepository } = await setup()
        const row = await service.prepare(resolved)
        row.status = status
        await expect(service.discard(resolved.application)).rejects.toThrow()
        await expect(service.bind(resolved.application, { key: 'images', toolsetId: 'toolset' })).rejects.toThrow()
        expect(workspaces.delete).not.toHaveBeenCalled()
        expect(toolsetRepository.delete).not.toHaveBeenCalled()
    })

    it('archives a referenced installation on discard and allocates a new ID', async () => {
        const h = await setup()
        h.exists.mockResolvedValue(true)
        const id = (await h.service.prepare(resolved)).id
        await h.service.discard(resolved.application)
        expect(h.installations.delete).not.toHaveBeenCalled()
        const again = await h.service.prepare(resolved)
        expect(again.id).not.toBe(id)
        expect(h.workspaces.save).toHaveBeenCalledTimes(2)
    })

    it('retires a workspace-less legacy reset before preparing the next installation', async () => {
        const h = await setup()
        const prior = await h.service.prepare(resolved)
        Object.assign(prior, { workspaceId: null, resourceRefs: null, xpertId: null })
        h.exists.mockResolvedValue(true)
        const replacement = await h.service.prepare(resolved)
        expect(prior.archivedAt).toBeInstanceOf(Date)
        expect(replacement.id).not.toBe(prior.id)
        expect(h.workspaces.save.mock.calls[1][0].settings.system.applicationInstallationId).toBe(replacement.id)
    })

    it('rechecks the legacy workspace and binding under lock before releasing grants', async () => {
        const h = await setup()
        const row = await h.service.prepare(resolved)
        row.status = 'degraded'
        row.roleSharing = {
            child: {
                roleKey: 'hr',
                revision: 'prior',
                userIds: ['u'],
                addedUserIds: ['u'],
                groupIds: [],
                addedGroupIds: []
            }
        }
        await expect(h.service.resetRemovedWorkspace(row)).rejects.toThrow()
        h.workspaces.findOne.mockResolvedValue(null)
        await expect(
            h.service.resetRemovedWorkspace(
                Object.assign(new PluginApplicationInstallation(), row, { workspaceId: 'different' })
            )
        ).rejects.toThrow()
        expect(h.sharing.revokeSetupSharing).not.toHaveBeenCalled()
        h.exists.mockResolvedValue(true)
        const receipts = row.roleSharing
        await h.service.resetRemovedWorkspace(row)
        expect(h.sharing.revokeSetupSharing).toHaveBeenCalledWith(h.manager, 'workspace', receipts)
        expect(row).toMatchObject({ id: 'installation', workspaceId: null, status: 'configuring', roleSharing: null })
    })

    async function interruptedUpdate() {
        const h = await setup()
        const prior = await h.service.prepare(resolved)
        prior.status = 'degraded'
        prior.updateRelease = {
            status: 'running',
            operationId: '6d3b8669-b21e-4c54-9fc9-452a0116dc10',
            updatedAt: new Date().toISOString(),
            errorCode: null,
            receipt: null
        }
        h.workspaces.findOneBy.mockResolvedValue(null)
        h.workspaces.findOne.mockResolvedValue(null)
        return { ...h, prior }
    }

    it('lets the initializer clear an interrupted release only after the update worker has stopped', async () => {
        const h = await interruptedUpdate()
        h.lock.mockResolvedValueOnce([{ locked: false }])
        await expect(h.service.resetRemovedWorkspace(h.prior)).rejects.toMatchObject({ status: 409 })
        expect(h.installations.delete).not.toHaveBeenCalled()
        await h.service.resetRemovedWorkspace(h.prior)
        expect(h.installations.delete).toHaveBeenCalledTimes(1)
        expect(h.lock.mock.calls.map((call) => call[1])).toEqual([
            ['application-update:installation'],
            ['application-update:installation']
        ])
    })

    it.each(['ready', 'initializing'] as const)(
        'replaces an unused installation in state %s only after checking its missing workspace',
        async (status) => {
            const h = await setup()
            const prior = await h.service.prepare(resolved)
            prior.status = status
            h.workspaces.findOneBy.mockResolvedValue(null)
            h.workspaces.findOne.mockResolvedValue(null)
            const next = await h.service.prepare(resolved)
            expect(next.id).not.toBe(prior.id)
            expect(h.installations.delete).toHaveBeenCalledTimes(1)
            expect(next.resourceRefs).toEqual({ workspace: next.workspaceId })
            expect(h.workspaces.save.mock.calls[1][0].settings.system.applicationInstallationId).toBe(next.id)
        }
    )

    it('recovers an interrupted release on a missing workspace only after both locks are available', async () => {
        const h = await interruptedUpdate()
        h.exists.mockResolvedValue(true)
        h.lock.mockResolvedValueOnce([{ locked: false }])
        await expect(h.service.prepare(resolved)).rejects.toMatchObject({ status: 409 })
        h.lock.mockResolvedValueOnce([{ locked: true }]).mockResolvedValueOnce([{ locked: false }])
        await expect(h.service.prepare(resolved)).rejects.toMatchObject({ status: 409 })
        expect(h.installations.update).not.toHaveBeenCalled()
        expect(h.installations.delete).not.toHaveBeenCalled()
        const restored = await h.service.prepare(resolved)
        expect(h.lock).toHaveBeenLastCalledWith(expect.stringContaining('pg_try_advisory_xact_lock'), [
            'application-update:installation'
        ])
        expect(restored).toMatchObject({ id: 'replacement', status: 'configuring' })
        expect(restored.updateRelease).toBeFalsy()
    })

    it('never prepares over an in-progress initialization', async () => {
        const { service, workspaces } = await setup()
        const row = await service.prepare(resolved)
        row.status = 'initializing'
        await expect(service.prepare(resolved)).rejects.toThrow()
        expect(workspaces.save).toHaveBeenCalledTimes(1)
    })

    it('discards only the scoped draft Workspace and its configurations', async () => {
        const { service, installations, workspaces, toolsetRepository } = await setup()
        await service.prepare(resolved)
        await service.discard(resolved.application)
        expect(workspaces.delete).toHaveBeenCalledWith({ id: 'workspace', tenantId: 'tenant', organizationId: 'org' })
        expect(toolsetRepository.delete).toHaveBeenCalledWith({
            workspaceId: 'workspace',
            tenantId: 'tenant',
            organizationId: 'org'
        })
        expect(installations.delete).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'installation', tenantId: 'tenant', organizationId: 'org' })
        )
        expect(installations.update).not.toHaveBeenCalled()
    })

    it('discards a prepared Workspace that has connector drafts and sessions without throwing 409 Conflict', async () => {
        const {
            service,
            workspaces,
            connectorRepository,
            oauthSessionRepository,
            personalGrantRepository,
            runtimeAuditRepository
        } = await setup()
        const row = await service.prepare(resolved)
        row.resourceRefs['connector:recruiting_mail'] = 'connector-draft-1'

        await expect(service.discard(resolved.application)).resolves.toBeUndefined()
        expect(personalGrantRepository.delete).toHaveBeenCalled()
        expect(oauthSessionRepository.delete).toHaveBeenCalledWith({ tenantId: 'tenant', workspaceId: 'workspace' })
        expect(runtimeAuditRepository.delete).not.toHaveBeenCalled()
        expect(connectorRepository.delete).toHaveBeenCalledWith({ tenantId: 'tenant', workspaceId: 'workspace' })
        expect(workspaces.delete).toHaveBeenCalledWith({ id: 'workspace', tenantId: 'tenant', organizationId: 'org' })
    })

    it('does not delete a draft Workspace that has acquired other resources', async () => {
        const { service, otherResource, toolsetRepository, workspaces } = await setup()
        await service.prepare(resolved)
        otherResource.getExists.mockResolvedValue(true)
        await expect(service.discard(resolved.application)).rejects.toThrow()
        expect(workspaces.delete).not.toHaveBeenCalled()
        expect(toolsetRepository.delete).not.toHaveBeenCalled()
    })

    it('requires organization context and rechecks authoring rights when reusing a Workspace', async () => {
        const { service, access, workspaces } = await setup()
        await service.prepare(resolved)
        jest.spyOn(access, 'assertCanAuthor').mockRejectedValue(new Error('denied'))
        await expect(service.prepare(resolved)).rejects.toThrow('denied')
        expect(workspaces.save).toHaveBeenCalledTimes(1)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(null)
        await expect(service.prepare(resolved)).rejects.toThrow()
    })
})
