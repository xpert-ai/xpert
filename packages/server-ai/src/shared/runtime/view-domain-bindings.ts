import { ForbiddenException } from '@nestjs/common'
import { capabilityMethodsOf, ViewOperations } from '@xpert-ai/server-core'
import type { RuntimeCapabilityKey } from '@xpert-ai/plugin-sdk'
import type { CapabilityBinding, CapabilityScope } from './capability-binding-registry'
import { boundOperations } from './view-middleware-lease'

export function viewDefaults({ chain, resource }: CapabilityScope) {
    const { userId, tenantId, organizationId, view } = chain[0]
    const context = view?.context
    if (!context) return undefined
    const projectId =
        resource?.projectId ?? (context.hostType === 'project' ? context.hostId : context.runtimeScope?.projectId)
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
        .map((namespace) => ({ namespace, bind }))
}

function bindView(scope: CapabilityScope, domain: ViewBinding) {
    const { view, tenantId, organizationId, userId } = scope.chain[0]
    if (
        !view?.context ||
        view.restricted ||
        scope.chain.length !== 1 ||
        (view.operation === ViewOperations.ReadEntry && !domain.entry)
    )
        return
    const provider = scope.parent.get<object>(scope.id)
    const methods = provider && capabilityMethodsOf(provider, scope.id)
    if (!methods) return
    const action =
        !!view.actionKey &&
        (view.operation === ViewOperations.ExecuteAction || view.operation === ViewOperations.ExecuteFileAction)
    const allowed = [...methods].filter(
        ([path, method]) =>
            (!scope.permission || scope.permission.operations.includes(path)) &&
            (method.access === 'read' || action || (view.operation === 'file' && domain.download?.includes(path)))
    )
    if (!allowed.length) return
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
    for (const [path, { maxArgs, group }] of allowed) {
        const name = group ? path.slice(group.length + 1) : path
        // A missing scoped implementation must not fall back to the provider's raw method.
        const override = adapted.guarded && Object.getOwnPropertyDescriptor(adapted.guarded, path)
        if (override) {
            if (typeof override.value !== 'function') continue
            const target = group ? (groups[group] ??= {}) : api
            target[name] = override.value
            continue
        }
        const receiver =
            group && adapted.source ? Object.getOwnPropertyDescriptor(adapted.source, group)?.value : adapted.source
        if (!receiver) continue
        const method: unknown = Reflect.get(receiver, name)
        if (typeof method !== 'function') continue
        const target = group ? (groups[group] ??= {}) : api
        target[name] = guard((...args: unknown[]) => {
            checkActor(args[0])
            return Reflect.apply(method, receiver, maxArgs === undefined ? args : args.slice(0, maxArgs))
        })
    }
    for (const [key, group] of Object.entries(groups)) api[key] = Object.freeze(group)
    return Object.keys(api).length ? api : undefined
}
