import { ForbiddenException } from '@nestjs/common'
import { projectPipelinePortfolioInputSchema } from '@xpert-ai/contracts'
import {
    ProjectAccessRuntimeCapability,
    ProjectConfigurationRuntimeCapability,
    ProjectFilesRuntimeCapability,
    ProjectKnowledgeRuntimeCapability,
    ProjectPipelineAnalyticsRuntimeCapability,
    ProjectPipelineCatalogRuntimeCapability,
    ProjectPipelineCommandsRuntimeCapability,
    ProjectPipelineConfigurationRuntimeCapability,
    ProjectPipelineEvidenceRuntimeCapability,
    ProjectPipelinePortfolioRuntimeCapability,
    ProjectPipelineProviderActionsRuntimeCapability,
    ProjectPipelinesRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    ProjectTasksRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import type { CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { ViewBinding, viewBindingsFor, type ViewInvocation } from '../../shared/runtime/view-binding.decorator'
import { trustedViewActor, viewHostProjectId } from '../../shared/runtime/view-identity'
import { assertInteractiveProjectSelection, delegatedProjectId } from './project-view-access-policy'

function denied(): never {
    throw new ForbiddenException()
}

// The host adapts View calls here. Platform services and plugin View providers do not select the policy.
class ProjectViewBindings {
    // Membership may be checked across projects. A resource callback fixes the target.
    @ViewBinding(ProjectAccessRuntimeCapability, { entry: true, required: true })
    static access(...[scope, method, [input], call]: ViewInvocation) {
        if (!input || typeof input !== 'object') return denied()
        const list = method === 'listReadable'
        let request = { ...input }
        // A View with projectDirectory permission may browse the user's
        // readable Project directory across the current conversation Project.
        // The ProjectAccess service still applies tenant, organization, and
        // membership policy. assistantProjects remains the narrower variant
        // that also requires an explicit binding to the current Assistant.
        // Every other operation remains pinned to the resource Project.
        const assistantProjectDirectory = list && scope.permission?.assistantProjects === true
        const projectDirectory = list && scope.permission?.projectDirectory === true
        if (scope.resource && !assistantProjectDirectory && !projectDirectory) {
            const ids = 'projectIds' in request && request.projectIds
            const id = list
                ? Array.isArray(ids) && ids.length === 1 && ids[0]
                : 'projectId' in request && request.projectId
            if (typeof id !== 'string' || !id || (scope.resource.projectId && id !== scope.resource.projectId))
                return denied()
            if (list) request = { ...request, projectIds: [id] }
        }
        const delegated = delegatedProjectId()
        // A project-delegated interactive session may expose a user Project
        // directory only when the View explicitly declares projectDirectory.
        // This keeps the directory read-only and membership-filtered while
        // preserving the delegated Project boundary for every other method.
        const delegatedDirectory = list && projectDirectory
        if (delegated && !delegatedDirectory) {
            if (list) {
                const ids = 'projectIds' in request ? request.projectIds : undefined
                const include = ids === undefined || (Array.isArray(ids) && ids.includes(delegated))
                request = { ...request, projectIds: include ? [delegated] : [] }
            } else if (!('projectId' in request) || request.projectId !== delegated) return denied()
        }
        if (list && assistantProjectDirectory) {
            const context = scope.chain[0].view?.context
            if (context?.hostType !== 'agent') return denied()
            const filter = 'filter' in request && request.filter
            request = {
                ...request,
                filter: { ...(filter && typeof filter === 'object' ? filter : {}), assistantId: context.hostId }
            }
        }
        return checkMembership(scope, request, call)
    }

    // The service revalidates every selected project against the plugin and live membership in one snapshot.
    @ViewBinding(ProjectPipelinePortfolioRuntimeCapability)
    static portfolio(...[scope, _method, [supplied, input], call]: ViewInvocation) {
        if (scope.resource || scope.permission?.assistantProjects) return denied()
        const actor = trustedViewActor(scope, supplied)
        const selection = projectPipelinePortfolioInputSchema.parse(input)
        assertInteractiveProjectSelection(scope, selection.projectIds)
        return call(actor, selection)
    }

    @ViewBinding(ProjectProvisioningRuntimeCapability)
    static provisioning(...[scope, _method, [input], call]: ViewInvocation) {
        const host = scope.chain[0].view?.context
        if (!input || typeof input !== 'object' || host?.hostType !== 'agent') return denied()
        const request = { ...input }
        const project = viewHostProjectId(scope)
        const delegated = delegatedProjectId()
        if (
            !('xpertId' in request) ||
            request.xpertId !== host.hostId ||
            !('projectId' in request) ||
            !request.projectId ||
            (project && request.projectId !== project) ||
            (delegated && request.projectId !== delegated)
        )
            return denied()
        return call({ ...request, xpertId: host.hostId, projectId: project ?? request.projectId })
    }

    @ViewBinding(
        [ProjectFilesRuntimeCapability, ProjectKnowledgeRuntimeCapability, ProjectConfigurationRuntimeCapability],
        {
            retainDeniedWrites: true
        }
    )
    static payload(...args: ViewInvocation) {
        return bindProject('payload', ...args)
    }

    @ViewBinding(
        [
            ProjectPipelineAnalyticsRuntimeCapability,
            ProjectPipelineCatalogRuntimeCapability,
            ProjectPipelineCommandsRuntimeCapability,
            ProjectPipelineConfigurationRuntimeCapability,
            ProjectPipelineEvidenceRuntimeCapability,
            ProjectPipelineProviderActionsRuntimeCapability,
            ProjectPipelinesRuntimeCapability,
            ProjectTasksRuntimeCapability
        ],
        { retainDeniedWrites: true }
    )
    static context(...args: ViewInvocation) {
        return bindProject('context', ...args)
    }
}

export function createProjectCapabilityBindings() {
    return viewBindingsFor('platform.project', ProjectViewBindings)
}

// Preserve promise rejection for a mismatched actor on the asynchronous ProjectAccess API.
async function checkMembership(scope: CapabilityScope, request: object, call: (value: object) => unknown) {
    return call({ ...request, actor: trustedViewActor(scope, 'actor' in request && request.actor) })
}

function bindProject(kind: 'payload' | 'context', ...[scope, _method, [input, ...args], call]: ViewInvocation) {
    if (!input || typeof input !== 'object') return denied()
    const context = kind === 'payload' || scope.resource ? { ...input } : input
    const actor = trustedViewActor(scope, 'actor' in context && context.actor)
    const project = viewHostProjectId(scope)
    const delegated = delegatedProjectId()
    const projectId = 'projectId' in context && context.projectId
    if (typeof projectId !== 'string' || (project && projectId !== project) || (delegated && projectId !== delegated))
        return denied()
    if (scope.resource) {
        const resource = scope.resource
        if (
            !('path' in resource) ||
            projectId !== resource.projectId ||
            !('path' in context) ||
            context.path !== resource.path
        )
            return denied()
        return call({ ...context, actor, projectId })
    }
    // Pipelines and tasks receive only trusted context. File, knowledge and configuration inputs also carry data.
    return call(kind === 'payload' ? { ...context, actor, projectId } : { actor, projectId }, ...args)
}
