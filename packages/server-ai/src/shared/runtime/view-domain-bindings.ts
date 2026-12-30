import { ForbiddenException } from '@nestjs/common'
import { ViewOperations } from '@xpert-ai/server-core'
import { KnowledgebaseDocumentsRuntimeCapability, type RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import { projectViewRead } from '../../xpert-project/services/project-view-read-access'
import type { CapabilityBinding, CapabilityScope } from './capability-binding-registry'
import { RuntimeCapabilityAuthorizer } from './runtime-capability-authorizer'
import { viewHostProjectId } from './view-identity'
import { boundOperations } from './view-middleware-lease'

export function viewDefaults(scope: CapabilityScope) {
    const { chain, resource } = scope
    const { userId, tenantId, organizationId, view } = chain[0]
    const context = view?.context
    if (!context) return undefined
    const projectId = resource?.projectId ?? viewHostProjectId(scope)
    return {
        userId,
        tenantId,
        organizationId,
        projectId,
        workspaceId: projectId ? null : context.workspaceId,
        xpertId: context.hostType === 'agent' ? context.hostId : undefined,
        conversationId: context.runtimeScope?.conversationId
    }
}

// Guarded operations enforce their own scope, including cross-project discovery and database transactions.
type ViewSource = { source?: object; guarded?: object }

export interface ViewBinding {
    entry?: boolean
    required?: boolean
    /** Allow this exact capability to be assembled by View middleware callbacks. */
    middleware?: boolean
    /** Some SDKs expose write methods on a readable API but reject calls to them. */
    retainDeniedWrites?: boolean
    /** Domain-specific argument binding runs inside the same lease as ordinary calls. */
    invoke?(scope: CapabilityScope, method: string, args: unknown[], call: (...args: unknown[]) => unknown): unknown
    download?: readonly string[]
    adapt?(scope: CapabilityScope, action: boolean): ViewSource | undefined
}

export function viewDomainBindings(entries: [RuntimeCapabilityKey<unknown>, ViewBinding?][]): CapabilityBinding[] {
    const domains = new Map(
        entries.map(([key, options]) => [key.id, { ...options, download: options?.download?.slice() }])
    )
    const ids = [...domains.keys()]
    // Nested SDK keys share a namespace, but every provider needs an exact registration.
    function bind(scope: CapabilityScope) {
        const domain = domains.get(scope.id)
        return domain && bindView(scope, domain)
    }
    return ids
        .filter((id) => !ids.some((parent) => id.startsWith(parent + '.')))
        .map((namespace) => {
            const middleware = ids.filter((id) => owns(namespace, id) && domains.get(id)?.middleware)
            return { namespace, ...(middleware.length ? { middleware } : {}), bind }
        })
}

function owns(namespace: string, id: string) {
    return id === namespace || id.startsWith(namespace + '.')
}

// The registered provider checks the project-to-document link. Never allow a visitor to enumerate
// a knowledgebase, read source bytes via a capability, or reuse a handle outside this project read.
function allowsPreviewStatus(scope: CapabilityScope) {
    const { view } = scope.chain[0]
    const projectId = view?.context.hostState?.publicProjectId
    return (
        view?.previewViewKey &&
        !view.isDraft &&
        !view.actionKey &&
        !scope.middleware &&
        !scope.resource &&
        (view.operation === 'file' || view.operation === ViewOperations.ReadData) &&
        view.context.hostType === 'agent' &&
        view.context.hostState?.publicWorkbenchOnly === true &&
        typeof projectId === 'string' &&
        !!projectId &&
        scope.id === KnowledgebaseDocumentsRuntimeCapability.id &&
        scope.permission?.operations.includes('getDocumentStatus') &&
        projectViewRead(projectId, view.previewViewKey)?.assistantId === view.context.hostId
    )
}

export function bindView(scope: CapabilityScope, domain: ViewBinding) {
    const { view, tenantId, organizationId, userId } = scope.chain[0]
    if (
        !view?.context ||
        (view.restricted && !allowsPreviewStatus(scope)) ||
        scope.chain.length !== 1 ||
        (view.operation === ViewOperations.ReadEntry && !domain.entry)
    )
        return
    const provider = scope.parent.get<object>(scope.id)
    // Resource callbacks carry the resource provider's narrowed grant, not the outer plugin's grant.
    const grants = scope.permission ? [scope.permission] : scope.chain[0].runtimePermissions
    const authorizer = provider && RuntimeCapabilityAuthorizer.forProvider(scope.chain[0], provider, scope.id, grants)
    if (!authorizer) {
        if (domain.required) throw new ForbiddenException()
        return
    }
    const action =
        !!view.actionKey &&
        (view.operation === ViewOperations.ExecuteAction || view.operation === ViewOperations.ExecuteFileAction)
    const allowed = [...authorizer.methods()].filter(
        ([name, method]) => !view.restricted || (name === 'getDocumentStatus' && method.access === 'read')
    )
    const writable = (path: string) => action || (view.operation === 'file' && domain.download?.includes(path))
    if (!allowed.some(([path, method]) => method.access === 'read' || writable(path))) return
    const adapted = domain.adapt ? domain.adapt(scope, action) : { source: provider }
    if (!adapted) return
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
        const project = viewHostProjectId(scope)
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
    for (const [path, { access, maxArgs, group, implementation }] of allowed) {
        const name = group ? path.slice(group.length + 1) : path
        if (access === 'write' && !writable(path)) {
            if (domain.retainDeniedWrites)
                api[path] = () => {
                    throw new ForbiddenException()
                }
            continue
        }
        // A missing scoped implementation must not fall back to the provider's raw method.
        const override = adapted.guarded && Object.getOwnPropertyDescriptor(adapted.guarded, path)
        if (override) {
            if (typeof override.value !== 'function') continue
            const target = group ? (groups[group] ??= {}) : api
            target[name] = (...args: unknown[]) => {
                authorizer.assertAllowed(path)
                return Reflect.apply(override.value, adapted.guarded, args)
            }
            continue
        }
        const receiver =
            group && adapted.source ? Object.getOwnPropertyDescriptor(adapted.source, group)?.value : adapted.source
        if (!receiver) continue
        const method: unknown = domain.adapt ? Reflect.get(receiver, name) : implementation
        if (typeof method !== 'function') continue
        const target = group ? (groups[group] ??= {}) : api
        const call = (...args: unknown[]) => Reflect.apply(method, receiver, args)
        target[name] = guard((...args: unknown[]) => {
            authorizer.assertAllowed(path)
            const input = maxArgs === undefined ? args : args.slice(0, maxArgs)
            if (view.restricted) {
                const request = input[0]
                if (
                    !allowsPreviewStatus(scope) ||
                    !request ||
                    typeof request !== 'object' ||
                    !('knowledgebaseId' in request) ||
                    typeof request.knowledgebaseId !== 'string' ||
                    !request.knowledgebaseId ||
                    !('documentIds' in request) ||
                    !Array.isArray(request.documentIds) ||
                    !request.documentIds.length ||
                    !request.documentIds.every((id: unknown) => typeof id === 'string' && id)
                )
                    throw new ForbiddenException()
                return call({ knowledgebaseId: request.knowledgebaseId, documentIds: [...request.documentIds] })
            }
            if (domain.invoke) return domain.invoke(scope, path, input, call)
            checkActor(input[0])
            return call(...input)
        })
    }
    for (const [key, group] of Object.entries(groups)) api[key] = Object.freeze(group)
    return Object.keys(api).length ? Object.freeze(api) : undefined
}
