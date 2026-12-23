import { ForbiddenException } from '@nestjs/common'
import { ViewOperations, type PluginCallerChain } from '@xpert-ai/server-core'
import {
    ProjectAccessRuntimeCapability,
    ProjectFilesRuntimeCapability,
    ProjectKnowledgeRuntimeCapability,
    ProjectProvisioningRuntimeCapability,
    ProjectConfigurationRuntimeCapability,
    type ProjectPipelineContext,
    type ProjectAccessApi
} from '@xpert-ai/plugin-sdk'
import { type CapabilityBinding, type CapabilityScope } from '../../shared/runtime/capability-binding-registry'
import { bindCapabilityMethods, inheritCapabilityMethods } from '../../shared/runtime/capability-method'

type BindAccess = (scope: PluginCallerChain) => ProjectAccessApi
const bindings = new WeakMap<object, BindAccess>()

export function registerAccessBinding(provider: ProjectAccessApi, bind: BindAccess) {
    bindings.set(provider, bind)
}

function denied(): never {
    throw new ForbiddenException()
}

function bindAccess(scope: CapabilityScope) {
    const service = scope.parent.get(ProjectAccessRuntimeCapability)
    const bind = service && bindings.get(service)
    if (!service || !bind) return denied()
    const { view } = scope.chain[0]
    const access = bind(scope.chain)
    const restrictProject = ([value]: unknown[], method: string) => {
        if (!value || typeof value !== 'object') return denied()
        const input = { ...value }
        const ids = 'projectIds' in input ? input.projectIds : undefined
        const id =
            method === 'listReadable'
                ? Array.isArray(ids) && ids.length === 1 && ids[0]
                : 'projectId' in input && input.projectId
        if (typeof id !== 'string' || !id || (scope.resource?.projectId && id !== scope.resource.projectId))
            return denied()
        return [method === 'listReadable' ? { ...input, projectIds: [id] } : input]
    }
    let api = access
    if (scope.permission?.assistantProjects && view) {
        const { hostId, hostType } = view.context
        const list = access.listReadable
        api = {
            ...access,
            listReadable: (input: Parameters<ProjectAccessApi['listReadable']>[0]) =>
                hostType === 'agent' ? list({ ...input, filter: { ...input.filter, assistantId: hostId } }) : denied()
        }
    }
    return bindCapabilityMethods(
        scope,
        inheritCapabilityMethods(service, api),
        scope.resource ? restrictProject : undefined
    )
}

// Pipeline operations take an actor and project only. File/configuration APIs additionally need their own payload.
function pipelineContext(input: unknown, chain: PluginCallerChain): ProjectPipelineContext {
    const { tenantId, organizationId, userId } = chain[chain.length - 1]
    if (
        !tenantId ||
        !userId ||
        !input ||
        typeof input !== 'object' ||
        !('projectId' in input) ||
        typeof input.projectId !== 'string' ||
        !('actor' in input)
    )
        return denied()
    const { actor } = input
    if (
        !actor ||
        typeof actor !== 'object' ||
        !('userId' in actor) ||
        actor.userId !== userId ||
        !('tenantId' in actor) ||
        actor.tenantId !== tenantId ||
        ('organizationId' in actor ? (actor.organizationId ?? null) : null) !== (organizationId ?? null)
    )
        return denied()
    const host = chain[chain.length - 1].view?.context
    const projectId = host?.hostType === 'project' ? host.hostId : host?.runtimeScope?.projectId
    if (projectId && projectId !== input.projectId) return denied()
    return { projectId: input.projectId, actor: { tenantId, organizationId, userId } }
}

export function createProjectCapabilityBindings(): CapabilityBinding {
    return {
        namespace: 'platform.project',
        bind(scope) {
            const { view } = scope.chain[0]
            if (!view || view.restricted || scope.chain.length !== 1) return undefined
            if (scope.id === ProjectAccessRuntimeCapability.id) return bindAccess(scope)
            if (view.operation === ViewOperations.ReadEntry) return undefined
            const service = scope.parent.get(scope.id)
            if (!service || typeof service !== 'object') return undefined
            return bindCapabilityMethods(
                scope,
                service,
                ([context, ...args]) => {
                    if (scope.id === ProjectProvisioningRuntimeCapability.id) {
                        if (!context || typeof context !== 'object') return denied()
                        const { hostId, hostType, runtimeScope } = view.context
                        const project = hostType === 'project' ? hostId : runtimeScope?.projectId
                        if (
                            !('xpertId' in context) ||
                            hostType !== 'agent' ||
                            context.xpertId !== hostId ||
                            !('projectId' in context) ||
                            !context.projectId ||
                            (project && context.projectId !== project)
                        )
                            return denied()
                        return [{ ...context, xpertId: hostId, projectId: project ?? context.projectId }]
                    }
                    if (scope.resource) {
                        const { resource } = scope
                        if (!('path' in resource) || !context || typeof context !== 'object') return denied()
                        const input = { ...context }
                        const trusted = pipelineContext(input, scope.chain)
                        if (
                            trusted.projectId !== resource.projectId ||
                            !('path' in input) ||
                            input.path !== resource.path
                        )
                            return denied()
                        return [{ ...input, ...trusted }]
                    }
                    const trusted = pipelineContext(context, scope.chain)
                    if (
                        scope.id === ProjectFilesRuntimeCapability.id ||
                        scope.id === ProjectKnowledgeRuntimeCapability.id ||
                        scope.id === ProjectConfigurationRuntimeCapability.id
                    ) {
                        if (!context || typeof context !== 'object') return denied()
                        return [{ ...context, ...trusted }, ...args]
                    }
                    return [trusted, ...args]
                },
                (_, access) =>
                    access === 'read' ||
                    (!!view.actionKey &&
                        (view.operation === ViewOperations.ExecuteAction ||
                            view.operation === ViewOperations.ExecuteFileAction))
            )
        }
    }
}
