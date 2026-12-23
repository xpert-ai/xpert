import { ForbiddenException } from '@nestjs/common'
import {
    ProjectAccessRuntimeCapability,
    ProjectFilesRuntimeCapability,
    ProjectKnowledgeRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    ProjectConfigurationRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import type { CapabilityBinding, CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { bindView, type ViewBinding } from '../../shared/runtime/view-domain-bindings'

function denied(): never {
    throw new ForbiddenException()
}

function actorFor(scope: CapabilityScope, input: object) {
    const { tenantId, organizationId, userId } = scope.chain[0]
    const actor = 'actor' in input && input.actor
    if (
        !tenantId ||
        !userId ||
        !actor ||
        typeof actor !== 'object' ||
        !('tenantId' in actor) ||
        actor.tenantId !== tenantId ||
        !('userId' in actor) ||
        actor.userId !== userId ||
        ('organizationId' in actor ? (actor.organizationId ?? null) : null) !== (organizationId ?? null)
    )
        return denied()
    return Object.freeze({ tenantId, organizationId, userId })
}

// Membership checks may target a different project. Only a resource callback fixes the target.
const access: ViewBinding = {
    entry: true,
    required: true,
    invoke(scope, method, [input], call) {
        if (!input || typeof input !== 'object') return denied()
        const list = method === 'listReadable'
        let request = { ...input }
        if (scope.resource) {
            const ids = 'projectIds' in request && request.projectIds
            const id = list
                ? Array.isArray(ids) && ids.length === 1 && ids[0]
                : 'projectId' in request && request.projectId
            if (typeof id !== 'string' || !id || (scope.resource.projectId && id !== scope.resource.projectId))
                return denied()
            if (list) request = { ...request, projectIds: [id] }
        }
        if (list && scope.permission?.assistantProjects) {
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
}

// Preserve promise rejection for a mismatched actor on the asynchronous ProjectAccess API.
async function checkMembership(scope: CapabilityScope, request: object, call: (value: object) => unknown) {
    return call({ ...request, actor: actorFor(scope, request) })
}

const provisioning: ViewBinding = {
    invoke(scope, _method, [input], call) {
        const host = scope.chain[0].view?.context
        if (!input || typeof input !== 'object' || host?.hostType !== 'agent') return denied()
        const request = { ...input }
        const project = host.runtimeScope?.projectId
        if (
            !('xpertId' in request) ||
            request.xpertId !== host.hostId ||
            !('projectId' in request) ||
            !request.projectId ||
            (project && request.projectId !== project)
        )
            return denied()
        return call({ ...request, xpertId: host.hostId, projectId: project ?? request.projectId })
    }
}

function projectView(kind: 'payload' | 'context'): ViewBinding {
    return {
        retainDeniedWrites: true,
        invoke(scope, _method, [input, ...args], call) {
            if (!input || typeof input !== 'object') return denied()
            const context = kind === 'payload' || scope.resource ? { ...input } : input
            const actor = actorFor(scope, context)
            const host = scope.chain[0].view?.context
            const project = host?.hostType === 'project' ? host.hostId : host?.runtimeScope?.projectId
            const projectId = 'projectId' in context && context.projectId
            if (typeof projectId !== 'string' || (project && projectId !== project)) return denied()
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
    }
}

const projectInput = projectView('payload')
const pipeline = projectView('context')

export function createProjectCapabilityBindings(): CapabilityBinding {
    return {
        namespace: 'platform.project',
        bind(scope) {
            switch (scope.id) {
                case ProjectAccessRuntimeCapability.id:
                    return bindView(scope, access)
                case ProjectProvisioningRuntimeCapability.id:
                    return bindView(scope, provisioning)
                case ProjectFilesRuntimeCapability.id:
                case ProjectKnowledgeRuntimeCapability.id:
                case ProjectConfigurationRuntimeCapability.id:
                    return bindView(scope, projectInput)
                default:
                    return bindView(scope, pipeline)
            }
        }
    }
}
