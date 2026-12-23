import { Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
    ActorTokenRuntimeCapability,
    AgentInvocationRuntimeCapability,
    ConnectorRuntimeCapability,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    AgentExecutionRunnerCapability,
    XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN,
    RuntimeCapabilityProvider,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    createRuntimeCapability,
    type AgentExecutionRunner,
    type AgentInvocationScope,
    type RuntimeCapabilityReader
} from '@xpert-ai/plugin-sdk'
import {
    pluginCallerOwner,
    withPluginCaller,
    ActorTokenRuntimeModule,
    ActorTokenRuntimeService
} from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../../server/src/plugin/provider-origin'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { AgentInvocationRuntime } from '../../agent-invocation/invocation-runtime'
import { ConnectorService } from '../../connector/connector.service'
import { KnowledgeDocumentVisualAssetsRuntimeService } from '../../knowledge-document/visual-assets-runtime.service'
import { RuntimeService } from './runtime.service'
import { PluginRuntimeModule, RuntimeModule } from './runtime.module'
import { AGENT_EXECUTION_RUNNER } from '../../agent-invocation/execution-runner'
import { RUNTIME_ROOT } from './runtime-root'
import { RuntimeCapabilityModule } from './runtime-capability.module'

const future = createRuntimeCapability<object>('platform.example.future.factory')

@RuntimeCapabilityProvider(future)
class FutureFactory {}

class RunnerFactory {
    readonly runner: AgentExecutionRunner = {
        start: jest.fn(),
        inspect: jest.fn(),
        stop: jest.fn(),
        request: jest.fn(),
        collectArtifacts: jest.fn()
    }
    readonly createScopedRunner = jest.fn<AgentExecutionRunner, [Readonly<AgentInvocationScope>]>(() => this.runner)
}

const source = { kind: 'plugin' as const, pluginName: 'sample', scopeKey: 'org' }
const provider = {}
recordProviderOrigin(provider, { name: source.pluginName, scopeKey: source.scopeKey, version: '1', active: () => true })
const owner = pluginCallerOwner(provider, source)
const actor = { tenantId: 'tenant', userId: 'user', organizationId: 'org' }

async function fixture(discover = true) {
    const scoped = jest.fn<{ inspect: jest.Mock }, [{ capabilities: RuntimeCapabilityReader }]>(() => ({
        inspect: jest.fn()
    }))
    const module = await Test.createTestingModule({
        imports: [RuntimeCapabilityModule, ActorTokenRuntimeModule],
        providers: [
            ConnectorService,
            KnowledgeDocumentVisualAssetsRuntimeService,
            AgentInvocationFactoryService,
            RuntimeService,
            RunnerFactory,
            { provide: AGENT_EXECUTION_RUNNER, useExisting: RunnerFactory },
            FutureFactory,
            {
                provide: AgentInvocationRuntime,
                useValue: {
                    resolveIdentityScope: async (scope: AgentInvocationScope) => ({
                        ...scope,
                        parentExecutionId: 'persisted'
                    }),
                    scoped
                }
            }
        ]
    })
        .useMocker(() => ({ createScopedApi: () => ({}), forView: () => undefined }))
        .compile()
    if (discover) await module.init()
    return {
        module,
        scoped,
        middleware: module.get(RuntimeService),
        invocation: module.get(AgentInvocationFactoryService),
        registry: module.get<RuntimeCapabilityReader>(XPERT_RUNTIME_CAPABILITIES_TOKEN)
    }
}

describe('host runtime composition', () => {
    it('exposes the SDK facade but keeps host dependencies private to their modules', async () => {
        const probe = Symbol('probe')
        @Module({ providers: [{ provide: RuntimeService, useValue: {} }], exports: [RuntimeService] })
        class TestRuntimeModule {}
        @Module({
            providers: [
                {
                    provide: probe,
                    inject: [
                        XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN,
                        XPERT_RUNTIME_CAPABILITIES_TOKEN,
                        { token: RuntimeService, optional: true },
                        { token: ActorTokenRuntimeService, optional: true },
                        { token: RUNTIME_ROOT, optional: true },
                        { token: AGENT_EXECUTION_RUNNER, optional: true }
                    ],
                    useFactory: (...deps: unknown[]) => deps
                }
            ]
        })
        class PluginModule {}
        const module = await Test.createTestingModule({
            imports: [RuntimeCapabilityModule, ActorTokenRuntimeModule, PluginRuntimeModule, PluginModule]
        })
            .overrideModule(RuntimeModule)
            .useModule(TestRuntimeModule)
            .compile()
        try {
            expect(module.get(probe)).toStrictEqual([
                module.get(XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN),
                module.get(XPERT_RUNTIME_CAPABILITIES_TOKEN),
                undefined,
                undefined,
                undefined,
                undefined
            ])
        } finally {
            await module.close()
        }
    })

    it('binds domain APIs and the runner even before registry discovery', async () => {
        const f = await fixture(false)
        try {
            expect(f.registry.has('platform.actor-token.factory')).toBe(false)
            const runtime = f.middleware.createScopedApi({ ...actor, xpertId: 'assistant' })
            for (const key of [
                ActorTokenRuntimeCapability,
                ConnectorRuntimeCapability,
                KnowledgeDocumentVisualAssetsRuntimeCapability,
                AgentInvocationRuntimeCapability
            ])
                expect(runtime.capabilities.has(key.id)).toBe(true)
            await runtime.capabilities.require(AgentInvocationRuntimeCapability).inspect('task')
            expect(f.scoped.mock.calls[0][0].capabilities.get(AgentExecutionRunnerCapability)).toBe(
                f.module.get(RunnerFactory).runner
            )
        } finally {
            await f.module.close()
        }
    })

    it('keeps present and future factories out of middleware fallback by stable ID', async () => {
        const f = await fixture()
        try {
            const keys = [
                'platform.actor-token.factory',
                'platform.connector.factory',
                'platform.knowledge-document.visual-assets.factory',
                'platform.agent_invocation.factory',
                'platform.agent_execution.runner.factory',
                future.id
            ]
            for (const id of keys) expect(f.registry.has(id)).toBe(id === future.id)
            const middleware = f.middleware.createScopedApi(actor).capabilities
            if (!middleware) throw new Error('Expected middleware capabilities')
            for (const id of keys) {
                const key = createRuntimeCapability(id)
                expect(middleware.has(key)).toBe(false)
                expect(middleware.get(id)).toBeUndefined()
                expect(() => middleware.require(key)).toThrow()
            }
        } finally {
            await f.module.close()
        }
    })

    it('resolves host connector preflight without granting the plugin a factory', async () => {
        const f = await fixture()
        try {
            await withPluginCaller(
                source,
                actor,
                async () => {
                    expect(f.registry.has('platform.connector.factory')).toBe(false)
                    expect(await f.middleware.resolveSelectedConnectorRuntimeBindings(actor)).toEqual([])
                },
                undefined,
                owner
            )
        } finally {
            await f.module.close()
        }
    })

    it('binds an installed runner to the persisted identity without exposing the factory', async () => {
        const f = await fixture()
        try {
            await withPluginCaller(
                source,
                actor,
                async () => {
                    expect(f.registry.has('platform.agent_execution.runner.factory')).toBe(false)
                    await f.invocation.createScopedApi({ ...actor, executionId: 'attempt' }).inspect('task')
                    const [{ capabilities }] = f.scoped.mock.calls[0]
                    expect(capabilities.has('platform.agent_execution.runner.factory')).toBe(false)
                    expect(capabilities.get(AgentExecutionRunnerCapability)).toBe(f.module.get(RunnerFactory).runner)
                    expect(f.module.get(RunnerFactory).createScopedRunner).toHaveBeenCalledWith(
                        expect.objectContaining({ ...actor, parentExecutionId: 'persisted' })
                    )
                },
                undefined,
                owner
            )
        } finally {
            await f.module.close()
        }
    })
})
