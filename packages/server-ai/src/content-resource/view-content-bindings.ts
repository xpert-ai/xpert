import type { ViewBinding } from '../shared/runtime/view-domain-bindings'
import { ForbiddenException } from '@nestjs/common'
import type { CapabilityScope, ResourceScope } from '../shared/runtime/capability-binding-registry'
import { boundOperations } from '../shared/runtime/view-middleware-lease'
import {
    ContentResourcesRuntimeCapability,
    ContentEditorsRuntimeCapability,
    ProjectAccessRuntimeCapability,
    type ContentEditorsApi,
    type ConversationResourcesApi
} from '@xpert-ai/plugin-sdk'

function bindDiscovery(scope: CapabilityScope, discovery?: ConversationResourcesApi) {
    const { view, tenantId, organizationId, userId } = scope.chain[0]
    if (!view || !tenantId || !organizationId || !userId || !discovery) return undefined
    const { hostType, hostId, runtimeScope } = view.context
    const current = hostType === 'project' ? hostId : runtimeScope?.projectId
    const actor = { tenantId, organizationId, userId }
    const list: ConversationResourcesApi['list'] = async (input, query) => {
        const { projectId, assistantId, conversationId } = input
        if (
            !projectId ||
            input.actor?.tenantId !== tenantId ||
            input.actor.organizationId !== organizationId ||
            input.actor.userId !== userId ||
            (assistantId && (hostType !== 'agent' || assistantId !== hostId)) ||
            (conversationId && conversationId !== runtimeScope?.conversationId)
        )
            throw new ForbiddenException()
        const filter = scope.permission?.resourceType ? { ...query, typeId: scope.permission.resourceType } : query
        if (projectId !== current) {
            if (hostType !== 'agent' || (!scope.permission?.assistantProjects && !!scope.permission) || conversationId)
                throw new ForbiddenException()
            const access = scope.parent.require(ProjectAccessRuntimeCapability)
            const target = await access.assertAssistant({ actor, projectId, assistantId: hostId })
            scope.check()
            if (target?.projectId !== projectId || target.archived) throw new ForbiddenException()
            return discovery.list({ actor, projectId }, filter)
        }
        return discovery.list(
            { actor, projectId, conversationId, ...(hostType === 'agent' ? { assistantId: hostId } : {}) },
            filter
        )
    }
    return boundOperations(scope.check)(list)
}

function resourceEditors(editors: ContentEditorsApi, scope: ResourceScope): Pick<ContentEditorsApi, 'list'> {
    return {
        list(input) {
            const request = { ...input }
            if (request.projectId !== scope.projectId) throw new ForbiddenException()
            return editors.list(request)
        }
    }
}

export const contentResourcesView: ViewBinding = {
    entry: true,
    adapt(scope) {
        const source = scope.parent.get(ContentResourcesRuntimeCapability)
        if (!source) return
        const list = bindDiscovery(scope, Object.getOwnPropertyDescriptor(source, 'discovery')?.value)
        return { source, guarded: { 'discovery.list': list } }
    }
}

export const contentEditorsView: ViewBinding = {
    adapt(scope) {
        const editors = scope.parent.get(ContentEditorsRuntimeCapability)
        if (!editors) return
        return { source: scope.resource ? resourceEditors(editors, scope.resource) : editors }
    }
}
