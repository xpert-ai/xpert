import { ForbiddenException } from '@nestjs/common'
import { ViewOperations } from '@xpert-ai/server-core'
import {
    type RuntimeCapabilityKey,
    AssistantMiddlewareAccessRuntimeCapability,
    WorkbenchDecisionCapability,
    AnalyticsRuntimeCapability,
    AnalyticsDefinitionAuthoringCapability,
    ArtifactUseGrantsRuntimeCapability,
    ArtifactLibraryRuntimeCapability,
    ArtifactDraftsRuntimeCapability,
    ArtifactContentRuntimeCapability,
    ArtifactsRuntimeCapability,
    AssistantTaskRuntimeCapability,
    KnowledgebaseRuntimeCapability,
    KnowledgebaseDocumentsRuntimeCapability,
    KnowledgebaseProvisioningRuntimeCapability,
    KnowledgeGraphRuntimeCapability,
    EvolutionRuntimeCapability,
    EvolutionBaselineRuntimeCapability,
    EvolutionChangeRuntimeCapability,
    ContentResourcesRuntimeCapability,
    ContentReferencesRuntimeCapability,
    ContentEditorsRuntimeCapability,
    ContentDocumentsRuntimeCapability,
    ConnectorDocumentsRuntimeCapability,
    CollaborationRuntimeCapability,
    SandboxJobsRuntimeCapability,
    WorkspaceFilesRuntimeCapability,
    FileRuntimeCapability,
    DataSourceRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import type { CapabilityBinding, CapabilityScope } from './capability-binding-registry'
import { boundOperations } from './view-middleware-lease'
import { bindDiscovery, resourceEditors } from './view-content-bindings'
import { resourceSnapshot } from './workspace-files-runtime-scope'
import { resourceCollaboration } from '../../collaboration/resource-collaboration'
import type { CollaborationService } from '../../collaboration/collaboration.service'
import type { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { viewDatabase } from './view-database'

type Operation<T> = {
    [K in keyof T & string]-?: NonNullable<T[K]> extends (...args: never[]) => unknown
        ? K
        : NonNullable<T[K]> extends object
          ? `${K}.${keyof NonNullable<T[K]> & string}`
          : never
}[keyof T & string]
function surface<T>(key: RuntimeCapabilityKey<T>, read: Operation<T>[], write: Operation<T>[] = []) {
    return [key.id, { read, write }] as const
}

// The host owns the public method surface. Requests can only narrow it, never export a Nest instance.
const surfaces = new Map<string, { read: readonly string[]; write: readonly string[] }>([
    surface(AssistantMiddlewareAccessRuntimeCapability, ['assertAccess']),
    surface(WorkbenchDecisionCapability, [], ['submit']),
    surface(AnalyticsRuntimeCapability, ['list', 'query', 'discover']),
    surface(
        AnalyticsDefinitionAuthoringCapability,
        ['catalog', 'inspect', 'sharing.inspect'],
        ['register', 'sharing.authorizeOrganization']
    ),
    surface(ArtifactUseGrantsRuntimeCapability, ['analysisOptions', 'targets', 'issued'], ['offer', 'revoke']),
    surface(ArtifactLibraryRuntimeCapability, ['open'], ['add', 'revoke', 'share', 'selectVersion']),
    surface(ArtifactDraftsRuntimeCapability, ['get', 'list'], ['save', 'publish', 'setRecycled']),
    surface(ArtifactContentRuntimeCapability, ['read'], ['write']),
    surface(
        ArtifactsRuntimeCapability,
        [
            'getArtifact',
            'findArtifactBySource',
            'listArtifactVersions',
            'listArtifacts',
            'getArtifactShare',
            'readArtifactVersion',
            'listArtifactShareRecipients',
            'createSignedPreviewLink'
        ],
        [
            'createArtifact',
            'createArtifactVersion',
            'createArtifactLink',
            'ensureArtifactVersion',
            'ensureArtifactShare',
            'updateArtifactLinkAccess',
            'revokeArtifactShare',
            'revokeArtifactLink',
            'archiveArtifact',
            'deleteArtifact'
        ]
    ),
    surface(
        AssistantTaskRuntimeCapability,
        [
            'getTaskStatus',
            'listCorrelatedExecutions',
            'listExternalAssistantBindings',
            'getPublishedContext',
            'resolvePublishedAgent',
            'assertExternalAssistantBinding'
        ],
        ['cancelTask', 'preparePipelineTask', 'startTask']
    ),
    surface(
        KnowledgebaseRuntimeCapability,
        ['list', 'query', 'get', 'getAccess', 'search'],
        ['writeChunk', 'deleteChunks']
    ),
    surface(
        KnowledgebaseDocumentsRuntimeCapability,
        ['getProcessingOptions', 'readText', 'readSource', 'listDocuments', 'getDocumentStatus', 'readImage'],
        [
            'createFolder',
            'uploadFile',
            'importArchive',
            'createDocuments',
            'startProcessing',
            'deleteDocuments',
            'moveDocument'
        ]
    ),
    surface(KnowledgebaseProvisioningRuntimeCapability, [], ['ensure', 'connectAgent']),
    surface(KnowledgeGraphRuntimeCapability, ['status', 'queryEntities', 'readNeighborhood'], ['publish']),
    surface(EvolutionRuntimeCapability, ['getCapabilityVersion', 'getCapabilityBundle', 'resolveExecutionPlan']),
    surface(EvolutionBaselineRuntimeCapability, ['inspect'], ['publish']),
    surface(EvolutionChangeRuntimeCapability, ['get', 'list'], ['prepare', 'decide', 'publish']),
    surface(
        ContentResourcesRuntimeCapability,
        [
            'authorize',
            'identities.principal',
            'identities.directory',
            'catalog.coverage',
            'catalog.get',
            'catalog.list',
            'catalog.types',
            'catalog.projectText',
            'discovery.list'
        ],
        ['catalog.create', 'catalog.mutate', 'catalog.refresh', 'catalog.register']
    ),
    surface(ContentReferencesRuntimeCapability, ['list', 'resolve'], ['upload']),
    surface(
        ContentEditorsRuntimeCapability,
        ['list', 'preferences', 'read', 'resolve', 'resolveFile', 'readFile'],
        ['setPreference', 'prepare', 'createSession', 'write', 'writeFile']
    ),
    surface(
        ContentDocumentsRuntimeCapability,
        ['list', 'get', 'preview', 'history', 'hierarchy', 'comments', 'proposals', 'validateImport'],
        ['createChild', 'session', 'update', 'checkpoint', 'register', 'setDeleted', 'move', 'relocate']
    ),
    surface(ConnectorDocumentsRuntimeCapability, ['sources', 'search', 'read']),
    surface(
        CollaborationRuntimeCapability,
        ['getDocument', 'getDocumentState', 'listPresence'],
        [
            'ensureDocument',
            'createSession',
            'migrateDocument',
            'notifyRevision',
            'deleteDocument',
            'archiveDocument',
            'applyUpdate'
        ]
    ),
    surface(SandboxJobsRuntimeCapability, ['getActionHealth', 'getJob'], ['cancel']),
    surface(
        WorkspaceFilesRuntimeCapability,
        [
            'resolveFile',
            'readBuffer',
            'readRuntimeBuffer',
            'resolveRuntimeReference',
            'getUnderstandingStatus',
            'listUnderstandingChunks',
            'searchUnderstandingChunks',
            'validateUnderstandingReferences',
            'appData'
        ],
        ['uploadBuffer', 'writeRuntimeBuffer', 'understandFile', 'deleteFile']
    ),
    surface(FileRuntimeCapability, ['resolveFile']),
    surface(DataSourceRuntimeCapability, ['list'])
])

// Derive file and collaboration defaults from the authorized host. The raw binding method is never exported.
function viewSource({ id, parent, chain, resource, permission }: CapabilityScope): object | undefined {
    const { userId, tenantId, organizationId, view } = chain[0]
    const context = view?.context
    if (!context) return undefined
    const projectId =
        resource?.projectId ?? (context.hostType === 'project' ? context.hostId : context.runtimeScope?.projectId)
    const defaults = {
        userId,
        tenantId,
        organizationId,
        projectId,
        workspaceId: projectId ? null : context.workspaceId,
        xpertId: context.hostType === 'agent' ? context.hostId : undefined,
        conversationId: context.runtimeScope?.conversationId
    }
    if (id === CollaborationRuntimeCapability.id) {
        const api = parent.get<CollaborationService>(id)?.createScopedApi(defaults)
        return api && resource ? resourceCollaboration(api, resource, permission?.operations ?? []) : api
    }
    if (id === WorkspaceFilesRuntimeCapability.id) {
        const service = parent.get<WorkspaceFilesRuntimeCapabilityService>(id)
        const files = context.runtimeScope?.workspaceFiles
        const api = service?.createScopedApi({
            ...defaults,
            catalog: files?.catalog,
            scopeId: files?.scopeId,
            isolateByUser: files?.isolateByUser
        })
        return api && resource ? resourceSnapshot(api, resource) : api
    }
    if (resource && id === ContentEditorsRuntimeCapability.id) {
        const editors = parent.get(ContentEditorsRuntimeCapability)
        return editors?.list && resourceEditors(editors, resource)
    }
    return parent.get<object>(id)
}

function bind(scope: CapabilityScope) {
    const { view, tenantId, organizationId, userId } = scope.chain[0]
    const surface = surfaces.get(scope.id)
    if (!surface || !view || view.restricted || scope.chain.length !== 1) return undefined
    const action =
        !!view.actionKey &&
        (view.operation === ViewOperations.ExecuteAction || view.operation === ViewOperations.ExecuteFileAction)
    const download = view.operation === 'file'
    if (
        view.operation === ViewOperations.ReadEntry &&
        scope.id !== AssistantMiddlewareAccessRuntimeCapability.id &&
        scope.id !== ContentDocumentsRuntimeCapability.id &&
        scope.id !== ContentResourcesRuntimeCapability.id
    )
        return undefined
    const source = viewSource(scope)
    if (!source) return undefined
    const allows = (method: string) => !scope.permission || scope.permission.operations.includes(method)
    if (scope.id === DataSourceRuntimeCapability.id) {
        const db = viewDatabase(scope)
        if (db && allows('open')) return allows('list') ? db : { open: db.open }
        if (!allows('list')) return undefined
    }
    const context = view.context
    // Domain services also handle workers with explicit actors. Never let a View borrow one.
    function checkActor(value: unknown) {
        if (!value || typeof value !== 'object') return
        if ('actor' in value) checkIdentity(value.actor)
        checkIdentity(value)
    }
    function checkIdentity(actor: unknown) {
        if (!actor || typeof actor !== 'object') return

        if (
            ('tenantId' in actor && actor.tenantId != null && actor.tenantId !== tenantId) ||
            ('organizationId' in actor && actor.organizationId != null && actor.organizationId !== organizationId) ||
            ('userId' in actor && actor.userId != null && actor.userId !== userId)
        )
            throw new ForbiddenException()
        const project = context.hostType === 'project' ? context.hostId : context.runtimeScope?.projectId
        if (project && 'projectId' in actor && actor.projectId && actor.projectId !== project)
            throw new ForbiddenException()
        if (
            'workspaceId' in actor &&
            actor.workspaceId &&
            context.workspaceId &&
            actor.workspaceId !== context.workspaceId
        )
            throw new ForbiddenException()
        if (context.hostType === 'agent' && 'xpertId' in actor && actor.xpertId && actor.xpertId !== context.hostId)
            throw new ForbiddenException()
    }
    const guard = boundOperations(scope.check)

    const api: Record<string, unknown> = {}
    const groups: Record<string, Record<string, unknown>> = {}
    const methods = action ? [...surface.read, ...surface.write] : [...surface.read]
    // Download handlers may materialize an export in the authorized workspace.
    if (download && scope.id === WorkspaceFilesRuntimeCapability.id) methods.push('uploadBuffer', 'writeRuntimeBuffer')
    for (const path of methods) {
        if (!allows(path)) continue
        const [first, second] = path.split('.')
        const receiver = second ? Reflect.get(source, first) : source
        const name = second ?? first
        if (!receiver) continue
        const method: unknown = Reflect.get(receiver, name)
        if (typeof method !== 'function') continue
        const target = second ? (groups[first] ??= {}) : api
        if (scope.id === WorkspaceFilesRuntimeCapability.id && path === 'appData') {
            target[name] = guard(
                (options: { pluginName: string; projectId?: string; requireUserIsolation?: boolean }) => {
                    const caller = scope.chain[0]
                    if (!options) throw new ForbiddenException()
                    const { pluginName, projectId, requireUserIsolation } = options
                    if (
                        pluginName !== caller.pluginName ||
                        (projectId &&
                            projectId !==
                                (context.hostType === 'project' ? context.hostId : context.runtimeScope?.projectId))
                    )
                        throw new ForbiddenException()
                    const storage = (
                        source as ReturnType<WorkspaceFilesRuntimeCapabilityService['createScopedApi']>
                    ).appData({
                        pluginName: caller.pluginName,
                        projectId,
                        requireUserIsolation
                    })
                    return Object.freeze({
                        read: storage.read.bind(storage),
                        list: storage.list.bind(storage),
                        ...(action
                            ? {
                                  write: storage.write.bind(storage),
                                  remove: storage.remove.bind(storage),
                                  mkdir: storage.mkdir.bind(storage),
                                  withLock: storage.withLock.bind(storage)
                              }
                            : {})
                    })
                }
            )
            continue
        }
        if (scope.id === ContentResourcesRuntimeCapability.id && path === 'discovery.list') {
            target[name] = bindDiscovery(scope, receiver)
            continue
        }
        target[name] = guard((...args: unknown[]) => {
            checkActor(args[0])
            // Only direct Views can switch to the authenticated user's volume for exports.
            const input = args[0]
            if (
                !scope.resource &&
                scope.id === WorkspaceFilesRuntimeCapability.id &&
                input &&
                typeof input === 'object' &&
                'catalog' in input &&
                input.catalog === 'users'
            ) {
                if (!userId || !('userId' in input) || input.userId !== userId) throw new ForbiddenException()
                const files = scope.parent
                    .require<WorkspaceFilesRuntimeCapabilityService>(scope.id)
                    .createScopedApi({ tenantId, organizationId, userId, catalog: 'users', scopeId: userId })
                return Reflect.apply(Reflect.get(files, name), files, args)
            }
            return Reflect.apply(method, receiver, args)
        })
    }
    for (const [key, group] of Object.entries(groups)) api[key] = Object.freeze(group)
    return Object.keys(api).length ? api : undefined
}

const ids = [...surfaces.keys()]
export const viewDomainBindings: CapabilityBinding[] = ids
    .filter((id) => !ids.some((parent) => id.startsWith(parent + '.')))
    .map((namespace) => ({ namespace, bind }))
