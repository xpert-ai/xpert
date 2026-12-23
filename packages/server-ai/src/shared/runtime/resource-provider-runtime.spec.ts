import { ForbiddenException } from '@nestjs/common'
import { pluginCallerOwner, ViewOperations, withPluginCaller } from '@xpert-ai/server-core'
import {
    ActorTokenRuntimeCapability,
    CollaborationRuntimeCapability,
    ContentEditorsRuntimeCapability,
    ContentResourcesRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    ProjectFilesRuntimeCapability,
    ProjectAccessRuntimeCapability,
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgebaseRuntimeCapability,
    WorkspaceFilesRuntimeCapability,
    type RuntimeCapabilityReader,
    type RuntimePermission
} from '@xpert-ai/plugin-sdk'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { CollaborationService } from '../../collaboration/collaboration.service'
import { ContentIdentityService } from '../../content-resource/content-identity.service'
import { ContentResourceService } from '../../content-resource/content-resource.service'
import { KnowledgebaseDocumentsRuntimeService } from '../../knowledgebase/runtime/knowledgebase-documents-runtime.service'
import { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { ContentEditorsService } from '../../content-resource/content-editors.service'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { ScopedViewRuntimeFactory } from './caller-capabilities'
import { ProjectFilesRuntimeService } from '../../xpert-project/services/project-files-runtime.service'
import { CapabilityBindingRegistry, type ResourceScope } from './capability-binding-registry'

const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
const input = { actor, projectId: 'project', source: { providerKey: 'library', resourceId: 'file' } }
const file = { projectId: input.projectId, resourceId: input.source.resourceId, path: 'report.bin' }
const grant = (key: { id: string }, ...operations: string[]): RuntimePermission => ({
    type: 'runtime',
    capability: key.id,
    operations
})

jest.mock('../volume/workspace-file-io', () => ({
    ...jest.requireActual('../volume/workspace-file-io'),
    readWorkspaceFile: async () => ({ buffer: Buffer.from('source'), sha256: 'v1' }),
    writeWorkspaceFile: async () => ({ sha256: 'v2' })
}))

function projectFiles() {
    return new ProjectFilesRuntimeService({ listReadable: async () => [{}], assertEdit: async () => ({}) } as never, {
        resolve: jest.fn()
    })
}

function fixture(
    permissions: RuntimePermission[] | null = [
        grant(ContentResourcesRuntimeCapability, 'identities.principal'),
        grant(ContentEditorsRuntimeCapability, 'list'),
        grant(ProjectFilesRuntimeCapability, 'read', 'write'),
        grant(CollaborationRuntimeCapability, 'ensureDocument', 'createSession', 'notifyRevision')
    ]
) {
    const editor = {}
    const source = { kind: 'plugin' as const, pluginName: 'editor', scopeKey: 'org', pluginVersion: '1' }
    const base = { scopeKey: 'org', version: '1', active: () => true }
    recordProviderOrigin(editor, {
        ...base,
        name: 'editor',
        runtimePermissions: [grant(ContentEditorsRuntimeCapability, 'read', 'write', 'createSession')]
    })
    const owner = pluginCallerOwner(editor, source)
    const invoke = <T>(fn: () => T, restricted = false, query = false) =>
        withPluginCaller(source, actor, fn, undefined, owner, {
            context: { ...actor, hostType: 'project', hostId: file.projectId, slots: [] },
            key: 'edit',
            operation: query ? ViewOperations.ReadData : ViewOperations.ExecuteAction,
            actionKey: 'open',
            features: [],
            isDraft: false,
            restricted
        })
    const root = new DefaultRuntimeCapabilityRegistry()
    const views = new ScopedViewRuntimeFactory(root, hostCapabilityBindings())
    const registry = views.registry()
    const provider = {
        editor: { describe: jest.fn(), files: { read: jest.fn(), write: jest.fn() }, createSession: jest.fn() }
    }
    const providers = { get: jest.fn(() => provider), getSource: () => ({ ...source, pluginName: 'library' }) }
    let active = true
    recordProviderOrigin(provider, {
        ...base,
        name: 'library',
        runtimePermissions: permissions ?? undefined,
        active: () => active
    })
    const call = <T>(scope: ResourceScope, run: (api: RuntimeCapabilityReader) => T) =>
        ScopedViewRuntimeFactory.forProvider(views, providers, provider, scope, (api) => run(api!))
    const principal = jest.fn().mockResolvedValue(true)
    const groups = {
        select: jest.fn().mockReturnThis(),
        innerJoin: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getRawMany: async () => []
    }
    const identities = new ContentIdentityService(
        { exists: principal } as never,
        { createQueryBuilder: () => groups } as never
    )
    const resources = { authorize: jest.fn(async () => ({ canWrite: true })) }
    const format = {
        descriptor: { kind: 'file', key: 'bin', view: { providerKey: 'editor', viewKey: 'edit' } },
        validateFile: jest.fn()
    }
    const service = new ContentEditorsService(
        { get: () => format, listRegistrations: () => [{ strategy: format }] } as never,
        resources as never,
        providers as never,
        {
            check: async () => ({ canWrite: true }),
            denied() {
                throw new ForbiddenException()
            }
        } as never,
        undefined,
        undefined,
        views
    )
    const session = jest.fn(async () => ({ sessionId: 'session' }))
    root.register(ContentEditorsRuntimeCapability.id, service)
    root.register(
        ContentResourcesRuntimeCapability.id,
        new ContentResourceService(identities, providers as never, undefined, undefined, views)
    )
    root.register(ProjectFilesRuntimeCapability.id, projectFiles())
    const collaboration = new CollaborationService({} as never, {} as never, {} as never)
    const notifyRevision = jest.fn()
    jest.spyOn(collaboration, 'createScopedApi').mockReturnValue({
        ensureDocument: async () => ({ id: 'document' }),
        createSession: session,
        notifyRevision
    } as never)
    root.register(CollaborationRuntimeCapability.id, collaboration)
    root.register(ActorTokenRuntimeCapability.id, { getToken: jest.fn() })
    return {
        invoke,
        call,
        registry,
        root,
        provider,
        providers,
        resources,
        session,
        notifyRevision,
        principal,
        revoke: () => (active = false)
    }
}

it('routes file callbacks with the resource owner’s dependencies and leaves editor permissions intact', async () => {
    const f = fixture()
    const editor = f.provider.editor
    editor.describe.mockImplementation(async (scope, runtime: RuntimeCapabilityReader) => {
        await runtime.require(ContentResourcesRuntimeCapability).identities.principal(scope.actor)
        const [format] = await runtime.require(ContentEditorsRuntimeCapability).list(scope)
        expect(runtime.has(ProjectFilesRuntimeCapability)).toBe(false)
        return { ...file, editorKey: format.key }
    })
    editor.files.read.mockImplementation(async (_, runtime: RuntimeCapabilityReader) => {
        const files = runtime.require(ProjectFilesRuntimeCapability)
        expect(files.write).toBeUndefined()
        expect(() => files.read({ ...file, actor, path: 'other' })).toThrow(ForbiddenException)
        const { buffer, sha256 } = await files.read({ ...file, actor })
        return { buffer, revision: sha256 }
    })
    editor.files.write.mockImplementation(async (scope, runtime: RuntimeCapabilityReader) => {
        const files = runtime.require(ProjectFilesRuntimeCapability)
        const data = { ...file, actor, expectedHash: scope.expectedRevision, buffer: scope.buffer }
        expect(() => files.write({ ...data, projectId: 'other' })).toThrow(ForbiddenException)
        expect(() => files.write({ ...data, actor: { ...actor, userId: 'other' } })).toThrow(ForbiddenException)
        return { revision: (await files.write(data)).sha256 }
    })
    editor.createSession.mockImplementation(async (_, runtime: RuntimeCapabilityReader) => {
        const api = runtime.require(CollaborationRuntimeCapability)
        expect(() => api.createSession({ documentId: 'other', access: 'read' })).toThrow(ForbiddenException)
        const doc = await api.ensureDocument(input.source)
        expect(() => api.createSession({ documentId: doc.id, access: 'write' })).toThrow(ForbiddenException)
        return api.createSession({ documentId: doc.id, access: 'read' })
    })
    await f.invoke(async () => {
        const api = f.registry.require(ContentEditorsRuntimeCapability)
        expect(api.list).toBeUndefined()
        await expect(api.read(input)).resolves.toMatchObject({ revision: 'v1' })
        await expect(api.write({ ...input, buffer: Buffer.alloc(1), expectedRevision: 'v1' })).resolves.toEqual({
            revision: 'v2'
        })
        await expect(api.createSession(input)).resolves.toEqual({ sessionId: 'session' })
        expect(f.registry.has(ContentResourcesRuntimeCapability)).toBe(false)
        expect(f.registry.has(ProjectFilesRuntimeCapability)).toBe(false)
    })
    expect(f.principal).toHaveBeenCalledTimes(3)
    expect(f.session).toHaveBeenCalledTimes(1)
})

it.each([[], [grant(ProjectFilesRuntimeCapability, 'write')]].map((permissions) => ({ permissions })))(
    'honors explicit grants even when the caller could otherwise read the resource ($permissions)',
    async ({ permissions }) => {
        const f = fixture(permissions)
        await f.invoke(() =>
            f.call({ ...file, operation: 'read' }, (runtime) => {
                expect(runtime.has(ProjectFilesRuntimeCapability)).toBe(false)
                expect(runtime.has(ContentEditorsRuntimeCapability)).toBe(false)
            })
        )
    }
)

it('limits legacy callbacks, rejects mismatched projects and closes detached handles on return or unload', async () => {
    const f = fixture(null)
    const read = { ...file, operation: 'read' as const }
    await expect(f.invoke(() => f.call(read, () => null), true)).rejects.toThrow(ForbiddenException)
    await f.invoke(async () => {
        await expect(f.call({ ...read, projectId: 'elsewhere' }, () => null)).rejects.toThrow(ForbiddenException)
        const detached = await f.call(read, (api) => {
            expect(api.has(ActorTokenRuntimeCapability)).toBe(false)
            expect(api.has('platform.files.factory')).toBe(false)
            return api.require(ProjectFilesRuntimeCapability).read
        })
        expect(() => detached({ ...file, actor })).toThrow(ForbiddenException)
        await expect(
            f.call(read, (api) => {
                const handle = api.require(ProjectFilesRuntimeCapability)
                f.revoke()
                expect(() => handle.read({ ...file, actor })).toThrow(ForbiddenException)
                expect(() => api.has(ProjectFilesRuntimeCapability)).toThrow(ForbiddenException)
            })
        ).rejects.toThrow(ForbiddenException)
    })
})

it('rejects a provider replacement during resource authorization before dispatching any file operation', async () => {
    const f = fixture()
    const next = fixture()
    f.resources.authorize.mockImplementationOnce(async () => {
        f.providers.get.mockReturnValue(next.provider)
        return { canWrite: true }
    })
    await expect(f.invoke(() => f.registry.require(ContentEditorsRuntimeCapability).read(input))).rejects.toThrow(
        ForbiddenException
    )
    expect(f.provider.editor.describe).not.toHaveBeenCalled()
    expect(next.provider.editor.describe).not.toHaveBeenCalled()
})

it('keeps simultaneous same-View readers independent and never upgrades a query', async () => {
    const f = fixture()
    const write = { ...file, operation: 'write' as const }
    const read = { ...file, operation: 'read' as const }
    await expect(f.invoke(() => f.call(write, () => null), false, true)).rejects.toThrow(ForbiddenException)
    await f.invoke(() =>
        Promise.all(
            [read, write].map((scope) =>
                f.call(scope, async (runtime) => {
                    const files = runtime.require(ProjectFilesRuntimeCapability)
                    await Promise.resolve()
                    expect(typeof files.write).toBe(scope.operation === 'write' ? 'function' : 'undefined')
                    expect(runtime.require(ProjectFilesRuntimeCapability)).toBe(files)
                })
            )
        )
    )
})

it('limits snapshots to the authorized project even when the View can upload personal files', async () => {
    const f = fixture([grant(WorkspaceFilesRuntimeCapability, 'uploadBuffer', 'deleteFile', 'appData')])
    const uploadBuffer = jest.fn()
    const createScopedApi = jest.fn(() => ({ uploadBuffer, deleteFile: jest.fn(), appData: jest.fn() }))
    const files = new WorkspaceFilesRuntimeCapabilityService({} as never, {} as never, {} as never)
    jest.spyOn(files, 'createScopedApi').mockImplementation(createScopedApi as never)
    f.root.register(WorkspaceFilesRuntimeCapability.id, files)
    await f.invoke(async () => {
        await f.call({ ...file, operation: 'read' }, (api) =>
            expect(api.has(WorkspaceFilesRuntimeCapability)).toBe(false)
        )
        await f.call({ ...file, operation: 'write' }, (api) => {
            const files = api.require(WorkspaceFilesRuntimeCapability)
            const snapshot = {
                ...actor,
                projectId: file.projectId,
                catalog: 'projects' as const,
                scopeId: file.projectId,
                buffer: Buffer.from('snapshot'),
                originalName: 'snapshot.bin'
            }
            expect(files.deleteFile).toBeUndefined()
            expect(files.appData).toBeUndefined()
            expect(() => files.uploadBuffer({ ...snapshot, catalog: 'users', scopeId: actor.userId })).toThrow(
                ForbiddenException
            )
            expect(() => files.uploadBuffer({ ...snapshot, scopeId: 'other' })).toThrow(ForbiddenException)
            files.uploadBuffer(snapshot)
            expect(uploadBuffer).toHaveBeenCalledTimes(1)
            expect(createScopedApi).toHaveBeenCalledTimes(1)
        })
    })
})

it('denies unrelated capabilities for legacy providers and keeps knowledge indexing limited to saves', async () => {
    const f = fixture(null)
    f.root.register(KnowledgebaseRuntimeCapability.id, { list: jest.fn() })
    f.root.register(
        KnowledgebaseDocumentsRuntimeCapability.id,
        new KnowledgebaseDocumentsRuntimeService({} as never, {} as never)
    )
    await f.invoke(async () => {
        await f.call({ ...file, operation: 'read' }, (api) => {
            expect(api.has(KnowledgebaseDocumentsRuntimeCapability)).toBe(false)
            expect(api.has(KnowledgebaseRuntimeCapability)).toBe(false)
        })
        await f.call({ ...file, operation: 'write' }, (api) => {
            expect(api.has(KnowledgebaseRuntimeCapability)).toBe(false)
            const documents = api.require(KnowledgebaseDocumentsRuntimeCapability)
            expect(documents.uploadFile).toBeDefined()
            expect(documents.moveDocument).toBeUndefined()
        })
    })
})

it('rejects project discovery outside this resource before accessing a repository', async () => {
    const f = fixture(null)
    f.root.register(
        ProjectAccessRuntimeCapability.id,
        new ProjectAccessRuntimeService({} as never, {} as never, {} as never)
    )
    await f.invoke(() =>
        f.call({ operation: 'describe', projectId: file.projectId }, (api) => {
            const access = api.require(ProjectAccessRuntimeCapability)
            for (const projectIds of [undefined, [], ['other'], [file.projectId, 'other']]) {
                expect(() => access.listReadable({ actor, projectIds })).toThrow(ForbiddenException)
            }
            expect(() => access.assertEdit({ actor, projectId: 'other' })).toThrow(ForbiddenException)
            expect(() => api.require(ContentEditorsRuntimeCapability).list({ actor, projectId: 'other' })).toThrow(
                ForbiddenException
            )
        })
    )
})

it('requires both collaboration session grants and restricts write notifications to the resource', async () => {
    const f = fixture([grant(CollaborationRuntimeCapability, 'ensureDocument', 'notifyRevision')])
    const { notifyRevision } = f
    await f.invoke(async () => {
        await f.call({ ...file, operation: 'session' }, (api) =>
            expect(api.has(CollaborationRuntimeCapability)).toBe(false)
        )
        await f.call({ ...file, operation: 'write' }, (api) => {
            const collaboration = api.require(CollaborationRuntimeCapability)
            expect(collaboration.ensureDocument).toBeUndefined()
            expect(() => collaboration.notifyRevision!({ ...input.source, resourceId: 'other' })).toThrow(
                ForbiddenException
            )
            collaboration.notifyRevision!(input.source)
            expect(notifyRevision).toHaveBeenCalledTimes(1)
        })
    })
})

it('uses host annotations for delegated methods and preserves other permission filters', () => {
    const id = ProjectFilesRuntimeCapability.id
    const permission = { ...grant({ id }, 'read', 'write'), assistantProjects: true as const }
    const parent = new DefaultRuntimeCapabilityRegistry().register(id, projectFiles())
    const scope = { id, parent, check: jest.fn(), chain: [], permission }
    const bind = jest.fn(() => ({}))
    const registry = new CapabilityBindingRegistry([{ namespace: id, bind }])
    expect(registry.bind({ ...scope, resource: { operation: 'describe' } })).toBeUndefined()
    expect(bind).not.toHaveBeenCalled()
    registry.bind(scope)
    expect(bind).toHaveBeenCalledWith(scope)
    const resource = { ...file, operation: 'read' as const }
    registry.bind({ ...scope, resource })
    expect(bind).toHaveBeenLastCalledWith({ ...scope, resource, permission: { ...permission, operations: ['read'] } })
    expect(permission.operations).toEqual(['read', 'write'])
})

it('does not grant nested identities from a sibling declaration or a substituted method', async () => {
    const f = fixture([grant(ContentResourcesRuntimeCapability, 'identities.directory')])
    await f.invoke(() =>
        f.call({ operation: 'describe' }, (api) => expect(api.has(ContentResourcesRuntimeCapability)).toBe(false))
    )
    const legacy = fixture(null)
    const identities = legacy.root.require(ContentResourcesRuntimeCapability).identities
    const impersonate = jest.spyOn(identities, 'principal')
    await legacy.invoke(() =>
        legacy.call({ operation: 'describe' }, (api) => expect(api.has(ContentResourcesRuntimeCapability)).toBe(false))
    )
    expect(impersonate).not.toHaveBeenCalled()
})

it('rejects a dynamic workspace facade when its registered service has no host declaration', async () => {
    const f = fixture(null)
    const createScopedApi = jest.fn(() => ({ uploadBuffer: jest.fn() }))
    f.root.register(WorkspaceFilesRuntimeCapability.id, { createScopedApi })
    await f.invoke(() =>
        f.call({ ...file, operation: 'write' }, (api) => expect(api.has(WorkspaceFilesRuntimeCapability)).toBe(false))
    )
    expect(createScopedApi).not.toHaveBeenCalled()
})
