import { CodingToolCatalogBinding } from '../../model-execution/coding-tool-catalog.binding'
import { hostCapabilityBindings } from '../../runtime-bindings'
import { CapabilityBindingRegistry } from './capability-binding-registry'
import { VIEW_RUNTIME_FACTORY } from '@xpert-ai/server-core'
import { RUNTIME_ROOT } from './runtime-root'
import { ScopedViewRuntimeFactory } from './caller-capabilities'
import { Global, Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { DefaultRuntimeCapabilityRegistry, XPERT_RUNTIME_CAPABILITIES_TOKEN } from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProviderExplorer } from './runtime-capability-provider-explorer.service'

/** Existing plugin injection and View bindings retain the caller's restrictions. */
@Global()
@Module({
    imports: [DiscoveryModule],
    providers: [
        { provide: RUNTIME_ROOT, useFactory: () => new DefaultRuntimeCapabilityRegistry() },
        RuntimeCapabilityProviderExplorer,
        CodingToolCatalogBinding,
        {
            provide: CapabilityBindingRegistry,
            inject: [CodingToolCatalogBinding],
            useFactory: hostCapabilityBindings
        },
        {
            provide: XPERT_RUNTIME_CAPABILITIES_TOKEN,
            inject: [VIEW_RUNTIME_FACTORY],
            useFactory: (views: ScopedViewRuntimeFactory) => views.registry()
        },
        { provide: VIEW_RUNTIME_FACTORY, useClass: ScopedViewRuntimeFactory }
    ],
    exports: [
        CodingToolCatalogBinding,
        CapabilityBindingRegistry,
        RUNTIME_ROOT,
        XPERT_RUNTIME_CAPABILITIES_TOKEN,
        VIEW_RUNTIME_FACTORY
    ]
})
export class RuntimeCapabilityModule {}
