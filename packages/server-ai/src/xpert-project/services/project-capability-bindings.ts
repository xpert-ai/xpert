import { ForbiddenException } from '@nestjs/common'
import type { PluginCallerChain } from '@xpert-ai/server-core'
import {
    ProjectAccessRuntimeCapability,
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
    const bound = inheritCapabilityMethods(service, bind(scope.chain))
    return bindCapabilityMethods(scope, bound) ?? denied()
}

// All other View-enabled project APIs receive the same trusted pipeline context.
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
    return { projectId: input.projectId, actor: { tenantId, organizationId, userId } }
}

export function createProjectCapabilityBindings(): CapabilityBinding {
    return {
        namespace: 'platform.project',
        bind(scope) {
            if (scope.id === ProjectAccessRuntimeCapability.id) return bindAccess(scope)
            const service = scope.parent.get(scope.id)
            if (!service || typeof service !== 'object') return undefined
            return bindCapabilityMethods(
                scope,
                service,
                scope.mode === 'view'
                    ? ([context, ...args]) => [pipelineContext(context, scope.chain), ...args]
                    : undefined
            )
        }
    }
}
