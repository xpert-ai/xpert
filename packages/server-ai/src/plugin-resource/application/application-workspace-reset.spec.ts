import { BadRequestException, ConflictException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, EntityManager } from 'typeorm'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { applicationInstallationIdentity } from './application-scope'
import {
    deleteApplicationWorkspace,
    pendingInitialization,
    resetRemovedWorkspace,
    workspaceWasRemoved
} from './application-workspace-reset'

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
    jest.spyOn(manager, 'findOne').mockResolvedValueOnce(row).mockResolvedValueOnce(workspace)
    const exists = jest.spyOn(manager, 'exists').mockResolvedValue(false)
    const references = jest.spyOn(manager, 'existsBy').mockResolvedValue(false)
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
        references,
        terms,
        remove,
        removeWorkspace,
        update,
        workspaces,
        installations,
        run: () => deleteApplicationWorkspace(manager, workspace)
    }
}

describe('hard deletion of a dedicated application workspace', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('owner')
    })
    afterEach(() => jest.restoreAllMocks())

    it('removes the exact unreferenced installation in the workspace transaction', async () => {
        const f = fixture()
        await f.run()
        expect(f.remove).toHaveBeenCalledWith({ ...f.scope, id: f.row.id, scopeKey: 'org' })
        expect(f.removeWorkspace).toHaveBeenCalledWith(XpertWorkspace, { ...f.scope, id: f.workspace.id })
        expect(f.update).not.toHaveBeenCalled()
    })

    it('keeps the project identity but clears invalid bindings and ends old appointments', async () => {
        const f = fixture()
        f.exists.mockImplementation(
            async (entity, options) => entity === XpertProject && 'applicationInstallationId' in options.where
        )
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
        expect(pendingInitialization(f.row)).toBe(true)
    })

    it('uses the owner-specific initializer lock and never resets another personal installation', async () => {
        const f = fixture()
        const identity = applicationInstallationIdentity({ ...f.app, scope: 'personal' })
        Object.assign(f.row, identity)
        await f.run()
        expect(f.lock).toHaveBeenCalledWith(expect.stringContaining('pg_try_advisory_xact_lock'), [
            'application-initialize:' + JSON.stringify(identity)
        ])
        expect(f.remove).toHaveBeenCalledWith(
            expect.objectContaining({ ownerUserId: 'owner', scopeKey: identity.scopeKey })
        )
    })

    it.each(['tenant', 'organization', 'owner', 'installation', 'busy', 'initializing', 'updating'])(
        'rejects a conflicting %s without deleting either record',
        async (scenario) => {
            const f = fixture()
            if (scenario === 'tenant') f.workspace.tenantId = 'foreign'
            if (scenario === 'organization') f.workspace.organizationId = 'foreign'
            if (scenario === 'owner') Object.assign(f.row, { declaredScope: 'personal', ownerUserId: 'foreign' })
            if (scenario === 'installation') f.workspace.settings.system.applicationInstallationId = 'foreign'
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

    it('keeps a recoverable soft deletion and rechecks legacy missing workspaces under lock', async () => {
        const f = fixture()
        const lookup = jest.spyOn(f.workspaces, 'findOne').mockResolvedValue(f.workspace)
        expect(await workspaceWasRemoved(f.workspaces, f.row)).toBe(false)
        expect(lookup).toHaveBeenCalledWith(expect.objectContaining({ withDeleted: true }))
        lookup.mockResolvedValue(null)
        await resetRemovedWorkspace(f.installations, f.row)
        expect(pendingInitialization(f.row)).toBe(true)
        expect(f.removeWorkspace).not.toHaveBeenCalled()
    })
})
