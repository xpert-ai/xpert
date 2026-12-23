// Snapshot of the pre-migration public View API. Keep independent of the host declarations.
import * as sdk from '@xpert-ai/plugin-sdk'
import { ViewOperations, type PluginViewInvocation } from '@xpert-ai/server-core'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { AssistantMiddlewareAccessService } from '../../xpert/middleware-access/assistant-middleware-access.service'
import { WorkbenchDecisionService } from '../../agent-event/workbench-decision.service'
import { AnalyticsRuntimeService } from '../../../../server/src/analytics/analytics-runtime.service'
import { AnalyticsAuthoringService } from '../../analytics/analytics-authoring.service'
import { AnalyticsDefinitionSharingService } from '../../analytics/analytics-definition-sharing.service'
import { ArtifactUseGrantsRuntime } from '../../artifacts/group-references/artifact-use-grants.runtime'
import { ArtifactLibraryService } from '../../artifacts/library/artifact-library.service'
import { ArtifactDraftsService } from '../../artifacts/drafts/artifact-drafts.service'
import { ArtifactContentRuntimeService } from '../../artifacts/artifact-content-runtime.service'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { AssistantTaskRuntimeService } from '../../xpert-agent-execution/runtime/assistant-task-runtime.service'
import { KnowledgebaseRuntimeService } from '../../knowledgebase/runtime/knowledgebase-runtime.service'
import { KnowledgebaseDocumentsRuntimeService } from '../../knowledgebase/runtime/knowledgebase-documents-runtime.service'
import { KnowledgebaseProvisioningRuntimeService } from '../../knowledgebase/runtime/knowledgebase-provisioning-runtime.service'
import { StructuredGraphRuntimeService } from '../../graphrag/structured-graph-runtime.service'
import { AgentEvolutionRuntimeService } from '../../agent-evolution/application/agent-evolution-runtime.service'
import { EvolutionBaselineService } from '../../agent-evolution/application/evolution-baseline.service'
import { EvolutionChangeService } from '../../agent-evolution/changes/change.service'
import { ContentResourceService } from '../../content-resource/content-resource.service'
import { ContentCatalogService } from '../../content-resource/catalog/content-catalog.service'
import { ConversationResourceService } from '../../content-resource/discovery/conversation-resource.service'
import { ContentIdentityService } from '../../content-resource/content-identity.service'
import { ContentDocumentReferences } from '../../content-resource/documents/document-references.service'
import { ContentEditorsService } from '../../content-resource/content-editors.service'
import { ContentDocumentsRuntimeService } from '../../content-resource/documents/document-runtime.service'
import { ConnectorDocumentsService } from '../../connector/connector-documents.service'
import { CollaborationService } from '../../collaboration/collaboration.service'
import { SandboxJobRuntimeCapabilityService } from '../../sandbox/sandbox-job/sandbox-job-runtime-capability.service'
import { WorkspaceFilesRuntimeCapabilityService } from './workspace-files-runtime-capability.service'
import { FileRuntimeService } from '../../file-understanding/runtime/file-runtime.service'
import { DataSourceRuntimeService } from '../../../../server/src/data-source/data-source-runtime.service'

const cases: {
    key: sdk.RuntimeCapabilityKey<unknown>
    provider: object
    read: string[]
    write: string[]
    entry: boolean
}[] = [
    {
        key: sdk.AssistantMiddlewareAccessRuntimeCapability,
        provider: Object.create(AssistantMiddlewareAccessService.prototype),
        read: ['assertAccess'],
        write: [],
        entry: true
    },
    {
        key: sdk.WorkbenchDecisionCapability,
        provider: Object.create(WorkbenchDecisionService.prototype),
        read: [],
        write: ['submit'],
        entry: false
    },
    {
        key: sdk.AnalyticsRuntimeCapability,
        provider: Object.create(AnalyticsRuntimeService.prototype),
        read: ['list', 'query', 'discover'],
        write: [],
        entry: false
    },
    {
        key: sdk.AnalyticsDefinitionAuthoringCapability,
        provider: Object.assign(Object.create(AnalyticsAuthoringService.prototype), {
            sharing: Object.create(AnalyticsDefinitionSharingService.prototype)
        }),
        read: ['catalog', 'inspect', 'sharing.inspect'],
        write: ['register', 'sharing.authorizeOrganization'],
        entry: false
    },
    {
        key: sdk.ArtifactUseGrantsRuntimeCapability,
        provider: Object.create(ArtifactUseGrantsRuntime.prototype),
        read: ['analysisOptions', 'targets', 'issued'],
        write: ['offer', 'revoke'],
        entry: false
    },
    {
        key: sdk.ArtifactLibraryRuntimeCapability,
        provider: Object.create(ArtifactLibraryService.prototype),
        read: ['open'],
        write: ['add', 'revoke', 'share', 'selectVersion'],
        entry: false
    },
    {
        key: sdk.ArtifactDraftsRuntimeCapability,
        provider: Object.create(ArtifactDraftsService.prototype),
        read: ['get', 'list'],
        write: ['save', 'publish', 'setRecycled'],
        entry: false
    },
    {
        key: sdk.ArtifactContentRuntimeCapability,
        provider: Object.create(ArtifactContentRuntimeService.prototype),
        read: ['read'],
        write: ['write'],
        entry: false
    },
    {
        key: sdk.ArtifactsRuntimeCapability,
        provider: Object.create(ArtifactsService.prototype),
        read: [
            'getArtifact',
            'findArtifactBySource',
            'listArtifactVersions',
            'listArtifacts',
            'getArtifactShare',
            'readArtifactVersion',
            'listArtifactShareRecipients',
            'createSignedPreviewLink'
        ],
        write: [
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
        ],
        entry: false
    },
    {
        key: sdk.AssistantTaskRuntimeCapability,
        provider: Object.create(AssistantTaskRuntimeService.prototype),
        read: [
            'getTaskStatus',
            'listCorrelatedExecutions',
            'listExternalAssistantBindings',
            'getPublishedContext',
            'resolvePublishedAgent',
            'assertExternalAssistantBinding'
        ],
        write: ['cancelTask', 'preparePipelineTask', 'startTask'],
        entry: false
    },
    {
        key: sdk.KnowledgebaseRuntimeCapability,
        provider: Object.create(KnowledgebaseRuntimeService.prototype),
        read: ['list', 'query', 'get', 'getAccess', 'search'],
        write: ['writeChunk', 'deleteChunks'],
        entry: false
    },
    {
        key: sdk.KnowledgebaseDocumentsRuntimeCapability,
        provider: Object.create(KnowledgebaseDocumentsRuntimeService.prototype),
        read: ['getProcessingOptions', 'readText', 'readSource', 'listDocuments', 'getDocumentStatus', 'readImage'],
        write: [
            'createFolder',
            'uploadFile',
            'importArchive',
            'createDocuments',
            'startProcessing',
            'deleteDocuments',
            'moveDocument'
        ],
        entry: false
    },
    {
        key: sdk.KnowledgebaseProvisioningRuntimeCapability,
        provider: Object.create(KnowledgebaseProvisioningRuntimeService.prototype),
        read: [],
        write: ['ensure', 'connectAgent'],
        entry: false
    },
    {
        key: sdk.KnowledgeGraphRuntimeCapability,
        provider: Object.create(StructuredGraphRuntimeService.prototype),
        read: ['status', 'queryEntities', 'readNeighborhood'],
        write: ['publish'],
        entry: false
    },
    {
        key: sdk.EvolutionRuntimeCapability,
        provider: Object.create(AgentEvolutionRuntimeService.prototype),
        read: ['getCapabilityVersion', 'getCapabilityBundle', 'resolveExecutionPlan'],
        write: [],
        entry: false
    },
    {
        key: sdk.EvolutionBaselineRuntimeCapability,
        provider: Object.create(EvolutionBaselineService.prototype),
        read: ['inspect'],
        write: ['publish'],
        entry: false
    },
    {
        key: sdk.EvolutionChangeRuntimeCapability,
        provider: Object.create(EvolutionChangeService.prototype),
        read: ['get', 'list'],
        write: ['prepare', 'decide', 'publish'],
        entry: false
    },
    {
        key: sdk.ContentResourcesRuntimeCapability,
        provider: Object.assign(Object.create(ContentResourceService.prototype), {
            catalog: Object.create(ContentCatalogService.prototype),
            discovery: Object.create(ConversationResourceService.prototype),
            identities: Object.create(ContentIdentityService.prototype)
        }),
        read: [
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
        write: ['catalog.create', 'catalog.mutate', 'catalog.refresh', 'catalog.register'],
        entry: true
    },
    {
        key: sdk.ContentReferencesRuntimeCapability,
        provider: Object.create(ContentDocumentReferences.prototype),
        read: ['list', 'resolve'],
        write: ['upload'],
        entry: false
    },
    {
        key: sdk.ContentEditorsRuntimeCapability,
        provider: Object.create(ContentEditorsService.prototype),
        read: ['list', 'preferences', 'read', 'resolve', 'resolveFile', 'readFile'],
        write: ['setPreference', 'prepare', 'createSession', 'write', 'writeFile'],
        entry: false
    },
    {
        key: sdk.ContentDocumentsRuntimeCapability,
        provider: Object.create(ContentDocumentsRuntimeService.prototype),
        read: ['list', 'get', 'preview', 'history', 'hierarchy', 'comments', 'proposals', 'validateImport'],
        write: ['createChild', 'session', 'update', 'checkpoint', 'register', 'setDeleted', 'move', 'relocate'],
        entry: true
    },
    {
        key: sdk.ConnectorDocumentsRuntimeCapability,
        provider: Object.create(ConnectorDocumentsService.prototype),
        read: ['sources', 'search', 'read'],
        write: [],
        entry: false
    },
    {
        key: sdk.CollaborationRuntimeCapability,
        provider: Object.create(CollaborationService.prototype),
        read: ['getDocument', 'getDocumentState', 'listPresence'],
        write: [
            'ensureDocument',
            'createSession',
            'migrateDocument',
            'notifyRevision',
            'deleteDocument',
            'archiveDocument',
            'applyUpdate'
        ],
        entry: false
    },
    {
        key: sdk.SandboxJobsRuntimeCapability,
        provider: Object.create(SandboxJobRuntimeCapabilityService.prototype),
        read: ['getActionHealth', 'getJob'],
        write: ['cancel'],
        entry: false
    },
    {
        key: sdk.WorkspaceFilesRuntimeCapability,
        provider: Object.create(WorkspaceFilesRuntimeCapabilityService.prototype),
        read: [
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
        write: ['uploadBuffer', 'writeRuntimeBuffer', 'understandFile', 'deleteFile'],
        entry: false
    },
    {
        key: sdk.FileRuntimeCapability,
        provider: Object.create(FileRuntimeService.prototype),
        read: ['resolveFile'],
        write: [],
        entry: false
    },
    {
        key: sdk.DataSourceRuntimeCapability,
        provider: Object.create(DataSourceRuntimeService.prototype),
        read: ['list'],
        write: [],
        entry: false
    }
]
const bindings = hostCapabilityBindings()
const actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
const view: PluginViewInvocation = {
    context: { ...actor, hostType: 'project', hostId: 'project', slots: [] },
    key: 'example',
    features: [],
    operation: ViewOperations.ReadData,
    isDraft: false,
    restricted: false
}
function operations(api?: object) {
    return Object.entries(api ?? {})
        .flatMap(([name, value]) =>
            typeof value === 'function' ? [name] : Object.keys(value).map((child) => name + '.' + child)
        )
        .sort()
}

describe.each(cases)('$key.id View access', ({ key, provider, read, write, entry }) => {
    const parent = new sdk.DefaultRuntimeCapabilityRegistry()
    const all = [...read, ...write].sort()
    parent.register(key.id, provider)
    function exposed(change: Partial<PluginViewInvocation>, requested?: string[]) {
        const permission = requested && { type: 'runtime' as const, capability: key.id, operations: requested }
        return operations(
            bindings.bind({
                id: key.id,
                parent,
                permission,
                chain: [{ ...actor, pluginName: 'example', scopeKey: 'org', view: { ...view, ...change } }],
                check: jest.fn()
            })
        )
    }
    const action = { operation: ViewOperations.ExecuteAction, actionKey: 'example' }
    it('preserves legacy reads, entry access, file downloads and actions', () => {
        const downloads = key === sdk.WorkspaceFilesRuntimeCapability ? ['uploadBuffer', 'writeRuntimeBuffer'] : []
        expect(exposed({})).toEqual([...read].sort())
        expect(exposed({ operation: ViewOperations.ReadEntry })).toEqual(entry ? [...read].sort() : [])
        expect(exposed({ operation: 'file' })).toEqual([...read, ...downloads].sort())
        expect(exposed({ operation: ViewOperations.ExecuteAction })).toEqual([...read].sort())
        expect(exposed(action)).toEqual(all)
        expect(exposed({ ...action, operation: ViewOperations.ExecuteFileAction })).toEqual(all)
        expect(exposed({ ...action, restricted: true })).toEqual([])
    })
    it('exposes each requested operation alone, never by sibling or unknown name', () => {
        expect(exposed(action, [])).toEqual([])
        expect(exposed(action, ['constructor', 'createScopedApi', '__proto__', 'privateHelper'])).toEqual([])
        for (const name of all) {
            expect(exposed(action, [name])).toEqual([name])
            expect(exposed({}, [name])).toEqual(read.includes(name) ? [name] : [])
        }
    })
})

it('does not fall back to raw discovery when an actor cannot be bound', () => {
    const { key, provider } = cases.find((item) => item.key === sdk.ContentResourcesRuntimeCapability)!
    const parent = new sdk.DefaultRuntimeCapabilityRegistry().register(key.id, provider)
    const api = bindings.bind({
        id: key.id,
        parent,
        check: jest.fn(),
        permission: { type: 'runtime', capability: key.id, operations: ['discovery.list'] },
        chain: [{ ...actor, userId: '', pluginName: 'example', scopeKey: 'org', view }]
    })
    expect(api).toBeUndefined()
})

it('resolves a nested operation by stable capability ID across separate SDK key objects', () => {
    const key = { ...sdk.AnalyticsDefinitionAuthoringCapability }
    @sdk.RuntimeCapabilityProvider(key)
    class Authoring {
        readonly sharing = Object.create(AnalyticsDefinitionSharingService.prototype)
    }
    const parent = new sdk.DefaultRuntimeCapabilityRegistry().register(key.id, new Authoring())
    const api = bindings.bind({
        id: key.id,
        parent,
        check: jest.fn(),
        permission: { type: 'runtime', capability: key.id, operations: ['sharing.inspect'] },
        chain: [{ ...actor, pluginName: 'example', scopeKey: 'org', view }]
    })
    expect(operations(api)).toEqual(['sharing.inspect'])
})

it('does not evaluate a substituted discovery getter when binding another operation', () => {
    const key = sdk.ContentResourcesRuntimeCapability
    const get = jest.fn()
    const provider = Object.defineProperty(Object.create(ContentResourceService.prototype), 'discovery', { get })
    const parent = new sdk.DefaultRuntimeCapabilityRegistry().register(key.id, provider)
    const api = bindings.bind({
        id: key.id,
        parent,
        check: jest.fn(),
        permission: { type: 'runtime', capability: key.id, operations: ['authorize'] },
        chain: [{ ...actor, pluginName: 'example', scopeKey: 'org', view }]
    })
    expect(operations(api)).toEqual(['authorize'])
    expect(get).not.toHaveBeenCalled()
})
