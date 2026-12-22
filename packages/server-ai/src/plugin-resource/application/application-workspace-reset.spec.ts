import { BadRequestException, ConflictException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, EntityManager } from 'typeorm'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { applicationInstallationIdentity } from './application-scope'
import { deleteApplicationWorkspace, pendingInitialization, workspaceWasRemoved } from './application-workspace-reset'

function fixture() {
    const manager = new DataSource({ type: 'postgres' }).manager
    const scope = { tenantId: 'tenant', organizationId: 'org' }
    const app = { pluginName: 'plugin', appName: 'application' }
    const workspace = Object.assign(new XpertWorkspace(), {
        ...scope,
        id: 'workspace',
        ownerId: 'owner',
        settings: { system: { ...app, kind: 'plugin-app', applicationInstallationId: 'installation' } }
    })
    const row: Installation = Object.assign(new Installation(), {
        ...scope,
        ...app,
        id: 'installation',
        scopeKey: 'org',
        declaredScope: 'organization',
        status: 'ready',
        workspaceId: workspace.id,
        xpertId: 'assistant',
        knowledgebaseIds: ['knowledge'],
        resourceRefs: { workspace: workspace.id, assistant: 'assistant', 'role:child': 'child' }
    })
    const installations = manager.getRepository(Installation)
    const workspaces = manager.getRepository(XpertWorkspace)
    Object.assign(manager, {
        transaction: async <T>(run: (transaction: EntityManager) => Promise<T>) => run(manager)
    })
    const lock = jest.spyOn(manager, 'query').mockResolvedValue([{ locked: true }])
    const lookup = jest.spyOn(manager, 'findOne').mockResolvedValueOnce(row).mockResolvedValueOnce(workspace)
    const receipts = jest.spyOn(installations, 'findOneOrFail').mockResolvedValue(row)
    const sharing = { revokeSetupSharing: jest.fn() }
    const exists = jest.spyOn(manager, 'exists').mockImplementation(async (target) => target === AssistantAppointment)
    const terms = jest.spyOn(manager, 'update').mockResolvedValue({ affected: 0, raw: [], generatedMaps: [] })
    const removeWorkspace = jest.spyOn(manager, 'delete').mockResolvedValue({ affected: 1, raw: [] })
    const remove = jest.spyOn(installations, 'delete').mockResolvedValue({ affected: 1, raw: [] })
    const update = jest.spyOn(installations, 'update').mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] })
    return {
        scope,
        app,
        row,
        workspace,
        lock,
        exists,
        manager,
        lookup,
        receipts,
        sharing,
        terms,
        remove,
        removeWorkspace,
        update,
        workspaces,
        installations,
        run: () => deleteApplicationWorkspace(manager, workspace, sharing)
    }
}

describe('hard deletion of a dedicated application workspace', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner')
    })
    afterEach(() => jest.restoreAllMocks())

    it('removes an installation with no business references and checks the affected row count', async () => {
        const f = fixture()
        f.exists.mockResolvedValue(false)
        await f.run()
        expect(f.remove).toHaveBeenCalledWith({
            ...f.scope,
            id: f.row.id,
            scopeKey: f.row.scopeKey,
            archivedAt: expect.anything()
        })
        expect(f.update).not.toHaveBeenCalled()
        expect(f.removeWorkspace).toHaveBeenCalledWith(XpertWorkspace, { ...f.scope, id: f.workspace.id })

        const stale = fixture()
        stale.exists.mockResolvedValue(false)
        stale.remove.mockResolvedValue({ affected: 0, raw: [] })
        await expect(stale.run()).rejects.toBeInstanceOf(ConflictException)
        expect(stale.removeWorkspace).not.toHaveBeenCalled()
    })

    it('checks the metadata ID and the initialization lock before workspaceId is persisted', async () => {
        const f = fixture()
        f.row.status = 'initializing'
        f.row.workspaceId = null
        f.lock.mockResolvedValue([{ locked: false }])
        await expect(f.run()).rejects.toBeInstanceOf(ConflictException)
        expect(f.lookup).toHaveBeenCalledWith(Installation, {
            where: { ...f.scope, id: f.row.id },
            lock: { mode: 'pessimistic_write' }
        })
        expect(f.lock).toHaveBeenCalled()
        expect(f.removeWorkspace).not.toHaveBeenCalled()
        expect(f.update).not.toHaveBeenCalled()
    })

    it('rejects a metadata ID with no matching installation', async () => {
        const f = fixture()
        f.lookup.mockReset().mockResolvedValueOnce(null)
        await expect(f.run()).rejects.toBeInstanceOf(ConflictException)
        expect(f.removeWorkspace).not.toHaveBeenCalled()
    })

    it('uses the reverse binding for legacy workspaces without installation metadata', async () => {
        const f = fixture()
        delete f.workspace.settings.system.applicationInstallationId
        await f.run()
        expect(f.lookup).toHaveBeenCalledWith(Installation, {
            where: { ...f.scope, workspaceId: f.workspace.id },
            lock: { mode: 'pessimistic_write' }
        })
        expect(f.lock).toHaveBeenCalled()
        expect(f.row.archivedAt).toBeInstanceOf(Date)
        expect(pendingInitialization(f.row)).toBe(false)
    })

    it('revokes grants using private receipts before ending terms and clearing bindings', async () => {
        const f = fixture()
        const roleSharing = {
            child: {
                roleKey: 'hr',
                revision: 'prior',
                userIds: ['u'],
                addedUserIds: ['u'],
                groupIds: [],
                addedGroupIds: []
            }
        }
        f.receipts.mockResolvedValue(Object.assign(new Installation(), { roleSharing }))
        await f.run()
        expect(f.receipts).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, roleSharing: true } }))
        expect(f.sharing.revokeSetupSharing).toHaveBeenCalledWith(f.manager, f.workspace.id, roleSharing)
        expect(f.sharing.revokeSetupSharing.mock.invocationCallOrder[0]).toBeLessThan(
            f.terms.mock.invocationCallOrder[0]
        )
        expect(f.terms.mock.invocationCallOrder[0]).toBeLessThan(f.update.mock.invocationCallOrder[0])
        expect(f.update.mock.invocationCallOrder[0]).toBeLessThan(f.removeWorkspace.mock.invocationCallOrder[0])
    })

    it('keeps the installation and workspace intact if grant revocation fails', async () => {
        const f = fixture()
        f.row.roleSharing = {
            child: {
                roleKey: 'hr',
                revision: 'prior',
                userIds: ['u'],
                addedUserIds: ['u'],
                groupIds: [],
                addedGroupIds: []
            }
        }
        f.sharing.revokeSetupSharing.mockRejectedValue(new Error('cannot revoke'))
        await expect(f.run()).rejects.toThrow('cannot revoke')
        expect(f.terms).not.toHaveBeenCalled()
        expect(f.update).not.toHaveBeenCalled()
        expect(f.removeWorkspace).not.toHaveBeenCalled()
    })

    it('clears invalid bindings and ends old appointments', async () => {
        const f = fixture()
        await f.run()
        expect(f.remove).not.toHaveBeenCalled()
        expect(f.terms).toHaveBeenCalledWith(
            AssistantAppointment,
            expect.objectContaining({
                ...f.scope,
                installationId: f.row.id
            }),
            expect.objectContaining({ endsAt: expect.any(Date) })
        )
        expect(f.update).toHaveBeenCalledWith(
            expect.objectContaining({ id: f.row.id }),
            expect.objectContaining({
                archivedAt: expect.any(Date),
                workspaceId: null,
                xpertId: null,
                resourceRefs: null,
                operationId: null,
                updateRelease: null,
                knowledgebaseIds: null,
                roleSharing: null,
                errorCode: null,
                errorMessage: null
            })
        )
        expect(f.row.archivedAt).toBeInstanceOf(Date)
        expect(pendingInitialization(f.row)).toBe(false)
    })

    it('uses the owner-specific initializer lock and never resets another personal installation', async () => {
        const f = fixture()
        const identity = applicationInstallationIdentity({ ...f.app, scope: 'personal' })
        Object.assign(f.row, identity)
        await f.run()
        expect(f.lock).toHaveBeenCalledWith(expect.stringContaining('pg_try_advisory_xact_lock'), [
            'application-initialize:' + JSON.stringify(identity)
        ])
        expect(f.update).toHaveBeenCalledWith(
            expect.objectContaining({ ownerUserId: 'owner', scopeKey: identity.scopeKey }),
            expect.objectContaining({ workspaceId: null })
        )
    })

    it.each(['tenant', 'organization', 'owner', 'installation', 'workspace', 'busy', 'initializing', 'updating'])(
        'rejects a conflicting %s without deleting either record',
        async (scenario) => {
            const f = fixture()
            if (scenario === 'tenant') f.workspace.tenantId = 'foreign'
            if (scenario === 'organization') f.workspace.organizationId = 'foreign'
            if (scenario === 'owner') Object.assign(f.row, { declaredScope: 'personal', ownerUserId: 'foreign' })
            if (scenario === 'installation') f.workspace.settings.system.applicationInstallationId = 'foreign'
            if (scenario === 'workspace') f.row.workspaceId = 'foreign'
            if (scenario === 'busy') f.lock.mockResolvedValue([{ locked: false }])
            if (scenario === 'initializing') f.row.status = 'initializing'
            if (scenario === 'updating') Object.assign(f.row, { updateRelease: { status: 'running' } })
            await expect(f.run()).rejects.toBeInstanceOf(ConflictException)
            expect(f.remove).not.toHaveBeenCalled()
            expect(f.update).not.toHaveBeenCalled()
            expect(f.removeWorkspace).not.toHaveBeenCalled()
        }
    )

    it('does not detach a project that still lives in this workspace', async () => {
        const f = fixture()
        f.exists.mockResolvedValueOnce(true)
        await expect(f.run()).rejects.toBeInstanceOf(BadRequestException)
        expect(f.remove).not.toHaveBeenCalled()
        expect(f.removeWorkspace).not.toHaveBeenCalled()
    })

    it('keeps a recoverable soft deletion', async () => {
        const f = fixture()
        const lookup = jest.spyOn(f.workspaces, 'findOne').mockResolvedValue(f.workspace)
        expect(await workspaceWasRemoved(f.workspaces, f.row)).toBe(false)
        expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ withDeleted: true }))
        lookup.mockResolvedValue(null)
        expect(await workspaceWasRemoved(f.workspaces, f.row)).toBe(true)
        expect(f.removeWorkspace).not.toHaveBeenCalled()
    })
})
