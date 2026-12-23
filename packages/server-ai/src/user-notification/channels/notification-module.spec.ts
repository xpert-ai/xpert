import { RUNTIME_ROOT } from '../../shared/runtime/runtime-root'
import 'reflect-metadata'
import { init } from 'i18next'
import en from '../../i18n/en-US.json'
import zh from '../../i18n/zh-Hans.json'
import { Global, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { IntegrationModule, IntegrationService } from '@xpert-ai/server-core'
import {
    StrategyBus,
    ChannelActionDecisionsCapability,
    type RuntimeCapabilityRegistry,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    createRuntimeCapability
} from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityModule } from '../../shared/runtime'
import { ActionNotificationModule } from '../actions/action-notification.module'
import { ActionDeliveryService } from './action-delivery.service'
import { ActionDecisionService } from './action-decision.service'

@Module({ providers: [{ provide: IntegrationService, useValue: {} }], exports: [IntegrationService] })
class IntegrationsFixture {}
@Global()
@Module({ providers: [StrategyBus, { provide: DataSource, useValue: {} }], exports: [DataSource, StrategyBus] })
class DatabaseFixture {}

it('loads the real action notification module and exposes its host API across capability key copies', async () => {
    // The real SMTP provider resolves its localized labels during strategy discovery.
    await init({ lng: 'en-US', resources: { 'en-US': { 'server-ai': en }, 'zh-Hans': { 'server-ai': zh } } })
    const module = await Test.createTestingModule({
        imports: [DatabaseFixture, RuntimeCapabilityModule, ActionNotificationModule]
    })
        .overrideModule(IntegrationModule)
        .useModule(IntegrationsFixture)
        .compile()
    try {
        await module.init()
        expect(module.get(ActionDeliveryService)).toBeInstanceOf(ActionDeliveryService)
        const registry = module.get<RuntimeCapabilityRegistry>(XPERT_RUNTIME_CAPABILITIES_TOKEN)
        const independentlyCreatedKey = createRuntimeCapability<unknown>(ChannelActionDecisionsCapability.id)
        const root = module.get<RuntimeCapabilityRegistry>(RUNTIME_ROOT)
        expect(root.require(independentlyCreatedKey)).toBe(module.get(ActionDecisionService))
        const exposed = registry.require(ChannelActionDecisionsCapability)
        expect(registry.require(independentlyCreatedKey)).toBe(exposed)
        expect(exposed === root.require(ChannelActionDecisionsCapability)).toBe(false)
        expect(exposed.capture).toEqual(expect.any(Function))
    } finally {
        await module.close()
    }
})
