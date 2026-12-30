import { dataSourceView } from '@xpert-ai/server-core'
import { contentResourcesView, contentEditorsView } from './content-resource/view-content-bindings'
import { workspaceFilesView } from './shared/runtime/workspace-files-view'
import { knowledgebaseDocumentsView } from './knowledgebase/runtime/knowledgebase-documents-view'
import { collaborationView } from './collaboration/resource-collaboration'
import {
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
    ExecutionReviewRuntimeCapability,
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
    DataSourceRuntimeCapability,
    ViewMiddlewareRuntimeCapability,
    type ViewMiddlewareRuntimeResolver
} from '@xpert-ai/plugin-sdk'
import { viewDomainBindings } from './shared/runtime/view-domain-bindings'
import { checkMiddlewareCaller } from './shared/runtime/view-middleware-lease'
import { CapabilityBindingRegistry } from './shared/runtime/capability-binding-registry'
import { createProjectCapabilityBindings } from './xpert-project/services/project-capability-bindings'
import { CodingToolCatalogBinding } from './model-execution/coding-tool-catalog.binding'
import { executionReviewView } from './agent-evolution/execution-review/execution-review-runtime.binding'

// Assemble trusted host policies at bootstrap. Importing runtime utilities must not initialize domain APIs.
export function hostCapabilityBindings(catalog = new CodingToolCatalogBinding()): CapabilityBindingRegistry {
    return new CapabilityBindingRegistry([
        createProjectCapabilityBindings(),
        ...viewDomainBindings([
            [AssistantMiddlewareAccessRuntimeCapability, { entry: true }],
            [WorkbenchDecisionCapability],
            [AnalyticsRuntimeCapability],
            [AnalyticsDefinitionAuthoringCapability],
            [ArtifactUseGrantsRuntimeCapability],
            [ArtifactLibraryRuntimeCapability],
            [ArtifactDraftsRuntimeCapability],
            [ArtifactContentRuntimeCapability],
            [ArtifactsRuntimeCapability],
            [AssistantTaskRuntimeCapability],
            [KnowledgebaseRuntimeCapability],
            [KnowledgebaseDocumentsRuntimeCapability, knowledgebaseDocumentsView],
            [KnowledgebaseProvisioningRuntimeCapability],
            [KnowledgeGraphRuntimeCapability],
            [EvolutionRuntimeCapability],
            [EvolutionBaselineRuntimeCapability],
            [EvolutionChangeRuntimeCapability],
            [ExecutionReviewRuntimeCapability, executionReviewView],
            [ContentResourcesRuntimeCapability, contentResourcesView],
            [ContentReferencesRuntimeCapability],
            [ContentEditorsRuntimeCapability, contentEditorsView],
            [ContentDocumentsRuntimeCapability, { entry: true }],
            [ConnectorDocumentsRuntimeCapability],
            [CollaborationRuntimeCapability, collaborationView],
            [SandboxJobsRuntimeCapability],
            [WorkspaceFilesRuntimeCapability, workspaceFilesView],
            [FileRuntimeCapability],
            [DataSourceRuntimeCapability, dataSourceView]
        ]),
        catalog,
        {
            // Expose the resolver operation without handing its Nest dependencies to the provider.
            namespace: ViewMiddlewareRuntimeCapability.id,
            bind({ id, parent, chain, permission }) {
                if (
                    (permission && !permission.operations.includes('resolve')) ||
                    chain.length !== 1 ||
                    !chain[0].view?.features.length ||
                    chain[0].view.restricted ||
                    id !== ViewMiddlewareRuntimeCapability.id
                )
                    return undefined
                const resolver = parent.get(ViewMiddlewareRuntimeCapability)
                if (!resolver) return undefined
                return {
                    async resolve(input) {
                        checkMiddlewareCaller(chain)
                        const result = await resolver.resolve(input)
                        checkMiddlewareCaller(chain)
                        return result
                    }
                } satisfies ViewMiddlewareRuntimeResolver
            }
        }
    ])
}
