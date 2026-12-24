import { Injectable, Logger, OnModuleInit } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import type { AgentMiddlewareRuntimeScope, RuntimePermission } from '@xpert-ai/plugin-sdk'
import type { IWFNMiddleware, TXpertTeamNode, XpertViewProjectAccess } from '@xpert-ai/contracts'
import type { PluginViewInvocation } from '@xpert-ai/server-core'
import { VIEW_CAPABILITY_STRATEGY } from './view-capability-strategy.decorator'

export interface ViewCapabilityStrategyContext {
    readonly pluginName: string
    readonly provider: string
    readonly resolvedProvider: string
    readonly requiredFeature: string
    readonly view: PluginViewInvocation
    readonly isDraft: boolean
    readonly runtimePermissions?: readonly RuntimePermission[]
    readonly scope: AgentMiddlewareRuntimeScope
    readonly nodes: readonly TXpertTeamNode[]
    readonly node: IWFNMiddleware
    readonly options: IWFNMiddleware['options']
    readonly projectAccess: XpertViewProjectAccess | null | undefined
}

export interface ViewCapabilityStrategy {
    bind(context: ViewCapabilityStrategyContext): object | undefined | Promise<object | undefined>
}

export interface ViewCapabilityBinding {
    readonly capability: string
    readonly api: object
}

/** Discovers host-owned View strategies and binds them afresh for every callback. */
@Injectable()
export class ViewCapabilityStrategyRegistry implements OnModuleInit {
    private readonly logger = new Logger(ViewCapabilityStrategyRegistry.name)
    private readonly strategies = new Map<string, ViewCapabilityStrategy>()
    private initialized = false

    constructor(
        private readonly discoveryService: DiscoveryService,
        private readonly reflector: Reflector
    ) {}

    onModuleInit() {
        if (this.initialized) return
        this.initialized = true
        for (const wrapper of this.discoveryService.getProviders()) {
            const instance = wrapper.instance as ViewCapabilityStrategy | undefined
            if (!instance) continue
            const capability = this.reflector.get<string>(VIEW_CAPABILITY_STRATEGY, instance.constructor)
            if (!capability) continue
            if (this.strategies.has(capability)) {
                throw new Error(`View capability '${capability}' has more than one strategy`)
            }
            this.strategies.set(capability, instance)
            this.logger.debug(`Registered View capability strategy for ${capability}`)
        }
    }

    async bind(context: ViewCapabilityStrategyContext): Promise<readonly ViewCapabilityBinding[]> {
        const bindings: ViewCapabilityBinding[] = []
        for (const [capability, strategy] of this.strategies) {
            // An omitted declaration is the temporary legacy mode. Once a
            // plugin declares runtime permissions, only declared capabilities
            // are allowed to participate in View binding.
            const permission = context.runtimePermissions?.find((item) => item.capability === capability)
            if (context.runtimePermissions && (!permission || permission.operations.length === 0)) continue
            const api = await strategy.bind(context)
            if (api && Object.keys(api).length) bindings.push(Object.freeze({ capability, api }))
        }
        return bindings
    }

    /** Exposed for focused registry tests without leaking the mutable map. */
    capabilities(): readonly string[] {
        return [...this.strategies.keys()]
    }
}
