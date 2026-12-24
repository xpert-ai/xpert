import { ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DiscoveryModule } from '@nestjs/core'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { z } from 'zod'
import {
    WorkflowNodeTypeEnum,
    XpertTypeEnum,
    type IWFNMiddleware,
    type TXpertGraph,
    type TXpertTeamNode,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    type Permissions,
    ConnectorActionsRuntimeCapability,
    ConnectorRuntimeCapability,
    SkillEngineeringManagementRuntimeCapability,
    SkillEngineeringRuntimeCapability,
    ExecutionReviewRuntimeCapability,
    ExecutionObservabilityRuntimeCapability,
    type ViewMiddlewareRuntimeInput,
    type ViewMiddlewareRuntimeResult,
    RequestContext,
    ViewMiddlewareRuntimeCapability,
    type AgentMiddlewareRuntimeScope,
    DefaultRuntimeCapabilityRegistry
} from '@xpert-ai/plugin-sdk'
import { aiAuthorization } from '../authorization/ai-authorization'
import { Xpert } from '../xpert/xpert.entity'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { toProjectViewAccess } from '../xpert-project/services/project-view-access'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'
import { VOLUME_CLIENT } from '../shared/volume'
import { XpertAgent } from '../xpert-agent/xpert-agent.entity'
import { XpertService } from '../xpert/xpert.service'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { XpertProfileIdentityService } from '../xpert/profile/index'
import { pluginCallerOwner, withPluginCaller, ViewOperations, type PluginViewInvocation } from '@xpert-ai/server-core'
import { recordProviderOrigin } from '../../../server/src/plugin/provider-origin'
import { ExecutionReviewService } from '../agent-evolution/execution-review/execution-review.service'
import { ExecutionReviewRuntimeProvider } from '../agent-evolution/execution-review/execution-review-runtime.provider'
import { ExecutionObservationService } from '../xpert-agent-execution/observability/observation.service'
import { ConnectorService } from '../connector/connector.service'
import { SkillManagementRuntimeService } from '../skill-package/governance/skill-management-runtime.service'
import { SkillEngineeringRuntimeService } from '../skill-package/governance/skill-engineering-runtime.service'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'
import { ViewMiddlewareRuntimeService } from './view-middleware-runtime.service'
import { ViewCapabilityStrategyRegistry } from './view-capability-strategy.registry'
import { ConnectorActionsViewStrategy } from '../connector/connector-actions-view.strategy'
import { ConnectorCredentialViewStrategy } from '../connector/connector-credential-view.strategy'
import { ExecutionObservabilityViewStrategy } from '../xpert-agent-execution/observability/execution-observability-view.strategy'
import {
    SkillEngineeringManagementViewStrategy,
    SkillEngineeringViewStrategy
} from '../skill-package/governance/skill-engineering-view.strategies'
import { ConnectorActionsRuntimeService } from '../connector/connector-actions.service'
import { ApplicationRuntimeService } from '../plugin-resource/application-runtime/application-runtime.service'

import { snapshotRuntimePermissions } from '../../../server/src/plugin/runtime-permissions'
import { CapabilityBindingRegistry } from '../shared/runtime/capability-binding-registry'
import { RUNTIME_ROOT } from '../shared/runtime/runtime-root'
import { hostCapabilityBindings } from '../runtime-bindings'
import { permissions as timeline } from '../../../plugins/execution-observability/src/permissions'
import { permissions as draft } from '../../../plugins/draft/src/permissions'
import { permissions as skills } from '../../../plugins/skill-engineering/src/permissions'

const PROVIDER = 'maps:explorer'
const FEATURE = PROVIDER
const agent = Object.assign(new XpertAgent(), { id: 'agent-node', key: 'agent', name: 'Maps' })
function middleware(
    key: string,
    provider = PROVIDER,
    options: IWFNMiddleware['options'] = { mode: 'demo' }
): TXpertTeamNode {
    const entity: IWFNMiddleware = { id: key, key, type: WorkflowNodeTypeEnum.MIDDLEWARE, provider, options }
    return { type: 'workflow', key, position: { x: 0, y: 0 }, entity }
}
function graph(nodes: TXpertTeamNode[]): TXpertGraph {
    return {
        nodes: [{ type: 'agent', key: agent.key, entity: agent, position: { x: 0, y: 0 } }, ...nodes],
        connections: nodes.map(({ key }) => ({ key: `agent/${key}`, type: 'workflow', from: agent.key, to: key }))
    }
}
async function fixture(
    pluginName = '@xpert-ai/plugin-maps',
    middlewareName = PROVIDER,
    feature: string = FEATURE,
    key = 'maps-explorer',
    permissions?: Permissions
) {
    const source = { kind: 'plugin' as const, pluginName, scopeKey: 'org' }
    const origin = {
        runtimePermissions: snapshotRuntimePermissions(permissions),
        name: pluginName,
        scopeKey: 'org',
        version: '1',
        active: () => true
    }
    const plugin = {}
    recordProviderOrigin(plugin, origin)
    const owner = pluginCallerOwner(plugin, source)

    const xpert = Object.assign(new Xpert(), {
        id: 'assistant',
        type: XpertTypeEnum.Agent,
        name: 'Maps',
        tenantId: 'tenant',
        organizationId: 'org',
        workspaceId: 'workspace',
        agent,
        graph: graph([
            middleware('maps', middlewareName),
            middleware('connector', 'ConnectorMiddleware', { provider: 'amap', connectorId: 'pinned-amap' })
        ])
    })
    const xpertService = {
        findOneByIdWithinTenant: jest.fn(async () => xpert),
        assertCanAuthorById: jest.fn(async () => undefined)
    }
    const access = { getAccessiblePublishedXpert: jest.fn(async () => xpert) }
    const strategy = { meta: { features: [feature] } }
    recordProviderOrigin(strategy, origin)
    const registry = {
        getSource: jest.fn(() => source),
        get: jest.fn((name: string) => (name === middlewareName ? strategy : { meta: { features: [] as string[] } }))
    }
    const credential = jest.fn()
    const runtimeFactory = {
        createScopedApi: jest.fn((_scope: AgentMiddlewareRuntimeScope) => ({ getConnectorCredential: credential }))
    }
    const actions = { listActions: jest.fn(), invoke: jest.fn(), forAssistant: jest.fn() }
    const connectorActions = {
        createScopedApi: jest.fn((_scope: AgentMiddlewareRuntimeScope, _draft?: unknown) => actions)
    }
    const review = { forView: jest.fn(() => ({ get: jest.fn(), list: jest.fn(), submit: jest.fn() })) }
    const observation = {
        createScopedApi: jest.fn(() => ({
            query: jest.fn(),
            get: jest.fn(),
            summary: jest.fn(),
            overview: jest.fn(),
            workspaces: jest.fn(),
            conversations: jest.fn()
        }))
    }
    const management = { register: jest.fn(), registrationOptions: jest.fn() }
    const projectAccess = { assertCanReadXpert: jest.fn(), assertCanUseXpert: jest.fn() }
    const runtimeRoot = new DefaultRuntimeCapabilityRegistry().register(
        ExecutionReviewRuntimeCapability,
        new ExecutionReviewRuntimeProvider(review)
    )
    const module = await Test.createTestingModule({
        imports: [aiAuthorization, DiscoveryModule],
        providers: [
            AgentViewHostDefinition,
            ViewMiddlewareRuntimeService,
            ViewCapabilityStrategyRegistry,
            ConnectorActionsViewStrategy,
            ConnectorCredentialViewStrategy,
            ExecutionObservabilityViewStrategy,
            SkillEngineeringViewStrategy,
            SkillEngineeringManagementViewStrategy,
            { provide: CapabilityBindingRegistry, useValue: hostCapabilityBindings() },
            { provide: RUNTIME_ROOT, useValue: runtimeRoot },
            { provide: XpertService, useValue: xpertService },
            { provide: PublishedXpertAccessService, useValue: access },
            { provide: AgentMiddlewareRegistry, useValue: registry },
            { provide: ConnectorService, useValue: runtimeFactory },
            { provide: ConnectorActionsRuntimeService, useValue: connectorActions },
            { provide: ExecutionReviewService, useValue: review },
            { provide: ExecutionObservationService, useValue: observation },
            { provide: SkillEngineeringRuntimeService, useValue: {} },
            { provide: SkillManagementRuntimeService, useValue: management },
            { provide: getRepositoryToken(ChatConversation), useValue: { findOne: jest.fn() } },
            { provide: XpertProjectAccessService, useValue: projectAccess },
            { provide: XpertProjectXpertBindingService, useValue: { isSameXpert: jest.fn() } },
            { provide: VOLUME_CLIENT, useValue: {} },
            { provide: CommandBus, useValue: { execute: jest.fn() } },
            { provide: QueryBus, useValue: { execute: jest.fn().mockResolvedValue([]) } },
            {
                provide: ApplicationRuntimeService,
                useValue: {
                    resolveInstallation: async () => null
                }
            },
            {
                provide: XpertProfileIdentityService,
                useValue: {
                    resolve: jest.fn(async () => ({
                        instanceId: xpert.id,
                        currentId: xpert.id,
                        versionIds: [xpert.id]
                    }))
                }
            }
        ]
    }).compile()
    module.get(ViewCapabilityStrategyRegistry).onModuleInit()
    const definition = module.get(AgentViewHostDefinition)
    const resolver = module.get(ViewMiddlewareRuntimeService)
    const context: XpertResolvedViewHostContext = {
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        workspaceId: 'workspace',
        hostType: 'agent',
        hostId: 'assistant',
        slots: definition.slots
    }
    const input = { context, provider: middlewareName, requiredFeature: feature }
    const invoke = <T>(grant: Partial<PluginViewInvocation>, work: () => T) =>
        withPluginCaller(
            source,
            { userId: 'user', tenantId: 'tenant', organizationId: 'org' },
            work,
            undefined,
            owner,
            {
                context,
                key,
                features: [feature],
                operation: ViewOperations.ReadData,
                isDraft: false,
                restricted: false,
                ...grant
            }
        )
    const service = {
        resolve: (args: ViewMiddlewareRuntimeInput) =>
            invoke({ context: args.context, isDraft: !!args.isDraft }, () => resolver.resolve(args))
    }
    const use = (grant: Partial<PluginViewInvocation>, work: (result: ViewMiddlewareRuntimeResult) => void) =>
        invoke(grant, async () => work(await resolver.resolve(input)))
    return {
        xpert,
        xpertService,
        access,
        registry,
        runtimeFactory,
        connectorActions,
        actions,
        definition,
        service,
        context,
        projectAccess,
        invoke,
        input,
        resolver,
        use,
        credential,
        review,
        observation,
        management
    }
}

describe('View middleware runtime authorization', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
    })
    afterEach(() => jest.restoreAllMocks())

    describe('middleware options', () => {
        // No outer default: legacy providers must receive usable options from the host.
        const schema = z.object({ mode: z.enum(['demo', 'live']).optional() }).strict()

        async function resolveStoredOptions(options: unknown) {
            const f = await fixture()
            // Reproduce persisted nodes, including historical graphs with no options property.
            f.xpert.graph = JSON.parse(
                JSON.stringify({
                    ...f.xpert.graph,
                    nodes: f.xpert.graph.nodes.map((node) =>
                        node.key === 'maps' ? { ...node, entity: { ...node.entity, options } } : node
                    )
                })
            )
            const savedGraph = JSON.stringify(f.xpert.graph)
            const input = { context: f.context, provider: PROVIDER, requiredFeature: FEATURE }
            const result = await f.service.resolve(input)
            expect(result.context.node.options).toBe(result.options)
            expect(JSON.stringify(f.xpert.graph)).toBe(savedGraph)
            return { ...f, input, result }
        }

        it.each([
            { label: 'omitted options', options: undefined },
            { label: 'empty options', options: {} },
            { label: 'valid options', options: { mode: 'live' } }
        ])('provides $label to a strict View provider', async ({ options }) => {
            const f = await resolveStoredOptions(options)
            expect(schema.parse(f.result.options)).toEqual(options === undefined ? {} : options)
            if (options === undefined) {
                expect(f.xpert.graph.nodes.find((node) => node.key === 'maps').entity).not.toHaveProperty('options')
                const next = await f.service.resolve(f.input)
                expect(next.options).toEqual({})
                expect(next.options).not.toBe(f.result.options)
                expect(next.context.node.options).toBe(next.options)
            }
        })

        it.each(
            [null, false, 0, '', [], { mode: null }, { mode: 1 }, { mode: 'invalid' }, { unexpected: true }].map(
                (options) => ({ options })
            )
        )('preserves invalid options for View provider validation: $options', async ({ options }) => {
            const { result } = await resolveStoredOptions(options)
            expect(result.options).toEqual(options)
            expect(() => schema.parse(result.options)).toThrow(z.ZodError)
        })
    })

    it('authorizes the View without constructing credentials or serializing graph settings', async () => {
        const f = await fixture()
        const result = await f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
        expect(f.access.getAccessiblePublishedXpert).toHaveBeenCalledWith('assistant')
        expect(result.options).toEqual({ mode: 'demo' })
        expect(result.context).toMatchObject({
            xpertId: 'assistant',
            tenantId: 'tenant',
            userId: 'user',
            agentKey: 'agent'
        })
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
        const view = await f.definition.resolve('assistant')
        expect(JSON.stringify(view)).not.toContain('pinned-amap')
        expect(JSON.stringify(view)).not.toContain('"mode"')
        expect(ViewMiddlewareRuntimeCapability.id).toBe('platform.view.middleware-runtime')
    })

    it('passes the freshly resolved project role even when the View remembers a manager grant', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-draft',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review',
            draft
        )
        const projectId = 'project'
        const context: XpertResolvedViewHostContext = {
            ...f.context,
            runtimeScope: {
                projectId,
                conversationId: null,
                dataScopeKey: 'project:project',
                projectAccess: toProjectViewAccess('manager', 'active'),
                workspaceFiles: { catalog: 'projects', scopeId: projectId }
            }
        }
        for (const role of ['manager', 'member'] as const) {
            f.projectAccess.assertCanUseXpert.mockResolvedValueOnce({
                project: { id: projectId, status: 'active' },
                role
            })
            const result = f.service.resolve({ ...f.input, context })
            if (role === 'manager') await expect(result).resolves.toBeDefined()
            else await expect(result).rejects.toThrow(ForbiddenException)
        }
        expect(f.review.forView).toHaveBeenCalledTimes(1)
        expect(f.review.forView).toHaveBeenCalledWith(expect.objectContaining({ projectId }), {
            feature: 'customer-intent.review',
            projectAccess: toProjectViewAccess('manager', 'active')
        })
    })

    it('limits a review submission to the declared target and the live manager grant', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-draft',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review',
            draft
        )
        f.context.runtimeScope = {
            projectId: 'project',
            conversationId: null,
            dataScopeKey: 'project:project',
            projectAccess: toProjectViewAccess('manager', 'active'),
            workspaceFiles: { catalog: 'projects', scopeId: 'project' }
        }
        f.projectAccess.assertCanUseXpert.mockResolvedValue({
            project: { id: 'project', status: 'active' },
            role: 'manager'
        })
        await f.use({ operation: ViewOperations.ExecuteAction, actionKey: 'submit' }, ({ context }) => {
            const api = context.runtime.capabilities!.require(ExecutionReviewRuntimeCapability)
            expect(Object.keys(api)).toEqual(['submit'])
            expect(() => Reflect.apply(api.submit, api, ['other', {}])).toThrow(ForbiddenException)
            Reflect.apply(api.submit, api, ['assistant.customer_service_intent', {}])
        })
        expect(f.review.forView.mock.results[0].value.submit).toHaveBeenCalledTimes(1)
    })
    it('exposes only declared review reads during a ReadData callback', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-draft',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review',
            draft
        )
        f.context.runtimeScope = {
            projectId: 'project',
            conversationId: null,
            dataScopeKey: 'project:project',
            projectAccess: toProjectViewAccess('manager', 'active'),
            workspaceFiles: { catalog: 'projects', scopeId: 'project' }
        }
        f.projectAccess.assertCanUseXpert.mockResolvedValue({
            project: { id: 'project', status: 'active' },
            role: 'manager'
        })
        await f.use({ operation: ViewOperations.ReadData }, ({ context }) => {
            const api = context.runtime.capabilities!.require(ExecutionReviewRuntimeCapability)
            expect(Object.keys(api)).toEqual(['list', 'get'])
            expect(api.submit).toBeUndefined()
        })
    })
    it('does not expose review when an explicit plugin permission omits it', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-execution-observability',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review',
            timeline
        )
        await f.use({}, ({ context }) => {
            expect(context.runtime.capabilities!.has(ExecutionReviewRuntimeCapability)).toBe(false)
        })
    })
    it('keeps the legacy review business API without granting unrelated capabilities', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-legacy-review',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review'
        )
        f.context.runtimeScope = {
            projectId: 'project',
            conversationId: null,
            dataScopeKey: 'project:project',
            projectAccess: toProjectViewAccess('manager', 'active'),
            workspaceFiles: { catalog: 'projects', scopeId: 'project' }
        }
        f.projectAccess.assertCanUseXpert.mockResolvedValue({
            project: { id: 'project', status: 'active' },
            role: 'manager'
        })
        await f.use({ operation: ViewOperations.ReadData }, ({ context }) => {
            const api = context.runtime.capabilities!.require(ExecutionReviewRuntimeCapability)
            expect(Object.keys(api)).toEqual(['list', 'get'])
            expect(context.runtime.capabilities!.has(ConnectorRuntimeCapability)).toBe(false)
        })
    })
    it('expires a detached review method with the callback lease', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-draft',
            'customer-intent-review',
            'customer-intent.review',
            'intent-review',
            draft
        )
        f.context.runtimeScope = {
            projectId: 'project',
            conversationId: null,
            dataScopeKey: 'project:project',
            projectAccess: toProjectViewAccess('manager', 'active'),
            workspaceFiles: { catalog: 'projects', scopeId: 'project' }
        }
        f.projectAccess.assertCanUseXpert.mockResolvedValue({
            project: { id: 'project', status: 'active' },
            role: 'manager'
        })
        let detached: ((target: string, execution: string) => Promise<unknown>) | undefined
        await f.use({ operation: ViewOperations.ReadData }, ({ context }) => {
            detached = context.runtime.capabilities!.require(ExecutionReviewRuntimeCapability).get
        })
        expect(() => detached!('assistant.customer_service_intent', 'execution')).toThrow(ForbiddenException)
    })
    it.each([
        ['wrong provider', 'other-review', 'customer-intent.review'],
        ['wrong feature', 'customer-intent-review', 'other-feature']
    ])('does not bind review for %s', async (_label, provider, feature) => {
        const f = await fixture('@xpert-ai/plugin-draft', provider, feature, 'intent-review', draft)
        await f.use({ context: f.context }, ({ context }) => {
            expect(context.runtime.capabilities!.has(ExecutionReviewRuntimeCapability)).toBe(false)
        })
    })
    it('rechecks revoked published access on each call', async () => {
        const f = await fixture()
        await f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
        f.access.getAccessiblePublishedXpert.mockRejectedValue(new ForbiddenException())
        await expect(
            f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
        ).rejects.toThrow(ForbiddenException)
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })

    it.each(['tenantId', 'organizationId', 'userId'] as const)(
        'rejects a stale or substituted %s before graph resolution',
        async (field) => {
            const f = await fixture()
            f.context[field] = 'other'
            await expect(
                f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
            ).rejects.toThrow(ForbiddenException)
            expect(f.xpertService.findOneByIdWithinTenant).not.toHaveBeenCalled()
        }
    )

    it.each(['tenantId', 'organizationId', 'workspaceId'] as const)(
        'rejects a graph with a different %s',
        async (field) => {
            const f = await fixture()
            f.xpert[field] = 'other'
            await expect(
                f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
            ).rejects.toThrow(ForbiddenException)
            expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
        }
    )

    it('rejects removed and ambiguous middleware connections', async () => {
        const f = await fixture()
        f.xpert.graph = graph([])
        await expect(
            f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
        ).rejects.toThrow(ForbiddenException)
        f.xpert.graph = graph([middleware('one'), middleware('two')])
        await expect(
            f.service.resolve({ context: f.context, provider: PROVIDER, requiredFeature: FEATURE })
        ).rejects.toThrow(ForbiddenException)
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })

    it('requires the selected provider itself to own the Feature', async () => {
        const f = await fixture()
        f.xpert.graph = graph([middleware('maps'), middleware('other', 'unrelated')])
        await expect(
            f.service.resolve({ context: f.context, provider: 'unrelated', requiredFeature: FEATURE })
        ).rejects.toThrow(ForbiddenException)
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })

    it('does not grant connectors from disconnected graph nodes', async () => {
        const f = await fixture()
        f.xpert.graph = graph([middleware('maps', PROVIDER, { mode: 'live' })])
        f.xpert.graph.nodes.push(middleware('unconnected', 'ConnectorMiddleware', { provider: 'amap' }))
        await f.use({ queryOperation: 'search' }, ({ context }) =>
            expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(false)
        )
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })

    it('never grants shared bindings simply because they exist in the project or workspace', async () => {
        const f = await fixture()
        f.xpert.graph = graph([middleware('maps')])
        f.projectAccess.assertCanUseXpert.mockResolvedValue({
            project: { id: 'project-1', status: 'active' },
            role: 'editor'
        })
        const context: XpertResolvedViewHostContext = {
            ...f.context,
            runtimeScope: {
                projectId: 'project-1',
                conversationId: null,
                dataScopeKey: 'project:project-1',
                projectAccess: toProjectViewAccess('editor', 'active'),
                workspaceFiles: { catalog: 'projects', scopeId: 'project-1' }
            }
        }

        await f.service.resolve({ context, provider: PROVIDER, requiredFeature: FEATURE })

        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
    it('only binds the configured live Connector connection for declared View operations and revokes the detached method', async () => {
        const permissions: Permissions = [
            { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
            {
                type: 'runtime',
                capability: ConnectorRuntimeCapability.id,
                operations: ['getConnectorCredential']
            }
        ]
        const f = await fixture('@xpert-ai/plugin-maps', PROVIDER, FEATURE, 'maps-explorer', permissions)
        f.xpert.graph = graph([
            middleware('maps', PROVIDER, { mode: 'live', provider: 'amap', connectorId: 'map' }),
            middleware('connector', 'ConnectorMiddleware', {
                provider: 'amap',
                connectorId: 'map',
                exposeTools: false
            }),
            middleware('mail', 'ConnectorMiddleware', { provider: 'mail' })
        ])
        for (const grant of [
            {},
            { operation: ViewOperations.ReadEntry },
            { operation: ViewOperations.ExecuteAction, actionKey: 'other' }
        ]) {
            await f.use(grant, ({ context }) =>
                expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(
                    grant.operation !== ViewOperations.ReadEntry
                )
            )
        }
        const input = { workspaceId: 'workspace', provider: 'amap', connectorId: 'map' }
        let late: (() => unknown) | undefined
        for (const grant of [
            { queryOperation: 'search' },
            { operation: ViewOperations.ExecuteAction, actionKey: 'maps.detail' }
        ]) {
            await f.use(grant, ({ context }) => {
                const api = context.runtime.capabilities!.require(ConnectorRuntimeCapability)
                expect(Object.keys(api)).toEqual(['getConnectorCredential'])
                for (const change of [
                    { provider: 'mail' },
                    { workspaceId: 'other' },
                    { bindingId: 'other' },
                    { connectorId: 'other' }
                ]) {
                    expect(() => api.getConnectorCredential({ ...input, ...change })).toThrow(ForbiddenException)
                }
                api.getConnectorCredential(input)
                late = () => api.getConnectorCredential(input)
            })
            expect(late).toThrow(ForbiddenException)
        }
        expect(f.credential).toHaveBeenCalledTimes(2)
        expect(f.runtimeFactory.createScopedApi).toHaveBeenCalledWith(
            expect.objectContaining({ connectorBindingIds: ['map'], connectorProviders: [] })
        )
    })
    it('does not expose Connector credentials through the legacy View path', async () => {
        const f = await fixture()
        f.xpert.graph = graph([
            middleware('maps', PROVIDER, { mode: 'live', provider: 'amap', connectorId: 'map' }),
            middleware('connector', 'ConnectorMiddleware', { provider: 'amap', connectorId: 'map' })
        ])
        await f.use({ queryOperation: 'search' }, ({ context }) =>
            expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(false)
        )
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
    it('requires the Connector credential operation in an explicit runtime permission', async () => {
        const f = await fixture('@xpert-ai/plugin-maps', PROVIDER, FEATURE, 'maps-explorer', [
            { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] }
        ])
        f.xpert.graph = graph([
            middleware('maps', PROVIDER, { mode: 'live', provider: 'amap', connectorId: 'map' }),
            middleware('connector', 'ConnectorMiddleware', { provider: 'amap', connectorId: 'map' })
        ])
        await f.use({ queryOperation: 'search' }, ({ context }) =>
            expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(false)
        )
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
    it('keeps integration-only historical plugins on the legacy path without credentials', async () => {
        const f = await fixture('@xpert-ai/plugin-maps', PROVIDER, FEATURE, 'maps-explorer', [
            { type: 'integration', service: 'amap', operations: ['read'] }
        ])
        f.xpert.graph = graph([
            middleware('maps', PROVIDER, { mode: 'live', provider: 'amap', connectorId: 'map' }),
            middleware('connector', 'ConnectorMiddleware', { provider: 'amap', connectorId: 'map' })
        ])
        await f.use({ queryOperation: 'search' }, ({ context }) =>
            expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(false)
        )
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
    it('uses graph-authorized unpinned providers without coupling to a plugin provider alias', async () => {
        const permissions: Permissions = [
            { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
            {
                type: 'runtime',
                capability: ConnectorRuntimeCapability.id,
                operations: ['getConnectorCredential']
            }
        ]
        const f = await fixture('@xpert-ai/plugin-maps', PROVIDER, FEATURE, 'maps-explorer', permissions)
        f.xpert.graph = graph([
            middleware('maps', PROVIDER, { mode: 'live', provider: 'tencent' }),
            middleware('connector', 'ConnectorMiddleware', { provider: 'tencent-map' })
        ])

        await f.use({ queryOperation: 'search' }, async ({ context }) => {
            const api = context.runtime.capabilities!.require(ConnectorRuntimeCapability)
            await api.getConnectorCredential({ workspaceId: 'workspace', provider: 'tencent-map' })
            expect(() => api.getConnectorCredential({ workspaceId: 'workspace', provider: 'amap' })).toThrow(
                ForbiddenException
            )
        })

        expect(f.runtimeFactory.createScopedApi).toHaveBeenCalledWith(
            expect.objectContaining({ connectorBindingIds: [], connectorProviders: ['tencent-map'] })
        )
    })
    it('binds Connector Actions per callback and applies declared operations', async () => {
        const permissions: Permissions = [
            { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
            { type: 'runtime', capability: ConnectorActionsRuntimeCapability.id, operations: ['listActions'] }
        ]
        const f = await fixture('@xpert-ai/plugin-maps', PROVIDER, FEATURE, 'maps-explorer', permissions)
        let first: object | undefined
        let late: (() => unknown) | undefined
        await f.use({ queryOperation: 'search' }, ({ context }) => {
            first = context.runtime.capabilities!.require(ConnectorActionsRuntimeCapability)
            expect(Object.keys(first)).toEqual(['listActions'])
            late = () => (first as { listActions: (target: object) => unknown }).listActions({})
        })
        expect(late).toThrow(ForbiddenException)
        await f.use({ operation: ViewOperations.ExecuteAction, actionKey: 'maps.detail' }, ({ context }) => {
            const second = context.runtime.capabilities!.require(ConnectorActionsRuntimeCapability)
            expect(Object.keys(second)).toEqual(['listActions'])
            expect(second).not.toBe(first)
        })
        expect(f.connectorActions.createScopedApi).toHaveBeenCalledTimes(2)
    })
    it('keeps the complete Connector Actions business API for a legacy plugin without declarations', async () => {
        const f = await fixture()
        await f.use({ operation: ViewOperations.ExecuteAction, actionKey: 'maps.detail' }, ({ context }) => {
            expect(Object.keys(context.runtime.capabilities!.require(ConnectorActionsRuntimeCapability))).toEqual([
                'listActions',
                'invoke'
            ])
        })
    })
    describe('connector action compatibility from PR #1541', () => {
        const capability = ConnectorActionsRuntimeCapability
        const action = { operation: ViewOperations.ExecuteAction, actionKey: 'sync' }
        const setup = (operations: string[]) =>
            fixture('external', 'inbox', 'messages', 'inbox-view', [
                { type: 'runtime', capability: ViewMiddlewareRuntimeCapability.id, operations: ['resolve'] },
                { type: 'runtime', capability: capability.id, operations }
            ])

        it('binds declared actions to enabled graph nodes and revokes detached methods', async () => {
            const f = await setup(['listActions', 'invoke', 'forAssistant'])
            f.xpert.graph = graph([
                middleware('inbox', 'inbox'),
                middleware('account', 'ConnectorMiddleware', { provider: 'mail', connectorId: 'account-1' }),
                middleware('calendar', 'ConnectorMiddleware', { provider: 'calendar' })
            ])
            f.xpert.graph.nodes.push(middleware('unused', 'ConnectorMiddleware', { provider: 'other' }))
            const request = { provider: 'mail', bindingId: 'account-1', action: 'sync' }
            let late: (() => unknown) | undefined
            await f.use(action, async ({ context }) => {
                const api = context.runtime.capabilities!.require(capability)
                expect(Object.keys(api).sort()).toEqual(['invoke', 'listActions'])
                expect(context.runtime.capabilities!.has(ConnectorRuntimeCapability)).toBe(false)
                await api.listActions({ provider: 'calendar' })
                const invoke = api.invoke
                await invoke(request)
                late = () => invoke(request)
            })
            expect(late).toThrow(ForbiddenException)
            expect(f.actions.listActions).toHaveBeenCalledWith({ provider: 'calendar' })
            expect(f.actions.invoke).toHaveBeenCalledTimes(1)
            expect(f.actions.invoke).toHaveBeenCalledWith(request)
            expect(f.connectorActions.createScopedApi.mock.calls[0][0]).toMatchObject({
                tenantId: 'tenant',
                organizationId: 'org',
                userId: 'user',
                workspaceId: 'workspace',
                xpertId: 'assistant',
                agentKey: 'agent',
                viewHost: { type: 'agent', id: 'assistant' },
                connectorBindingIds: ['account-1'],
                connectorProviders: ['calendar']
            })
            expect(f.connectorActions.createScopedApi.mock.calls[0][1]).toBeUndefined()
        })

        it('requires an explicit grant and a connected node even for an owned middleware', async () => {
            for (const f of [await fixture('external', 'inbox', 'messages', 'inbox-view', [timeline[0]])]) {
                await f.use(action, ({ context }) => expect(context.runtime.capabilities!.has(capability)).toBe(false))
                expect(f.connectorActions.createScopedApi).not.toHaveBeenCalled()
            }
            const f = await setup(['invoke'])
            f.xpert.graph = graph([middleware('inbox', 'inbox')])
            f.xpert.graph.nodes.push(middleware('detached', 'ConnectorMiddleware', { provider: 'mail' }))
            await f.use(action, ({ context }) => expect(context.runtime.capabilities!.has(capability)).toBe(false))
            expect(f.connectorActions.createScopedApi).not.toHaveBeenCalled()
        })

        it('carries the authorized project into the interactive connector scope', async () => {
            const f = await setup(['invoke'])
            const projectId = 'project'
            const context: XpertResolvedViewHostContext = {
                ...f.context,
                runtimeScope: {
                    projectId,
                    conversationId: null,
                    dataScopeKey: 'project:project',
                    projectAccess: toProjectViewAccess('editor', 'active'),
                    workspaceFiles: { catalog: 'projects', scopeId: projectId }
                }
            }
            f.projectAccess.assertCanUseXpert.mockResolvedValue({
                project: { id: projectId, status: 'active' },
                role: 'editor'
            })
            await f.invoke({ ...action, context }, () => f.resolver.resolve({ ...f.input, context }))
            expect(f.connectorActions.createScopedApi.mock.calls[0][0].projectId).toBe(projectId)
        })

        it('uses only the authorized draft graph when previewing a View', async () => {
            const f = await setup(['listActions'])
            const draftGraph = graph([
                middleware('inbox', 'inbox'),
                middleware('draft-account', 'ConnectorMiddleware', { provider: 'calendar' })
            ])
            f.xpert.draft = { ...draftGraph, team: { agent } }
            const input = { ...f.input, isDraft: true }
            await expect(f.service.resolve(input)).rejects.toThrow(ForbiddenException)
            expect(f.connectorActions.createScopedApi).not.toHaveBeenCalled()
            jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
            await f.service.resolve(input)
            expect(f.connectorActions.createScopedApi.mock.calls[0][1]).toMatchObject({
                connectorBindingIds: [],
                connectorProviders: ['calendar'],
                pinnedProviders: new Map()
            })
        })

        it('intersects declared operations with the current View operation', async () => {
            const f = await setup(['listActions', 'invoke'])
            await f.use({}, ({ context }) =>
                expect(Object.keys(context.runtime.capabilities!.require(capability))).toEqual(['listActions'])
            )
            for (const operation of [ViewOperations.ReadEntry, ViewOperations.ExecuteAction]) {
                await f.use({ operation }, ({ context }) =>
                    expect(context.runtime.capabilities!.has(capability)).toBe(false)
                )
            }
            const background = await setup(['forAssistant'])
            await background.use(action, ({ context }) =>
                expect(context.runtime.capabilities!.has(capability)).toBe(false)
            )
            expect(background.connectorActions.createScopedApi).not.toHaveBeenCalled()
            const invokeOnly = await setup(['invoke'])
            await invokeOnly.use({}, ({ context }) => expect(context.runtime.capabilities!.has(capability)).toBe(false))
            expect(invokeOnly.connectorActions.createScopedApi).not.toHaveBeenCalled()
            for (const method of ['listActions', 'invoke']) {
                const limited = await setup([method])
                await limited.use(action, ({ context }) =>
                    expect(Object.keys(context.runtime.capabilities!.require(capability))).toEqual([method])
                )
            }
        })
    })
    it('does not let a different plugin claim Maps by declaring its feature', async () => {
        const f = await fixture('other')
        f.xpert.graph = graph([middleware('maps', PROVIDER, { mode: 'live' })])
        await f.use({ queryOperation: 'search' }, ({ context }) =>
            expect(context.runtime.capabilities?.has(ConnectorRuntimeCapability)).toBe(false)
        )
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
    it('rejects replaced contexts, injected draft, restricted calls, undeclared features and foreign middleware', async () => {
        const f = await fixture()
        await expect(f.resolver.resolve(f.input)).rejects.toThrow(ForbiddenException)
        for (const grant of [
            { context: { ...f.context } },
            { isDraft: true },
            { restricted: true },
            { features: [] }
        ]) {
            await expect(f.use(grant, jest.fn())).rejects.toThrow(ForbiddenException)
        }
        expect(f.xpertService.findOneByIdWithinTenant).not.toHaveBeenCalled()
        f.registry.get.mockReturnValue({ meta: { features: [FEATURE] } })
        await expect(f.use({}, jest.fn())).rejects.toThrow(ForbiddenException)
    })
    it('rejects a middleware selected from a different installation even with matching metadata', async () => {
        const f = await fixture(
            'external',
            'execution_observability.analytics',
            'execution-observability',
            'timeline',
            timeline
        )
        const strategy = f.registry.get('execution_observability.analytics')
        recordProviderOrigin(strategy, { name: 'external', scopeKey: 'other', version: '1', active: () => true })
        f.registry.getSource.mockReturnValue({ kind: 'plugin', pluginName: 'external', scopeKey: 'other' })
        await expect(f.use({}, jest.fn())).rejects.toThrow(ForbiddenException)
        expect(f.observation.createScopedApi).not.toHaveBeenCalled()
    })
    it('separates skill query, setup and actions', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-skill-engineering',
            'SkillEngineering',
            'skill_engineering.coordinate',
            'workbench',
            skills
        )
        await f.use({}, ({ context }) => {
            const c = context.runtime.capabilities!
            expect(c.has(SkillEngineeringManagementRuntimeCapability)).toBe(false)
            expect(c.require(SkillEngineeringRuntimeCapability).triage).toBeUndefined()
        })
        await f.use({ screen: 'setup' }, ({ context }) => {
            const api = context.runtime.capabilities!.require(SkillEngineeringManagementRuntimeCapability)
            expect(Object.keys(api)).toEqual(['registrationOptions'])
            expect(() => api.registrationOptions('other')).toThrow(ForbiddenException)
        })
        await f.use({ operation: ViewOperations.ExecuteAction, actionKey: 'feedback' }, ({ context }) => {
            expect(Object.keys(context.runtime.capabilities!.require(SkillEngineeringRuntimeCapability))).toEqual([
                'feedback',
                'choose',
                'verify',
                'triage'
            ])
        })
    })
    it('shares declared observation reads across actions but denies entry callbacks', async () => {
        const f = await fixture(
            '@xpert-ai/plugin-execution-observability',
            'execution_observability.analytics',
            'execution-observability',
            'timeline',
            timeline
        )
        await f.use({ operation: ViewOperations.ReadEntry }, ({ context }) =>
            expect(context.runtime.capabilities!.has(ExecutionObservabilityRuntimeCapability)).toBe(false)
        )
        expect(f.observation.createScopedApi).not.toHaveBeenCalled()
        await f.use({ operation: ViewOperations.ExecuteAction, actionKey: 'analyze' }, ({ context }) =>
            expect(Object.keys(context.runtime.capabilities!.require(ExecutionObservabilityRuntimeCapability))).toEqual(
                ['get', 'query', 'summary', 'overview', 'workspaces', 'conversations']
            )
        )
    })

    it('applies the same permissions to a connected external provider and keeps legacy business access', async () => {
        for (const permissions of [timeline, undefined]) {
            const f = await fixture(
                'external',
                'execution_observability.analytics',
                'execution-observability',
                'timeline',
                permissions
            )
            await f.use({}, ({ context }) => {
                expect(
                    context.runtime.capabilities!.require(ExecutionObservabilityRuntimeCapability).summary
                ).toBeDefined()
                expect(context.runtime.capabilities!.has(ConnectorRuntimeCapability)).toBe(false)
            })
        }
    })

    it('requires both resolver and business operations for a declared plugin', async () => {
        const setup = (permissions: Permissions) =>
            fixture('external', 'execution_observability.analytics', 'execution-observability', 'timeline', permissions)
        const missing = await setup([timeline[1]])
        await expect(missing.use({}, () => undefined)).rejects.toThrow(ForbiddenException)
        expect(missing.observation.createScopedApi).not.toHaveBeenCalled()
        const resolver = await setup([timeline[0]])
        await resolver.use({}, ({ context }) =>
            expect(context.runtime.capabilities!.has(ExecutionObservabilityRuntimeCapability)).toBe(false)
        )
        const limited = await setup([timeline[0], { ...timeline[1], operations: ['summary'] }])
        await limited.use({ operation: ViewOperations.ExecuteAction, actionKey: 'new-action' }, ({ context }) =>
            expect(Object.keys(context.runtime.capabilities!.require(ExecutionObservabilityRuntimeCapability))).toEqual(
                ['summary']
            )
        )
    })

    it('resolves draft options and grants together only after authoring authorization', async () => {
        const f = await fixture()
        const draftGraph = graph([
            middleware('maps-draft', PROVIDER, { mode: 'live', provider: 'tencent' }),
            middleware('connector-draft', 'ConnectorMiddleware', { provider: 'tencent-map' })
        ])
        f.xpert.draft = { ...draftGraph, team: { agent } }
        const input = { context: f.context, provider: PROVIDER, requiredFeature: FEATURE, isDraft: true }
        await expect(f.service.resolve(input)).rejects.toThrow(ForbiddenException)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const result = await f.service.resolve(input)
        expect(f.xpertService.assertCanAuthorById).toHaveBeenCalledWith('assistant', 'workspace')
        expect(result.options).toEqual({ mode: 'live', provider: 'tencent' })
        expect(f.runtimeFactory.createScopedApi).not.toHaveBeenCalled()
    })
})
