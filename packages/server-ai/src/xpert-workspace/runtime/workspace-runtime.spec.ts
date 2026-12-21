import { ApplicationWorkspacePolicy } from '../../plugin-resource/application/application-workspace-policy'
import { EnqueueFileParseCommand } from '../../file-understanding/commands/enqueue-file-parse.command'
import { SearchFileChunksQuery } from '../../file-understanding/queries/search-file-chunks.query'
import { ValidateFileUnderstandingReferencesQuery } from '../../file-understanding/queries/validate-file-understanding-references.query'
import { ResolveAuthorizedFileAssetQuery } from '../../file-understanding/queries/resolve-authorized-file-asset.query'
import { GetFileUnderstandingStatusQuery } from '../../file-understanding/queries/get-file-understanding-status.query'
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { UploadFileCommand } from '@xpert-ai/server-core'
import { WorkspaceFilesRuntimeCapabilityService } from '../../shared/runtime/workspace-files-runtime-capability.service'
import { VolumeTargetStrategy } from '../../shared/file-upload-targets/strategies/volume-target.strategy'
import { VolumeHandle, type VolumeScope } from '../../shared/volume'
import { FileAssetAccessService } from '../../file-understanding/file-asset-access.service'
import type { FileAsset } from '../../file-understanding/entities/file-asset.entity'
import { ResolveAssistantFileAccessCommand } from '../../xpert/assistant-files/commands/index'
import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import {
    WorkspaceAccessRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    RequestContext
} from '@xpert-ai/plugin-sdk'
import { createExecutionIdentity, ResolveExecutionIdentityCommand } from '@xpert-ai/server-core'
import { bindWorkspaceAccess } from '../../shared/agent/middleware-runtime/workspace-access'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { WorkspaceRuntimeAccessService } from './workspace-runtime-access.service'
import { WorkspaceAccessRuntimeService } from './workspace-access-runtime.service'

const actor = { tenantId: 't', organizationId: 'org', userId: 'user' }
const scope = { actor, workspaceId: 'shared' }
beforeEach(async () => {
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: actor.userId, tenantId: actor.tenantId })
    jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
        (permission) => permission !== AIPermissionsEnum.XPERT_WORKSPACE_MANAGE
    )
})
afterEach(async () => {
    jest.restoreAllMocks()
})
function fixture() {
    const workspace = {
        id: 'shared',
        name: 'Workspace',
        tenantId: 't',
        organizationId: 'org',
        ownerId: 'owner',
        members: [{ id: 'user' }],
        status: 'active'
    }
    const installation = {
        id: 'install',
        tenantId: 't',
        organizationId: 'org',
        workspaceId: 'shared',
        status: 'ready',
        declaredScope: 'organization',
        xpertId: 'first',
        resourceRefs: { workspace: 'shared', 'role:second': 'second' }
    }
    const user = { id: 'user', firstName: 'First', lastName: 'Last', email: 'user@example.test', hash: 'hidden' }
    const memberships = {
        exists: jest.fn().mockResolvedValue(true),
        find: jest.fn().mockResolvedValue([
            { userId: 'user', user },
            { userId: 'owner', user }
        ])
    }
    const installations = {
        findOneBy: jest.fn().mockResolvedValue(null)
    }
    const workspaces = new XpertWorkspaceAccessService({ findOne: jest.fn().mockResolvedValue(workspace) } as never)
    jest.spyOn(workspaces, 'getAccess').mockImplementation(async () => ({
        workspace: workspace as never,
        capabilities: await workspaces.getCapabilities(workspace as never, { includePublishedRunAccess: false }),
        isTenantShared: false
    }))
    const commands = { execute: jest.fn() }
    const access = new WorkspaceRuntimeAccessService(
        memberships as never,
        new ApplicationWorkspacePolicy(installations as never),
        workspaces,
        commands as never
    )
    const members = new WorkspaceAccessRuntimeService(access, memberships as never)
    const source = new DefaultRuntimeCapabilityRegistry()
    source.register(WorkspaceAccessRuntimeCapability, members)
    const scoped = (xpertId: string, projectId: string | null = null) => {
        const target = new DefaultRuntimeCapabilityRegistry()
        bindWorkspaceAccess(target, source, { ...actor, workspaceId: 'shared', xpertId, projectId })
        return target
    }
    return {
        access,
        commands,
        memberships,
        members,
        workspace,
        installations,
        installation,
        scoped,
        source
    }
}
it('requires a matching actor, active membership, exact organization and personal ownership on every call', async () => {
    const f = fixture()
    for (const change of [{ userId: 'other' }, { organizationId: 'elsewhere' }, { tenantId: 'other' }])
        await expect(f.members.current({ ...scope, actor: { ...actor, ...change } })).rejects.toBeInstanceOf(
            ForbiddenException
        )
    await expect(f.members.current()).rejects.toBeInstanceOf(ForbiddenException)
    f.installations.findOneBy.mockResolvedValueOnce({ ...f.installation, ownerUserId: actor.userId })
    await expect(f.members.current(scope)).resolves.toBeDefined()
    expect(f.installations.findOneBy).toHaveBeenCalledWith({
        tenantId: actor.tenantId,
        organizationId: actor.organizationId,
        workspaceId: scope.workspaceId,
        declaredScope: 'personal'
    })
    f.installations.findOneBy.mockResolvedValueOnce({ ...f.installation, ownerUserId: 'other' })
    await expect(f.members.current(scope)).rejects.toBeInstanceOf(ForbiddenException)
    f.workspace.status = 'archived'
    await expect(f.members.current(scope)).rejects.toBeInstanceOf(ForbiddenException)
    f.workspace.status = 'active'
    f.memberships.exists.mockResolvedValueOnce(false)
    await expect(f.members.current(scope)).rejects.toBeInstanceOf(ForbiddenException)
    f.workspace.organizationId = 'another'
    await expect(f.members.current(scope)).rejects.toBeInstanceOf(ForbiddenException)
})
it('restores the exact background identity per call and rejects revocation on retry', async () => {
    jest.restoreAllMocks()
    const f = fixture()
    const ref = { ...actor, kind: 'user' as const }
    const identity = createExecutionIdentity({ id: actor.userId, tenantId: actor.tenantId }, ref)
    f.commands.execute.mockResolvedValueOnce(identity).mockRejectedValueOnce(new ForbiddenException())
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    await expect(f.source.require(WorkspaceAccessRuntimeCapability).current(scope)).resolves.toMatchObject({
        canEdit: true
    })
    expect(f.commands.execute).toHaveBeenCalledWith(new ResolveExecutionIdentityCommand(ref))
    await expect(f.members.current(scope)).rejects.toBeInstanceOf(ForbiddenException)
    expect(f.commands.execute).toHaveBeenCalledTimes(2)
    expect(RequestContext.currentUserId()).toBeFalsy()
})
it('projects a bounded member page and rechecks editor, owner and revoked permissions', async () => {
    const f = fixture()
    const members = f.scoped('first').require(WorkspaceAccessRuntimeCapability)
    expect(await members.current({ actor: { ...actor, userId: 'other' }, workspaceId: 'other' })).toEqual({
        workspaceId: scope.workspaceId,
        canRead: true,
        canEdit: true,
        canManage: false
    })
    expect(await members.listMembers({ pageSize: 1 })).toEqual({
        page: 1,
        pageSize: 1,
        hasMore: true,
        items: [{ userId: 'user', displayName: 'First Last', email: 'user@example.test', role: 'member' }]
    })
    expect(f.memberships.find).toHaveBeenCalledWith(
        expect.objectContaining({
            take: 2,
            where: expect.objectContaining({ tenantId: 't', organizationId: 'org', isActive: true })
        })
    )
    expect((await members.listMembers({ pageSize: 101 })).pageSize).toBe(100)
    expect((await members.listMembers({ pageSize: 0 })).pageSize).toBe(1)
    expect((await members.listMembers()).pageSize).toBe(20)
    expect(f.scoped('first', 'project').get(WorkspaceAccessRuntimeCapability)).toBeUndefined()
    await expect(members.assertEdit()).resolves.toMatchObject({ canEdit: true })
    await expect(members.assertManage()).rejects.toBeInstanceOf(ForbiddenException)
    f.workspace.ownerId = 'user'
    await expect(members.assertManage()).resolves.toMatchObject({ canManage: true })
    expect((await members.current()).canManage).toBe(true)
    f.workspace.ownerId = 'owner'
    f.workspace.members = []
    await expect(members.current()).rejects.toBeInstanceOf(ForbiddenException)
})

it('round trips workspace files across xperts-bound foreground Assistants and explicit jobs without touching assistant-files', async () => {
    const f = fixture()
    const root = await mkdtemp(join(tmpdir(), 'workspaces-'))
    const catalog = 'workspaces' as const
    const volumeScope = {
        catalog,
        tenantId: actor.tenantId,
        organizationId: actor.organizationId,
        workspaceId: scope.workspaceId
    }
    const job = { ...volumeScope, userId: actor.userId }
    const volumes = {
        resolveRoot: jest.fn(),
        resolve: jest.fn((target: VolumeScope) => {
            if (target.catalog === 'workspaces') {
                expect(target).toMatchObject(volumeScope)
                return new VolumeHandle(target, join(root, 'files'), join(root, 'files'), '', root)
            }
            return new VolumeHandle(target, join(root, 'assistant', target.xpertId ?? 'x'), join(root, 'assistant'), '')
        })
    }
    const uploads = new VolumeTargetStrategy(volumes)
    const commands = {
        execute: jest.fn(async (command: UploadFileCommand | ResolveAssistantFileAccessCommand) => {
            if (command instanceof ResolveAssistantFileAccessCommand) {
                if (command.assistantId === 'first') {
                    return {
                        scope: {
                            tenantId: actor.tenantId,
                            catalog: 'xperts' as const,
                            xpertId: 'first',
                            isolateByUser: false as const
                        }
                    }
                }
                throw new Error('Unexpected ResolveAssistantFileAccessCommand for shared workspace catalog')
            }
            const { source, targets } = command.input
            if (source.kind !== 'buffer' || targets[0].kind !== 'volume') throw new Error('Expected a volume upload')
            expect(RequestContext.currentUserId()).toBe(actor.userId)
            const destination = await uploads.upload({ ...source, source: { kind: 'buffer' } } as never, targets[0], {
                request: actor
            } as never)
            return { status: 'success', destinations: [destination] }
        })
    }
    const service = new WorkspaceFilesRuntimeCapabilityService(commands as never, volumes, {} as never)
    Object.assign(service, { workspaceAccess: f.access })
    // Foreground Assistants bind their default catalog (`xperts` / `user-xperts`) plus their owning `workspaceId`.
    const foregroundAssistant = (xpertId: string, isolateByUser = false) =>
        service.createScopedApi({
            tenantId: actor.tenantId,
            organizationId: actor.organizationId,
            userId: actor.userId,
            workspaceId: scope.workspaceId,
            xpertId,
            catalog: isolateByUser ? 'user-xperts' : 'xperts',
            scopeId: xpertId,
            isolateByUser,
            conversationId: `conv-${xpertId}`
        })
    const first = foregroundAssistant('first')
    const second = foregroundAssistant('second', true)
    const projectBound = service.createScopedApi({
        tenantId: actor.tenantId,
        organizationId: actor.organizationId,
        userId: actor.userId,
        workspaceId: scope.workspaceId,
        projectId: 'project-1',
        xpertId: 'first',
        catalog: 'projects',
        scopeId: 'project-1',
        isolateByUser: false
    })
    try {
        // Default calls without `catalog` remain bound to the Assistant's own volume (`xperts` / `user-xperts`).
        expect(first.scope).toMatchObject({
            catalog: 'xperts',
            scopeId: 'first',
            xpertId: 'first',
            workspaceId: scope.workspaceId
        })
        const own = await first.writeRuntimeBuffer({ filePath: 'own.txt', buffer: Buffer.from('assistant-local') })
        expect(own.catalog).toBe('xperts')
        expect(commands.execute).toHaveBeenCalledWith(expect.any(ResolveAssistantFileAccessCommand))
        commands.execute.mockClear()

        // Explicit `catalog: 'workspaces'` (with or without explicit matching `workspaceId`) accesses the shared workspace volume directly.
        const result = await first.writeRuntimeBuffer({
            catalog: 'workspaces',
            filePath: 'docs/x.md',
            buffer: Buffer.from('one')
        })
        expect(commands.execute).not.toHaveBeenCalledWith(expect.any(ResolveAssistantFileAccessCommand))
        const { reference } = result
        expect(reference).toMatchObject({
            ...volumeScope,
            scopeId: scope.workspaceId,
            source: 'platform.workspace.files',
            filePath: 'docs/x.md'
        })
        expect(reference.xpertId).toBeUndefined()
        expect(JSON.stringify(result)).not.toContain(root)
        expect((await second.readRuntimeBuffer(reference)).buffer.toString()).toBe('one')
        expect(
            (
                await second.readBuffer({
                    catalog: 'workspaces',
                    workspaceId: scope.workspaceId,
                    filePath: 'docs/x.md'
                })
            ).buffer.toString()
        ).toBe('one')
        expect(
            await second.uploadBuffer({
                catalog: 'workspaces',
                workspaceId: scope.workspaceId,
                folder: 'docs',
                originalName: 'y.md',
                buffer: Buffer.from('shared-from-second')
            })
        ).toMatchObject({ catalog: 'workspaces', scopeId: scope.workspaceId, filePath: 'docs/y.md' })
        expect((await first.readBuffer({ catalog: 'workspaces', filePath: 'docs/y.md' })).buffer.toString()).toBe(
            'shared-from-second'
        )

        // Cross-workspace, cross-organization, and Project-bound escapes must be rejected.
        await expect(first.readBuffer({ ...reference, workspaceId: 'other' })).rejects.toThrow()
        await expect(
            first.readBuffer({ catalog: 'workspaces', scopeId: 'other', filePath: 'docs/x.md' })
        ).rejects.toThrow()
        await expect(first.readBuffer({ ...reference, organizationId: 'other' })).rejects.toThrow()
        await expect(
            projectBound.readBuffer({ catalog: 'workspaces', workspaceId: scope.workspaceId, filePath: 'docs/x.md' })
        ).rejects.toThrow()
        await expect(
            second.uploadBuffer({ catalog: 'workspaces', originalName: '../escape', buffer: Buffer.from('bad') })
        ).rejects.toThrow()
        await symlink(root, join(root, 'files', 'link'))
        await expect(first.readBuffer({ catalog: 'workspaces', filePath: 'link/outside' })).rejects.toThrow()

        // Workspace `skills/` directory (including symlink aliases) is read-only for runtime writes/deletes.
        const skills = join(root, 'files', 'skills')
        await mkdir(skills)
        await writeFile(join(skills, 'x.md'), 'authored')
        expect((await first.readBuffer({ catalog: 'workspaces', filePath: 'skills/x.md' })).buffer.toString()).toBe(
            'authored'
        )
        await expect(
            first.writeRuntimeBuffer({ catalog: 'workspaces', filePath: 'skills/x.md', buffer: Buffer.from('bad') })
        ).rejects.toBeInstanceOf(ForbiddenException)
        await expect(second.deleteFile({ catalog: 'workspaces', filePath: 'skills/x.md' })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await symlink('skills', join(root, 'files', 'alias'))
        await expect(
            first.uploadBuffer({
                catalog: 'workspaces',
                folder: 'alias',
                originalName: 'x.md',
                buffer: Buffer.from('bad')
            })
        ).rejects.toBeInstanceOf(ForbiddenException)
        await expect(first.deleteFile({ catalog: 'workspaces', filePath: 'alias/x.md' })).rejects.toThrow()

        // FileAssetAccessService authorizes `workspaces` assets directly through WorkspaceRuntimeAccessService.
        const wsAsset = {
            id: 'asset-ws',
            tenantId: actor.tenantId,
            organizationId: actor.organizationId,
            userId: 'other-author',
            createdById: 'other-author',
            metadata: { workspace: { catalog: 'workspaces', scopeId: scope.workspaceId, relativePath: 'docs/x.md' } }
        } as unknown as FileAsset
        const assetAccess = new FileAssetAccessService(
            { findOne: jest.fn().mockResolvedValue(wsAsset) } as never,
            { findOne: jest.fn().mockResolvedValue(null) } as never,
            {} as never,
            {
                assertAccess: jest.fn().mockResolvedValue({
                    id: 'conv-second',
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    createdById: actor.userId,
                    xpertId: 'second',
                    xpert: { id: 'second', workspaceId: scope.workspaceId, workspaceDataScope: 'shared' }
                })
            } as never,
            {} as never,
            {} as never
        )
        Object.assign(assetAccess, { workspaceAccess: f.access })
        await expect(
            assetAccess.resolve({
                locator: { fileAssetId: 'asset-ws' },
                authority: { kind: 'current-owner' },
                operation: 'read'
            })
        ).resolves.toMatchObject({ asset: wsAsset })
        await expect(
            assetAccess.resolve({
                locator: { fileAssetId: 'asset-ws' },
                authority: { kind: 'conversation', conversationId: 'conv-second' },
                operation: 'read'
            })
        ).resolves.toMatchObject({ asset: wsAsset })

        // Background queue access restores identity per call and rejects revoked workspace members.
        jest.restoreAllMocks()
        const background = fixture()
        Object.assign(service, { workspaceAccess: background.access })
        Object.assign(assetAccess, { workspaceAccess: background.access })
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        background.commands.execute.mockResolvedValue(
            createExecutionIdentity({ id: actor.userId, tenantId: actor.tenantId }, { ...actor, kind: 'user' })
        )
        expect((await service.readBuffer({ ...reference, userId: actor.userId })).buffer.toString()).toBe('one')
        await expect(
            service.uploadBuffer({ ...job, folder: 'skills', originalName: 'x.md', buffer: Buffer.from('bad') })
        ).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.deleteFile({ ...job, filePath: 'skills/x.md' })).rejects.toBeInstanceOf(ForbiddenException)
        expect(await readFile(join(skills, 'x.md'), 'utf8')).toBe('authored')
        await service.uploadBuffer({ ...job, originalName: 'job.txt', buffer: Buffer.from('two') })
        expect((await service.resolveFile({ ...job, filePath: 'job.txt' })).size).toBe(3)
        await service.deleteFile({ ...job, filePath: 'job.txt' })
        await expect(service.readBuffer({ ...job, filePath: 'job.txt' })).rejects.toThrow()
        background.workspace.members = []
        await expect(service.readBuffer({ ...reference, userId: actor.userId })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await expect(service.deleteFile({ ...job, filePath: 'docs/x.md' })).rejects.toBeInstanceOf(ForbiddenException)
    } finally {
        await rm(root, { recursive: true, force: true })
    }
})

it('restores the workspace actor for background file operations and rechecks revoked access', async () => {
    jest.restoreAllMocks()
    const f = fixture()
    const ref = { ...actor, kind: 'user' as const }
    let status = 'ready'
    f.commands.execute.mockImplementation(async (command) => {
        if (command instanceof ResolveExecutionIdentityCommand)
            return createExecutionIdentity({ id: actor.userId, tenantId: actor.tenantId }, ref)
        if (command instanceof EnqueueFileParseCommand) {
            expect(RequestContext.currentUserId()).toBe(actor.userId)
            status = 'queued'
            return
        }
        throw new Error('Unexpected command')
    })
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    const asset = {
        id: 'a',
        ...actor,
        metadata: { workspace: { catalog: 'workspaces', scopeId: scope.workspaceId, relativePath: 'docs/x.md' } }
    }
    const access = new FileAssetAccessService(
        { findOne: jest.fn(async () => asset) } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    Object.assign(access, { workspaceAccess: f.access })
    const query = {
        execute: jest.fn(async (q) => {
            if (q instanceof ResolveAuthorizedFileAssetQuery) return access.resolve(q.input)
            expect(RequestContext.currentUserId()).toBe(actor.userId)
            if (q instanceof GetFileUnderstandingStatusQuery) return { fileAssetId: 'a', status }
            if (q instanceof SearchFileChunksQuery || q instanceof ValidateFileUnderstandingReferencesQuery) return []
            throw new Error('Unexpected query')
        })
    }
    const files = new WorkspaceFilesRuntimeCapabilityService(
        f.commands as never,
        {} as never,
        {} as never,
        query as never
    )
    Object.assign(files, { workspaceAccess: f.access })
    const job = { ...actor, workspaceId: scope.workspaceId, catalog: 'workspaces' as const, fileAssetId: 'a' }
    await expect(files.getUnderstandingStatus(job)).resolves.toMatchObject({ status: 'ready' })
    await expect(files.listUnderstandingChunks(job)).resolves.toMatchObject({ items: [] })
    await expect(files.searchUnderstandingChunks({ ...job, query: 'example' })).resolves.toEqual([])
    const references = [{ fileAssetId: 'a', chunkId: 'chunk' }]
    await expect(files.validateUnderstandingReferences({ ...job, references })).resolves.toEqual([])
    status = 'failed'
    await expect(files.retryUnderstanding(job)).resolves.toMatchObject({ status: 'queued' })
    expect(RequestContext.currentUserId()).toBeFalsy()
    f.memberships.exists.mockResolvedValue(false)
    query.execute.mockClear()
    await expect(files.getUnderstandingStatus(job)).rejects.toThrow(ForbiddenException)
    expect(query.execute).not.toHaveBeenCalled()
})

it.each(['xperts', 'user-xperts'] as const)('can reuse the SDK scope for an existing %s asset', async (catalog) => {
    const asset = {
        id: 'a',
        xpertId: 'first',
        ...actor,
        metadata: {
            workspace: { catalog, scopeId: 'first', isolateByUser: catalog === 'user-xperts', relativePath: 'test.txt' }
        }
    }
    const query = {
        execute: jest.fn(async (q) => {
            if (q instanceof ResolveAuthorizedFileAssetQuery) return { asset }
            if (q instanceof GetFileUnderstandingStatusQuery) return { fileAssetId: 'a', status: 'ready' }
            throw new Error('Unexpected query')
        })
    }
    const files = new WorkspaceFilesRuntimeCapabilityService({} as never, {} as never, {} as never, query as never)
    const api = files.createScopedApi({
        ...actor,
        workspaceId: scope.workspaceId,
        xpertId: 'first',
        catalog,
        scopeId: 'first',
        isolateByUser: catalog === 'user-xperts'
    })
    await expect(api.getUnderstandingStatus({ fileAssetId: 'a' })).resolves.toMatchObject({ status: 'ready' })
    await expect(api.getUnderstandingStatus({ ...api.scope, fileAssetId: 'a' })).resolves.toMatchObject({
        status: 'ready'
    })
})
