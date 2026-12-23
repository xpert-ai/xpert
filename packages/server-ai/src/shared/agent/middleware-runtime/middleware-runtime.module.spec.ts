import { MODULE_METADATA } from '@nestjs/common/constants'
import { Test } from '@nestjs/testing'
import { ModulesContainer } from '@nestjs/core'
import { AnalyticsAuthoringService } from '../../../analytics/analytics-authoring.service'
import { ApplicationModelSetupService } from '../../../plugin-resource/application-setup/application-model-setup.service'
import { ServerAIModule } from '@xpert-ai/server-ai'
import { RuntimeModule } from '../../runtime/runtime.module'
import { RuntimeService } from '../../runtime/runtime.service'
import { ModelRuntimeService } from '../../runtime/model-runtime.service'
import {
    AnalyticsRuntimeService,
    ActorTokenRuntimeService,
    ActorTokenRuntimeModule,
    ActorTokenModule,
    LocalOutboundActorTokenProvider,
    OutboundActorTokenProvider
} from '@xpert-ai/server-core'
import { ConnectorService } from '../../../connector/connector.service'
import { KnowledgeDocumentVisualAssetsRuntimeService } from '../../../knowledge-document/visual-assets-runtime.service'
import { AgentInvocationModule } from '../../../agent-invocation/agent-invocation.module'
import { AgentInvocationFactoryService } from '../../../agent-invocation/invocation-factory.service'
import { AGENT_EXECUTION_RUNNER } from '../../../agent-invocation/execution-runner'

describe('RuntimeModule', () => {
    it('resolves the production module graph without starting external services', async () => {
        // Let Nest resolve the real imports and exports, mocking only dependencies outside this boundary.
        const required = new Set<unknown>([
            RuntimeService,
            ModelRuntimeService,
            ActorTokenRuntimeService,
            ConnectorService,
            KnowledgeDocumentVisualAssetsRuntimeService,
            AgentInvocationFactoryService,
            AGENT_EXECUTION_RUNNER
        ])
        const app = await Test.createTestingModule({ imports: [ServerAIModule] })
            .useMocker((token) => (required.has(token) ? undefined : {}))
            .compile({ preview: true })
        const modules = [...app.get(ModulesContainer).values()]
        for (const service of [AnalyticsRuntimeService, AnalyticsAuthoringService, ApplicationModelSetupService]) {
            const consumer = modules.find((item) => item.providers.has(service))?.providers.get(service)
            expect(consumer?.getCtorMetadata().map((entry) => entry?.token)).toContain(ActorTokenRuntimeService)
        }
        const runtime = modules.find((item) => item.metatype === RuntimeModule)?.providers.get(RuntimeService)
        expect(runtime?.getCtorMetadata().map((entry) => entry.token)).toEqual(
            expect.arrayContaining([
                ActorTokenRuntimeService,
                ConnectorService,
                KnowledgeDocumentVisualAssetsRuntimeService,
                AgentInvocationFactoryService,
                ModelRuntimeService
            ])
        )
        const invocation = modules
            .find((item) => item.metatype === AgentInvocationModule)
            ?.providers.get(AgentInvocationFactoryService)
        const runner = invocation?.getCtorMetadata().find((entry) => entry?.token === AGENT_EXECUTION_RUNNER)
        expect(invocation).toBeDefined()
        expect(runner).toBeUndefined()
    })

    it('uses the edition-specific actor token provider through its owning module', async () => {
        expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, RuntimeModule)).toContain(ActorTokenRuntimeModule)
        const imports: unknown[] = Reflect.getMetadata(MODULE_METADATA.IMPORTS, ActorTokenRuntimeModule)
        expect(imports).toContain(ActorTokenModule)
        const app = await Test.createTestingModule({ imports: [ActorTokenRuntimeModule] }).compile()
        try {
            expect(app.get(OutboundActorTokenProvider)).toBe(app.get(LocalOutboundActorTokenProvider))
        } finally {
            await app.close()
        }
    })
})
