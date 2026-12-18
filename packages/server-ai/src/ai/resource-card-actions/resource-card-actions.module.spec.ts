import { MODULE_METADATA } from '@nestjs/common/constants'
import { RouterModule } from '@nestjs/core'
import { ResourceCardActionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { AIModule } from '../ai.module'
import { AI_ROUTE_PATH } from '../ai-route'
import { GroupWorkbenchAccessModule } from '../groups/group-workbench-access.module'
import { GroupWorkbenchGuard } from '../groups/group-workbench.guard'
import { ResourceCardActionsController } from './actions.controller'
import { ResourceCardActionGateway } from './action-gateway.service'
import { ResourceCardActionReceipts } from './action-receipts.service'
import { ResourceCardActionsModule } from './resource-card-actions.module'
import { ResourceCardReview } from './group-review.service'
import { ResourceCardSource } from './source.service'

function metadata<T>(key: string, target: object): T[] {
    return Reflect.getMetadata(key, target) ?? []
}

function routeConfig(module: object) {
    const imports = metadata<unknown>(MODULE_METADATA.IMPORTS, module)
    const router = imports.find(
        (entry): entry is { module: typeof RouterModule; providers?: Array<{ useValue?: unknown }> } =>
            !!entry && typeof entry === 'object' && 'module' in entry && entry.module === RouterModule
    )
    const routeProvider = router?.providers?.find((provider) => Array.isArray(provider.useValue))
    return routeProvider?.useValue
}

describe('ResourceCardActionsModule assembly', () => {
    it('owns the controller and every Gateway dependency exactly once', () => {
        const controllers = metadata<unknown>(MODULE_METADATA.CONTROLLERS, ResourceCardActionsModule)
        const providers = metadata<unknown>(MODULE_METADATA.PROVIDERS, ResourceCardActionsModule)
        expect(controllers).toEqual([ResourceCardActionsController])

        for (const token of [
            ResourceCardActionProviderRegistry,
            ResourceCardSource,
            ResourceCardReview,
            ResourceCardActionReceipts,
            ResourceCardActionGateway
        ]) {
            expect(providers.filter((provider) => provider === token)).toHaveLength(1)
        }
    })

    it('keeps one Gateway provider declaration in the AIModule composition', () => {
        const providers = [
            ...metadata<unknown>(MODULE_METADATA.PROVIDERS, AIModule),
            ...metadata<unknown>(MODULE_METADATA.PROVIDERS, ResourceCardActionsModule)
        ]
        for (const token of [
            ResourceCardActionProviderRegistry,
            ResourceCardSource,
            ResourceCardReview,
            ResourceCardActionReceipts,
            ResourceCardActionGateway
        ]) {
            expect(providers.filter((provider) => provider === token)).toHaveLength(1)
        }
    })

    it('registers the ResourceCard endpoint under the AI route prefix', () => {
        expect(routeConfig(ResourceCardActionsModule)).toEqual([
            { path: AI_ROUTE_PATH, module: ResourceCardActionsModule }
        ])
    })

    it('uses the shared group Workbench access module', () => {
        const imports = metadata<unknown>(MODULE_METADATA.IMPORTS, ResourceCardActionsModule)
        expect(imports).toContain(GroupWorkbenchAccessModule)

        const accessProviders = metadata<unknown>(MODULE_METADATA.PROVIDERS, GroupWorkbenchAccessModule)
        const accessExports = metadata<unknown>(MODULE_METADATA.EXPORTS, GroupWorkbenchAccessModule)
        expect(accessProviders.filter((provider) => provider === GroupWorkbenchGuard)).toHaveLength(1)
        expect(accessExports).toEqual([GroupWorkbenchGuard])
    })

    it('removes the former direct registrations from AIModule', () => {
        const imports = metadata<unknown>(MODULE_METADATA.IMPORTS, AIModule)
        const controllers = metadata<unknown>(MODULE_METADATA.CONTROLLERS, AIModule)
        const providers = metadata<unknown>(MODULE_METADATA.PROVIDERS, AIModule)

        expect(imports).toContain(ResourceCardActionsModule)
        expect(imports).toContain(GroupWorkbenchAccessModule)
        expect(controllers).not.toContain(ResourceCardActionsController)
        expect(providers).not.toContain(ResourceCardActionProviderRegistry)
        expect(providers).not.toContain(ResourceCardSource)
        expect(providers).not.toContain(ResourceCardReview)
        expect(providers).not.toContain(ResourceCardActionReceipts)
        expect(providers).not.toContain(ResourceCardActionGateway)
        expect(providers).not.toContain(GroupWorkbenchGuard)
    })
})
