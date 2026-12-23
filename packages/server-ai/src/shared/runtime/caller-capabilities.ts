import { ForbiddenException, Inject, Injectable } from '@nestjs/common'
import {
    ownsCapabilityProvider,
    pluginCallers,
    requirePluginCallers,
    type ViewRuntimeFactory
} from '@xpert-ai/server-core'
import {
    DefaultRuntimeCapabilityRegistry,
    WorkspaceAccessRuntimeCapability,
    WorkspaceFilesRuntimeCapability,
    type WorkspaceFilesApi,
    type XpertViewProviderRuntime,
    type RuntimeCapabilityKey,
    type RuntimeCapabilityReader,
    type RuntimeCapabilityRegistry
} from '@xpert-ai/plugin-sdk'
import { boundOperations, checkMiddlewareCaller } from './view-middleware-lease'
import { AsyncLocalStorage } from 'node:async_hooks'
import { RUNTIME_ROOT } from './runtime-root'
import {
    CapabilityBindingRegistry,
    scopedOperations,
    type CapabilityScope,
    type CapabilityBinding
} from './capability-binding-registry'

function denied(): never {
    throw new ForbiddenException()
}

function idOf<T>(key: RuntimeCapabilityKey<T> | string) {
    const id = typeof key === 'string' ? key : key?.id
    if (typeof id !== 'string' || !id) return denied()
    return id
}

// The reserved factory suffix applies to every plugin-facing lookup, including inherited keys.
function isFactory(id: string) {
    return id.endsWith('.factory')
}

/** Inherited reads must never acquire wider permissions after the original View returns. */
export function middlewareParent(parent: RuntimeCapabilityReader) {
    const chain = pluginCallers().length ? requirePluginCallers() : undefined
    return Object.freeze({
        get<T>(key: RuntimeCapabilityKey<T> | string) {
            const id = idOf(key)
            if (
                isFactory(id) ||
                id === WorkspaceAccessRuntimeCapability.id ||
                id === WorkspaceFilesRuntimeCapability.id
            )
                return undefined
            if (chain) checkMiddlewareCaller(chain)
            return parent.get<T>(id)
        }
    })
}

function reader(get: RuntimeCapabilityReader['get']): RuntimeCapabilityReader {
    return Object.freeze({
        get,
        has: <T>(key: RuntimeCapabilityKey<T> | string) => get(key) !== undefined,
        require: <T>(key: RuntimeCapabilityKey<T> | string) => get(key) ?? denied()
    })
}

function bind<T>(
    policy: CapabilityBinding,
    scope: CapabilityScope,
    bound: DefaultRuntimeCapabilityRegistry
): T | undefined {
    const api = policy.bind(scope)
    if (!api) return undefined
    bound.register(scope.id, Object.freeze(api))
    return bound.get<T>(scope.id)
}

// Standalone document callbacks (socket and retry) have no middleware context.
// A nested callback must keep its caller's file grant, including an explicit denial.
const documentFiles = new AsyncLocalStorage<{ files?: WorkspaceFilesApi; active: boolean }>()

export async function withDocumentFiles<T>(create: () => WorkspaceFilesApi | undefined, run: () => T) {
    if (pluginCallers().length || documentFiles.getStore()) return run()
    const call = { files: create(), active: true }
    call.files = boundOperations(() => {
        if (!call.active || documentFiles.getStore() !== call || pluginCallers().length) denied()
    })(call.files)
    return documentFiles.run(call, async () => {
        try {
            return await run()
        } finally {
            call.active = false
        }
    })
}

@Injectable()
export class ScopedViewRuntimeFactory implements ViewRuntimeFactory {
    readonly #root: RuntimeCapabilityReader
    readonly #bindings: CapabilityBindingRegistry
    readonly #views = new WeakMap<object, XpertViewProviderRuntime>()

    constructor(
        @Inject(RUNTIME_ROOT) root: RuntimeCapabilityReader,
        @Inject(CapabilityBindingRegistry) bindings: CapabilityBindingRegistry
    ) {
        this.#root = root
        this.#bindings = bindings
    }

    /** Singleton injection must dispatch on every lookup, including a late or revoked callback. */
    registry(): RuntimeCapabilityRegistry {
        const ordinary = new Map<string, ReturnType<typeof boundOperations>>()
        const scoped = reader(<T>(key: RuntimeCapabilityKey<T> | string) => {
            const id = idOf(key)
            if (pluginCallers().length) return this.create().capabilities.get<T>(id)
            if (id === WorkspaceFilesRuntimeCapability.id) {
                const call = documentFiles.getStore()
                if (call && !call.active) denied()
                if (call) return call.files as T | undefined
            }
            const service = this.#root.get<T>(id)
            if (!service || !id.startsWith('platform.')) return service
            if (!ordinary.has(id)) {
                ordinary.set(
                    id,
                    boundOperations(() => {
                        if (
                            pluginCallers().length ||
                            (id === WorkspaceFilesRuntimeCapability.id && documentFiles.getStore())
                        )
                            denied()
                    })
                )
            }
            return ordinary.get(id)!(service)
        })
        return Object.freeze({ ...scoped, register: denied })
    }

    create() {
        const chain = requirePluginCallers()
        const existing = this.#views.get(chain)
        if (existing) return existing
        const check = () => checkMiddlewareCaller(chain)
        const local = new DefaultRuntimeCapabilityRegistry()
        const capabilities = reader(<T>(key: RuntimeCapabilityKey<T> | string): T | undefined => {
            check()
            const id = idOf(key)
            if (isFactory(id)) return undefined
            if (!local.has(id)) {
                const { runtimePermissions, view } = chain[0]
                const permission = runtimePermissions?.find((item) => item.capability === id)
                if (
                    id.startsWith('platform.') &&
                    (!view ||
                        view.restricted ||
                        chain.length !== 1 ||
                        (runtimePermissions && !permission?.operations.length))
                )
                    return undefined
                const policy = this.#bindings.forId(id)
                if (policy) return bind<T>(policy, { id, parent: this.#root, chain, check, permission }, local)
                if (id.startsWith('platform.')) return undefined
                const service = this.#root.get(id)
                if (!service || typeof service !== 'object' || !ownsCapabilityProvider(chain, service)) return undefined
                local.register(id, scopedOperations(service, check))
            }
            return local.get<T>(id)
        })
        const view = Object.freeze({ capabilities })
        this.#views.set(chain, view)
        return view
    }
}
