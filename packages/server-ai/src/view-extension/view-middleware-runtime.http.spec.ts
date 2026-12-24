// Exercise the HTTP entry, loader identity, host authorization, discovery and scoped API together.
// Only authentication, storage and unrelated domain dependencies are fixtures.
import { ForbiddenException, type ExecutionContext, type INestApplication, type ModuleMetadata } from '@nestjs/common'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import type { Request } from 'express'
import {
    AGENT_WORKBENCH_SLOT,
    SecretTokenBindingType,
    UserType,
    WorkflowNodeTypeEnum,
    XpertTypeEnum,
    XPERT_VIEW_PROJECT_ID_HEADER,
    type IApiPrincipal,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import {
    ActorTokenRuntimeCapability,
    AgentInvocationRuntimeCapability,
    AgentMiddlewareRegistry,
    ConnectorRuntimeCapability,
    DefaultRuntimeCapabilityRegistry,
    KnowledgeDocumentVisualAssetsRuntimeCapability,
    RequestContextMiddleware as PluginContextMiddleware,
    ViewExtensionProviderRegistry,
    ViewMiddlewareRuntimeCapability,
    XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type AgentMiddlewareRuntimeServiceApi,
    type RuntimeCapabilityReader
} from '@xpert-ai/plugin-sdk'
import {
    ApiKeyOrClientSecretAuthGuard,
    pluginCallerOwner,
    PublicPluginViews,
    RequestContextMiddleware,
    requirePluginCallers,
    VIEW_RUNTIME_FACTORY,
    ViewExtensionPermissionService,
    ViewExtensionService,
    ViewHostDefinitionRegistry,
    withPluginCaller,
    type ViewRuntimeFactory,
    ActorTokenRuntimeModule,
    ActorTokenRuntimeService
} from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../server/src/plugin/provider-origin'
import { ViewExtensionController } from '../../../server/src/view-extension/view-extension.controller'
import { AgentInvocationFactoryService } from '../agent-invocation/invocation-factory.service'
import { aiAuthorization } from '../authorization/ai-authorization'
import { ConnectorService } from '../connector/connector.service'
import { KnowledgeDocumentVisualAssetsRuntimeService } from '../knowledge-document/visual-assets-runtime.service'
import { ApplicationRuntimeService } from '../plugin-resource/application-runtime/application-runtime.service'
import { PluginRuntimeModule } from '../shared/runtime/runtime.module'
import { ModelRuntimeService } from '../shared/runtime/model-runtime.service'
import { RuntimeService } from '../shared/runtime/runtime.service'
import { RuntimeCapabilityModule } from '../shared/runtime/runtime-capability.module'
import { XpertProfileIdentityService } from '../xpert/profile/index'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { XpertService } from '../xpert/xpert.service'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'
import { ViewMiddlewareRuntimeService } from './view-middleware-runtime.service'
import { ViewCapabilityStrategyRegistry } from './view-capability-strategy.registry'

const feature = 'sample.picker'
const assistant = {
    id: 'assistant',
    name: 'Assistant',
    type: XpertTypeEnum.Agent,
    tenantId: 'tenant',
    organizationId: 'org',
    workspaceId: 'workspace',
    agent: { key: 'agent' },
    graph: {
        nodes: [
            { type: 'agent', key: 'agent', entity: { key: 'agent' } },
            {
                type: 'workflow',
                key: 'picker',
                entity: { key: 'picker', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'picker' }
            }
        ],
        connections: [{ type: 'workflow', from: 'agent', to: 'picker', key: 'agent/picker' }]
    }
}

class SessionGuard extends ApiKeyOrClientSecretAuthGuard {
    protected override authenticateClientSecret(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest<Request>()
        const principal: IApiPrincipal = {
            id: 'member',
            tenantId: 'tenant',
            type: UserType.USER,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
            clientSecretId: 'session',
            resourceScope: { kind: 'assistant', xpertId: assistant.id },
            requestedOrganizationId: 'org'
        }
        request.user = principal
        return true
    }
}

function expectNoFactories(reader?: RuntimeCapabilityReader): asserts reader is RuntimeCapabilityReader {
    if (!reader) throw new Error('Expected a runtime capability reader')
    for (const id of [
        'platform.actor-token.factory',
        'platform.connector.factory',
        'platform.knowledge-document.visual-assets.factory',
        'platform.agent_invocation.factory',
        'platform.agent_execution.runner.factory'
    ]) {
        expect(reader.get(id)).toBeUndefined()
        expect(reader.has({ id })).toBe(false)
        expect(() => reader.require(id)).toThrow()
    }
}

describe('plugin Workbench middleware runtime over HTTP', () => {
    let app: INestApplication
    let registry: RuntimeCapabilityReader
    let views: ViewRuntimeFactory
    const modelRead = jest.fn(async () => ({ model: 'fixture' }))
    let readAfterReturn: (() => Promise<unknown>) | undefined
    let pluginFacade: AgentMiddlewareRuntimeServiceApi
    const providers: ModuleMetadata['providers'] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, PluginRuntimeModule)
    const pluginProviders = providers.filter(
        (provider) => typeof provider === 'object' && provider.provide === XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN
    )
    let base: string
    let requiredFeature: string
    let retained: RuntimeCapabilityReader | undefined
    let previousResolve: (() => Promise<unknown>) | undefined
    const readers = new Set<RuntimeCapabilityReader>()
    const access = { getAccessiblePublishedXpert: jest.fn(async () => assistant) }
    const project = { assertCanUseXpert: jest.fn(), assertCanReadXpert: jest.fn() }
    const source = { kind: 'plugin' as const, pluginName: 'sample', scopeKey: 'org', pluginVersion: '1' }
    const provider = {
        supports: () => true,
        getViewManifests: (_context: unknown, slot: string): XpertExtensionViewManifest[] =>
            slot !== AGENT_WORKBENCH_SLOT
                ? []
                : [
                      {
                          key: 'picker',
                          title: { en_US: 'Picker' },
                          hostType: 'agent',
                          slot,
                          source: { provider: 'sample' },
                          activation: { requiredFeatures: [feature] },
                          dataSource: { mode: 'platform' },
                          view: {
                              type: 'remote_component',
                              runtime: 'react',
                              protocolVersion: 1,
                              component: { isolation: 'iframe', entry: 'picker' },
                              dataSource: { mode: 'platform' }
                          }
                      }
                  ],
        getRemoteComponentEntry: jest.fn(async (context: XpertResolvedViewHostContext) => {
            expect(requirePluginCallers()).toMatchObject([{ pluginName: 'sample', userId: 'member' }])
            expectNoFactories(registry)
            expectNoFactories(views.create().capabilities)
            // A generic plugin scope cannot substitute for the host-authorized View scope.
            expect(() => pluginFacade.createScopedApi({ projectId: 'unverified' })).toThrow(ForbiddenException)
            const projectId = context.runtimeScope?.projectId ?? undefined
            expect(() => pluginFacade.createScopedApi({ projectId })).toThrow(ForbiddenException)
            expect(() => pluginFacade.createScopedApi()).toThrow(ForbiddenException)
            const resolver = registry.require(ViewMiddlewareRuntimeCapability)
            expect(Object.isFrozen(resolver)).toBe(true)
            expect(Object.keys(resolver)).toEqual(['resolve'])
            if (previousResolve) await expect(previousResolve()).rejects.toBeInstanceOf(ForbiddenException)
            const resolve = () => resolver.resolve({ context, provider: 'picker', requiredFeature })
            await withPluginCaller(
                source,
                context,
                async () => {
                    await expect(resolve()).rejects.toBeInstanceOf(ForbiddenException)
                },
                undefined,
                pluginCallerOwner(provider, source)
            )
            previousResolve = resolve
            const resolved = await resolve()
            const capabilities = resolved.context.runtime.capabilities
            expectNoFactories(capabilities)
            expectNoFactories(new DefaultRuntimeCapabilityRegistry([], capabilities))
            readers.add(capabilities)
            for (const key of [
                ActorTokenRuntimeCapability,
                ConnectorRuntimeCapability,
                KnowledgeDocumentVisualAssetsRuntimeCapability,
                AgentInvocationRuntimeCapability
            ]) {
                expect(capabilities.has(key.id)).toBe(false)
                expect(capabilities.get(key.id)).toBeUndefined()
                expect(() => capabilities.require(key.id)).toThrow()
            }
            if (readAfterReturn) expect(readAfterReturn).toThrow(ForbiddenException)
            expect(resolved.context.runtime.getDefaultChatModel).toBeUndefined()
            expect(resolved.context.runtime.getModelProvider).toBeUndefined()
            expect(() => Reflect.apply(resolved.context.runtime.wrapWorkflowNodeExecution, undefined, [])).toThrow(
                ForbiddenException
            )
            readAfterReturn = () => Reflect.apply(resolved.context.runtime.createModelClient, undefined, [])
            retained = capabilities
            return { html: '<main>' + (resolved.context.projectId ?? 'picker') + '</main>' }
        })
    }
    beforeAll(async () => {
        const strategy = { meta: { features: [feature] } }
        const origin = {
            name: source.pluginName,
            scopeKey: source.scopeKey,
            version: '1',
            active: () => true
        }
        recordProviderOrigin(provider, origin)
        recordProviderOrigin(strategy, origin)
        const module = await Test.createTestingModule({
            imports: [aiAuthorization, RuntimeCapabilityModule, ActorTokenRuntimeModule],
            controllers: [ViewExtensionController],
            providers: [
                ViewExtensionService,
                ViewExtensionPermissionService,
                AgentViewHostDefinition,
                ViewMiddlewareRuntimeService,
                { provide: ViewCapabilityStrategyRegistry, useValue: { bind: jest.fn().mockResolvedValue([]) } },
                RuntimeService,
                ...pluginProviders,
                { provide: ModelRuntimeService, useValue: { getDefaultChatModel: modelRead } },
                ConnectorService,
                KnowledgeDocumentVisualAssetsRuntimeService,
                AgentInvocationFactoryService,
                { provide: ViewExtensionProviderRegistry, useValue: { get: () => provider, getSource: () => source } },
                {
                    provide: ViewHostDefinitionRegistry,
                    inject: [AgentViewHostDefinition],
                    useFactory: (host: AgentViewHostDefinition) => ({ get: () => host })
                },
                { provide: AgentMiddlewareRegistry, useValue: { get: () => strategy, getSource: () => source } },
                { provide: XpertService, useValue: { findOneByIdWithinTenant: async () => assistant } },
                { provide: PublishedXpertAccessService, useValue: access },
                { provide: XpertProjectAccessService, useValue: project },
                { provide: PublicPluginViews, useValue: { list: async () => [] } },
                { provide: QueryBus, useValue: { execute: async () => [] } },
                {
                    provide: XpertProfileIdentityService,
                    useValue: {
                        resolve: async () => ({
                            instanceId: assistant.id,
                            currentId: assistant.id,
                            versionIds: [assistant.id]
                        })
                    }
                },
                { provide: ApplicationRuntimeService, useValue: { resolveInstallation: async () => null } }
            ]
        })
            .overrideGuard(ApiKeyOrClientSecretAuthGuard)
            .useClass(SessionGuard)
            .useMocker(() => ({ createScopedApi: () => ({}), forView: () => undefined }))
            .compile()
        pluginFacade = module.get(XPERT_AGENT_MIDDLEWARE_RUNTIME_TOKEN)
        registry = module.get(XPERT_RUNTIME_CAPABILITIES_TOKEN)
        views = module.get(VIEW_RUNTIME_FACTORY)
        app = module.createNestApplication({ logger: ['error'] })
        const plugin = new PluginContextMiddleware(),
            legacy = new RequestContextMiddleware()
        app.use(plugin.use.bind(plugin))
        app.use(legacy.use.bind(legacy))
        await app.listen(0, '127.0.0.1')
        base = (await app.getUrl()) + '/agent/assistant/views/sample__picker/'
    })
    afterAll(async () => app?.close())
    beforeEach(() => {
        jest.clearAllMocks()
        readAfterReturn = undefined
        retained = undefined
        previousResolve = undefined
        readers.clear()
        requiredFeature = feature
        project.assertCanUseXpert.mockResolvedValue({ project: { id: 'project', status: 'active' }, role: 'member' })
        project.assertCanReadXpert.mockRejectedValue(new ForbiddenException())
    })
    function get(path: string, projectId?: string) {
        return fetch(base + path, {
            headers: {
                authorization: 'Bearer cs-x-fixture',
                'organization-id': 'org',
                'x-scope-level': 'organization',
                ...(projectId ? { [XPERT_VIEW_PROJECT_ID_HEADER]: projectId } : {})
            }
        })
    }
    it('keeps raw factories out of an ordinary middleware runtime without a View caller', () => {
        expectNoFactories(app.get(RuntimeService).createScopedApi().capabilities)
    })
    it.each([
        { id: undefined, description: 'no project' },
        { id: 'project', description: 'an authorized project' }
    ])('opens the entry with $description', async ({ id }) => {
        expect((await get('manifest', id)).status).toBe(200)
        const response = await get('remote-component/entry', id)
        expect(provider.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('<main>' + (id ?? 'picker') + '</main>')
        const expired = retained
        if (!expired) throw new Error('Expected the provider to retain the reader')
        expect(() => expired.has(ActorTokenRuntimeCapability)).toThrow(ForbiddenException)
        expect(() => expired.get(ConnectorRuntimeCapability)).toThrow(ForbiddenException)
        expect(() => expired.require(AgentInvocationRuntimeCapability)).toThrow(ForbiddenException)
        expect(() => expired.get(ViewMiddlewareRuntimeCapability)).toThrow(ForbiddenException)
        expect(() => expired.get('platform.actor-token.factory')).toThrow(ForbiddenException)
        if (id) expect(project.assertCanUseXpert).toHaveBeenCalledTimes(3)
        else expect(project.assertCanUseXpert).not.toHaveBeenCalled()
    })
    it('allows retries by the same user without reusing a previous callback grant', async () => {
        expect((await get('remote-component/entry')).status).toBe(200)
        expect((await get('remote-component/entry')).status).toBe(200)
        expect(readers.size).toBe(2)
        expect(provider.getRemoteComponentEntry).toHaveBeenCalledTimes(2)
    })
    it('rejects a missing feature inside the provider', async () => {
        requiredFeature = 'other'
        expect((await get('remote-component/entry')).status).toBe(403)
        expect(provider.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
    })
    it('rejects lost Assistant access before loading the entry', async () => {
        access.getAccessiblePublishedXpert.mockRejectedValueOnce(new ForbiddenException())
        expect((await get('remote-component/entry')).status).toBe(403)
        expect(provider.getRemoteComponentEntry).not.toHaveBeenCalled()
    })
    it('rechecks project access during resolution even after admitting the host', async () => {
        project.assertCanUseXpert
            .mockResolvedValueOnce({ project: { id: 'project', status: 'active' }, role: 'member' })
            .mockRejectedValueOnce(new ForbiddenException())
        expect((await get('remote-component/entry', 'project')).status).toBe(403)
        expect(provider.getRemoteComponentEntry).toHaveBeenCalledTimes(1)
        expect(project.assertCanUseXpert).toHaveBeenCalledTimes(2)
    })
    it('stops a retained runtime method before it reaches the domain after return', async () => {
        expect((await get('remote-component/entry')).status).toBe(200)
        if (!readAfterReturn) throw new Error('Expected a model operation')
        expect(readAfterReturn).toThrow(ForbiddenException)
        expect(modelRead).not.toHaveBeenCalled()
    })
    it('does not initialize agent capabilities for either picker scope and keeps ordinary agent calls available', async () => {
        const bind = jest.spyOn(app.get(ActorTokenRuntimeService), 'createScopedApi')
        const other = [
            jest.spyOn(app.get(ConnectorService), 'createScopedApi'),
            jest.spyOn(app.get(AgentInvocationFactoryService), 'createScopedApi'),
            jest.spyOn(app.get(KnowledgeDocumentVisualAssetsRuntimeService), 'createScopedApi')
        ]
        try {
            expect((await get('remote-component/entry')).status).toBe(200)
            expect((await get('remote-component/entry', 'project')).status).toBe(200)
            for (const spy of [bind, ...other]) expect(spy).not.toHaveBeenCalled()
            const ordinary = pluginFacade.createScopedApi({ projectId: 'ordinary' })
            expect(ordinary.capabilities?.has(ActorTokenRuntimeCapability)).toBe(true)
            expect(bind.mock.calls[0][0].projectId).toBe('ordinary')
        } finally {
            for (const spy of [bind, ...other]) spy.mockRestore()
        }
    })
})
