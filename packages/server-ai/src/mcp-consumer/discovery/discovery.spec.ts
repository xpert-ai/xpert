import { RequestContext, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import {
    AIPermissionsEnum,
    type IApiPrincipal,
    SecretTokenBindingType,
    UserType,
    WorkflowNodeTypeEnum,
    XpertToolsetCategoryEnum
} from '@xpert-ai/contracts'
import { ResolveClientSecretPrincipalQuery } from '@xpert-ai/server-core'
import { ResolveClientSecretPrincipalHandler } from '../../ai/queries/handlers/resolve-client-secret-principal.handler'
import { verifiedCredentialBinding } from '../../../../server/src/secret-token/verified-credential-binding'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { Annotation, Command, MemorySaver, START, StateGraph } from '@langchain/langgraph'
import * as mcpTransport from '../../xpert-toolset/provider/mcp/types'
import { McpConsumerOAuthService } from '../auth/mcp-consumer-oauth.service'
import { McpDiscoveryController } from './discovery.controller'
import { McpDiscoveryHandler, remoteServers } from './discovery.handler'
import { McpDiscoveryQuery, McpConnectorsQuery, McpTemplatesQuery } from './discovery.query'
import { randomUUID } from 'node:crypto'
import { emitMessageWidget } from '../../chat-message/widgets/message-widget-stream'
import { accessWidget } from './access-widget'
import type { McpAccessWidgets } from './access-widgets'
import { McpDiscoveryMiddleware } from './discovery.middleware'
import { DISCOVERY_CONTEXT } from './discovery-context'
import { MCP_DISCOVERY } from './discovery.capability'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { MCPToolset } from '../../xpert-toolset/provider/mcp/mcp-toolset'

const id = 'a7d95aeb-286c-4bd4-bd08-4e9be2673d89'
const scope = { userId: 'me', workspaceId: 'space', organizationId: 'org', tenantId: 'tenant', xpertId: 'assistant' }

async function chatkitSession() {
    const user = { id: scope.userId, tenantId: scope.tenantId, type: UserType.USER }
    const resolver = new ResolveClientSecretPrincipalHandler(
        Object.assign(Object.create(null), { findOneByIdWithinTenant: async () => user }),
        Object.create(null),
        Object.create(null)
    )
    const principal = await resolver.execute(
        new ResolveClientSecretPrincipalQuery(
            verifiedCredentialBinding({
                id: 'session',
                type: SecretTokenBindingType.USER_XPERT,
                token: 'not-forwarded',
                entityId: scope.xpertId,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                createdById: scope.userId,
                validUntil: new Date(Date.now() + 60_000)
            })
        )
    )
    if (!principal) throw new Error('ChatKit principal missing')
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
    return principal
}

function setup(workspaceAccess?: XpertWorkspaceAccessService) {
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('me')
    jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
    const server = { type: 'http', url: 'https://example.test/mcp', auth: { type: 'oauth', binding: 'user' } }
    const item = {
        id,
        name: 'GitHub',
        workspaceId: 'space',
        organizationId: 'org',
        tenantId: 'tenant',
        category: XpertToolsetCategoryEnum.MCP,
        schema: JSON.stringify({ mcpServers: { '': server } }),
        tools: [{ name: 'list_issues' }, { name: 'delete', disabled: true }, { name: 'explicit' }]
    }
    const repository = { find: jest.fn().mockResolvedValue([item]) }
    const capabilities = { canWrite: true, canRun: true, canManage: true }
    const access = {
        assertCanRun: jest.fn().mockResolvedValue({
            workspace: { id: 'space', ownerId: 'me', organizationId: 'org', tenantId: 'tenant' },
            capabilities
        }),
        getCapabilities: jest.fn().mockResolvedValue(capabilities)
    }
    const oauth = { status: jest.fn().mockResolvedValue({ status: 'disconnected', authorizationUrl: 'private' }) }
    const candidates: import('./discovery.query').McpCandidate[] = []
    const bindings = [{ id: 'binding', provider: 'git', canManage: true, connected: false }]
    const queries = {
        execute: jest.fn(async (query) => {
            if (query instanceof McpConnectorsQuery) return { candidates, bindings }
            if (query instanceof McpTemplatesQuery) return [{ id: 'template:git', name: 'GitHub' }]
        })
    }
    const handler = new McpDiscoveryHandler(
        Object.assign(Object.create(null), repository),
        workspaceAccess ?? Object.assign(Object.create(null), access),
        Object.assign(Object.create(null), oauth),
        Object.assign(Object.create(null), queries)
    )
    const invoke = jest.fn().mockResolvedValue('issues')
    const tools = ['list_issues', 'delete', 'unknown', 'explicit'].map(
        (name) =>
            new DynamicStructuredTool({
                name,
                description: 'issues',
                schema: { type: 'object' as const, properties: {} },
                metadata: { mcpExplicit: name === 'explicit' },
                func: invoke
            })
    )
    const instance = new MCPToolset(item)
    const init = jest.spyOn(instance, 'initTools').mockResolvedValue(tools)
    const close = jest.spyOn(instance, 'close').mockResolvedValue(undefined)
    const load = jest.fn().mockResolvedValue([instance])
    const show = jest.fn(async (..._args: Parameters<McpAccessWidgets['show']>) => randomUUID())
    const middleware = new McpDiscoveryMiddleware(
        Object.assign(Object.create(null), { execute: (query: McpDiscoveryQuery) => handler.execute(query) }),
        Object.assign(Object.create(null), { execute: load }),
        Object.assign(Object.create(null), { show, claim: jest.fn().mockResolvedValue(true) })
    )
    const bound = new Set<string>()
    const context: IAgentMiddlewareContext = {
        ...scope,
        conversationId: 'chat',
        executionId: 'run',
        tools: new Map(),
        node: { id: 'node', key: 'node', type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: MCP_DISCOVERY },
        runtime: {
            capabilities: Object.assign(Object.create(null), { get: () => ({}) }),
            async createModelClient() {
                throw new Error()
            },
            async wrapWorkflowNodeExecution(run) {
                return (await run({})).state
            }
        }
    }
    const registered = middleware.createMiddleware({}, { ...context, [DISCOVERY_CONTEXT]: { bound } }).tools
    const run = async (name: string, input: Record<string, unknown>) => {
        const tool = registered.find((t) => t.name === name)
        if (!tool) throw new Error('tool not registered')
        const result = await tool.invoke(input, { metadata: { tool_call_id: 'call1' } })
        return JSON.parse(String(result))
    }
    return {
        show,
        server,
        item,
        handler,
        repository,
        oauth,
        access,
        capabilities,
        bindings,
        candidates,
        bound,
        init,
        close,
        invoke,
        load,
        run
    }
}

describe('MCP discovery and authorization', () => {
    afterEach(() => jest.restoreAllMocks())

    it('prefers an installed provider for discovery without deriving a grant from the template name', async () => {
        const { handler, candidates, repository } = setup()
        repository.find.mockResolvedValue([])
        const provider = {
            id: 'provider:example',
            name: 'GitHub',
            url: 'https://example.test/mcp',
            connector: { provider: 'example', connected: false }
        }
        candidates.push(provider)
        await chatkitSession()
        const result = await handler.execute(new McpDiscoveryQuery(scope, undefined, 'github'))
        expect(result.services).toEqual([{ ...provider, action: 'configure', canShare: true, authType: undefined }])
        const template = await handler.execute(new McpDiscoveryQuery(scope, 'template:git'))
        expect(template.services[0].connector).toBeUndefined()
    })
    it('offers manual setup only when requested and returns no matches for an unknown service', async () => {
        const { run, handler, show } = setup()
        expect(await run('search_mcp_tools', { query: 'unknown-service' })).toEqual({ services: [] })
        expect(show).not.toHaveBeenCalled()
        expect((await handler.execute(new McpDiscoveryQuery(scope, 'setup:manual'))).services).toEqual([
            { id: 'setup:manual', name: 'MCP', action: 'configure', canShare: true }
        ])
    })

    async function customSetup(input: Record<string, unknown>) {
        const { run, repository, show, load, init, oauth } = setup()
        repository.find.mockResolvedValue([])
        await chatkitSession()
        const graph = new StateGraph(Annotation.Root({ output: Annotation<string>() }))
            .addNode('search', async () => ({
                output: JSON.stringify(await run('search_mcp_tools', input))
            }))
            .addEdge(START, 'search')
            .compile({ checkpointer: new MemorySaver() })
        const start = await graph.invoke({ output: '' }, { configurable: { thread_id: 'chatkit' } })
        expect(JSON.stringify(start)).toContain('configure_mcp_access')
        expect(show).toHaveBeenCalledTimes(1)
        expect(load).not.toHaveBeenCalled()
        expect(init).not.toHaveBeenCalled()
        expect(oauth.status).not.toHaveBeenCalled()
        const card = show.mock.calls[0][1]
        const widget = accessWidget({ ...card, nonce: randomUUID() }, 'en')
        return { card, widget, start }
    }

    it('offers the supplied public custom service as an editable draft before any network or OAuth action', async () => {
        const name = 'Example Docs'
        const url = 'https://docs.example.test/api/mcp'
        const { widget, start } = await customSetup({
            serviceId: 'setup:manual',
            setup: { name, url, authType: 'none' }
        })
        expect(JSON.stringify(start)).not.toContain(url)
        const components = widget.data.widgets[0].messages.flatMap((m) => m.surfaceUpdate?.components ?? [])
        expect(components.find((item) => item.component?.Button)).toMatchObject({
            component: {
                Button: {
                    action: {
                        name: 'mcp.access.configure',
                        context: [
                            { key: 'nonce' },
                            { key: 'identity', value: { literalString: 'none' } },
                            { key: 'name' },
                            { key: 'url' }
                        ]
                    }
                }
            }
        })
        expect(widget.data.widgets[0].messages).toContainEqual({
            dataModelUpdate: expect.objectContaining({
                contents: [
                    { key: 'name', valueString: name },
                    { key: 'url', valueString: url }
                ]
            })
        })
    })

    it.each([
        'http://docs.example.test/mcp',
        'https://key:secret@example.test/mcp',
        'https://docs.example.test/mcp?key=secret',
        'https://docs.example.test/mcp#secret'
    ])('leaves unsafe or nonpublic draft URLs out of the card (%s)', async (url) => {
        const { card, widget } = await customSetup({ serviceId: 'setup:manual', setup: { name: url, url } })
        expect(card.step).toMatchObject({ kind: 'configure', url: undefined })
        expect(JSON.stringify(widget)).not.toContain(url)
    })

    it('does not let draft parameters replace a catalog entry or its authentication policy', async () => {
        const { card, widget } = await customSetup({
            serviceId: 'template:git',
            setup: { name: 'Another server', url: 'https://other.example.test/mcp', authType: 'none' }
        })
        expect(card.name).toBe('GitHub')
        expect(JSON.stringify(widget)).not.toContain('other.example.test')
        expect(card.step).not.toHaveProperty('initialIdentity')
    })

    it('finds the unconfigured GitHub service and asks for setup from the signed-in ChatKit session', async () => {
        const { run, repository, load } = setup()
        repository.find.mockResolvedValue([])
        await chatkitSession()
        expect(await run('search_mcp_tools', {})).toEqual({
            services: [{ serviceId: 'template:git', name: 'GitHub', action: 'configure' }]
        })
        const graph = new StateGraph(Annotation.Root({ output: Annotation<string>() }))
            .addNode('search', async () => ({
                output: JSON.stringify(await run('search_mcp_tools', { query: 'github' }))
            }))
            .addEdge(START, 'search')
            .compile({ checkpointer: new MemorySaver() })
        const start = await graph.invoke({ output: '' }, { configurable: { thread_id: 'chatkit' } })
        expect(JSON.stringify(start)).toContain('configure_mcp_access')
        expect(JSON.stringify(start)).toContain('template:git')
        expect(load).not.toHaveBeenCalled()
    })

    it.each<[string, Partial<IApiPrincipal>]>([
        ['another assistant', { resourceScope: { kind: 'assistant', xpertId: 'other' } }],
        ['another account', { requestedUserId: 'other' }],
        ['another organization', { requestedOrganizationId: 'other' }],
        ['another tenant', { tenantId: 'other' }],
        ['expired session', { clientSecretExpiresAt: new Date(0) }],
        ['API key', { principalType: 'api_key' }],
        ['visitor', { clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT }],
        ['enterprise session', { clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT }],
        ['communication account', { type: UserType.COMMUNICATION }]
    ])('keeps the service catalog closed for %s', async (_label, overrides) => {
        const { run, repository } = setup()
        Object.assign(await chatkitSession(), overrides)
        expect(await run('search_mcp_tools', { query: 'github' })).toEqual({ status: 'access_denied', applied: false })
        expect(repository.find).not.toHaveBeenCalled()
    })

    it('uses membership for setup hints without widening the ChatKit runtime grant', async () => {
        const workspace = { id: 'space', tenantId: 'tenant', organizationId: 'org', ownerId: 'other', members: [] }
        const query = {
            select: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            limit: jest.fn().mockReturnThis(),
            getRawOne: async () => ({ workspaceId: scope.workspaceId, userId: scope.userId })
        }
        const access = new XpertWorkspaceAccessService(
            Object.assign(Object.create(null), {
                findOne: async () => workspace,
                manager: { createQueryBuilder: () => query }
            })
        )
        const { run, repository } = setup(access)
        await chatkitSession()
        const search = () => run('search_mcp_tools', { query: 'github' })
        expect(await search()).toMatchObject({ status: 'access_denied' })
        expect(repository.find).not.toHaveBeenCalled()
        Object.assign(workspace, { members: [{ id: 'me' }] })
        repository.find.mockResolvedValue([])
        expect(await search()).toMatchObject({ name: 'GitHub', action: 'configure' })
        await expect(access.assertCanWrite(workspace.id)).rejects.toThrow()
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation((p) => p !== AIPermissionsEnum.XPERT_EDIT)
        expect(await search()).toMatchObject({ name: 'GitHub', action: 'ask-admin' })
    })

    it('checks personal OAuth status only for the bound assistant without granting credential management', async () => {
        const { item, access } = setup()
        await chatkitSession()
        const credentials = {
            addSelect: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue(null)
        }
        const service = new McpConsumerOAuthService(
            Object.assign(Object.create(null), { createQueryBuilder: () => credentials }),
            Object.assign(Object.create(null), { findOne: async () => null }),
            Object.assign(Object.create(null), { findOne: async () => item }),
            Object.assign(Object.create(null), access)
        )
        const input = { workspaceId: scope.workspaceId, toolsetId: id, serverName: '' }
        await expect(service.status(input, true, 'other')).rejects.toThrow()
        await expect(service.status(input, true)).rejects.toThrow()
        await expect(service.disconnect(input, true)).rejects.toThrow()
        expect(credentials.getOne).not.toHaveBeenCalled()
        await expect(service.status(input, true, scope.xpertId)).resolves.toEqual({ status: 'disconnected' })
        expect(credentials.andWhere).toHaveBeenCalledWith('credential.subjectId = :subjectId', {
            subjectId: scope.userId
        })
    })

    it('checks actual membership and current user, not just published assistant run access', async () => {
        const { handler, access, repository } = setup()
        await expect(handler.execute(new McpDiscoveryQuery({ ...scope, userId: 'other' }))).rejects.toThrow()
        access.getCapabilities.mockResolvedValue({ canRun: false })
        await expect(handler.execute(new McpDiscoveryQuery(scope))).rejects.toThrow()
        expect(repository.find).not.toHaveBeenCalled()
    })

    it('shows only service metadata before login, even to a manager', async () => {
        const { run, oauth, load } = setup()
        expect(await run('search_mcp_tools', {})).toEqual({
            services: [{ serviceId: id, name: 'GitHub', action: 'authorize' }]
        })
        expect(oauth.status).toHaveBeenCalledWith(
            { workspaceId: 'space', toolsetId: id, serverName: '' },
            true,
            scope.xpertId
        )
        expect(await run('get_mcp_tool', { serviceId: id, toolName: 'list_issues' })).toMatchObject({
            action: 'authorize'
        })
        expect(load).not.toHaveBeenCalled()
    })

    it('includes unconfigured providers in browse results even when the workspace already has services', async () => {
        const { item, run, load } = setup()
        item.name = 'Existing'
        expect(await run('search_mcp_tools', {})).toEqual({
            services: [
                { serviceId: id, name: 'Existing', action: 'authorize' },
                { serviceId: 'template:git', name: 'GitHub', action: 'configure' }
            ]
        })
        expect(load).not.toHaveBeenCalled()
    })

    it.each([false, true])('keeps a matching Connector alongside a partial match (fixed=%s)', async (fixed) => {
        const { item, run, candidates, bound, load } = setup()
        item.name = 'Acme Archive'
        if (fixed) bound.add(id)
        candidates.push({
            id: 'provider:acme',
            name: 'Acme',
            url: 'https://other.example.test/mcp',
            connector: { provider: 'acme', connected: false }
        })
        const candidate = { serviceId: 'provider:acme', name: 'Acme', action: 'configure' }
        expect(await run('search_mcp_tools', { query: 'ACME' })).toEqual(
            fixed ? candidate : { services: [{ serviceId: id, name: item.name, action: 'authorize' }, candidate] }
        )
        expect(load).not.toHaveBeenCalled()
    })

    it('keeps matching templates even if a fixed service partially matches the search', async () => {
        const { item, run, bound } = setup()
        item.name = 'GitHub Archive'
        bound.add(id)
        expect(await run('search_mcp_tools', { query: 'github' })).toEqual({
            serviceId: 'template:git',
            name: 'GitHub',
            action: 'configure'
        })
    })

    it('deduplicates by endpoint without dropping another service with the same label', async () => {
        const { item, candidates, run, bound } = setup()
        const provider = { id: 'provider:docs', name: 'Docs', connector: { provider: 'docs', connected: false } }
        item.name = 'Docs'
        candidates.push(
            { ...provider, url: 'https://EXAMPLE.test:443/mcp' },
            { ...provider, id: 'provider:docs/other', url: 'https://other.example.test/mcp' }
        )
        bound.add(id)
        expect(await run('search_mcp_tools', { query: 'docs' })).toEqual({
            serviceId: 'provider:docs/other',
            name: 'Docs',
            action: 'configure'
        })
    })

    it('finds a renamed saved service by its matching provider without suggesting a second setup', async () => {
        const { item, candidates, run } = setup()
        item.name = 'Project archive'
        candidates.push({
            id: 'provider:acme',
            name: 'Acme',
            url: 'https://example.test/mcp',
            connector: { provider: 'acme', connected: false }
        })
        expect(await run('search_mcp_tools', { query: 'acme' })).toEqual({
            serviceId: id,
            name: item.name,
            action: 'authorize'
        })
    })

    it('does not offer workspace Connector setup to an editor even when it is already connected', async () => {
        const { handler, candidates, repository, capabilities } = setup()
        repository.find.mockResolvedValue([])
        capabilities.canManage = false
        candidates.push({
            id: 'provider:example',
            name: 'Example',
            url: 'https://example.test/mcp',
            connector: { provider: 'example', bindingId: 'binding', connected: true }
        })
        const result = await handler.execute(new McpDiscoveryQuery(scope, 'provider:example'))
        expect(result.services).toEqual([{ id: 'provider:example', name: 'Example', action: 'ask-admin' }])
    })

    it('does not execute templates or expose management to read-only users', async () => {
        const { handler, capabilities, repository, load } = setup()
        repository.find.mockResolvedValue([])
        const query = new McpDiscoveryQuery(scope, undefined, 'github')
        expect((await handler.execute(query)).services[0]).toMatchObject({ action: 'configure' })
        capabilities.canWrite = false
        expect((await handler.execute(query)).services[0]).toMatchObject({ action: 'ask-admin' })
        expect(load).not.toHaveBeenCalled()
    })

    it('keeps Connector authorization separate from per-user OAuth', async () => {
        const { handler, item, server, bindings, oauth } = setup()
        item.schema = JSON.stringify({
            mcpServers: { git: { ...server, auth: { type: 'connector', provider: 'git', bindingId: 'binding' } } }
        })
        const query = new McpDiscoveryQuery(scope, id)
        expect((await handler.execute(query)).services[0]).toMatchObject({ action: 'connector', bindingId: 'binding' })
        bindings[0].canManage = false
        expect((await handler.execute(query)).services[0].action).toBe('ask-admin')
        bindings[0].connected = true
        expect((await handler.execute(query)).selected).toBe(item)
        expect(oauth.status).not.toHaveBeenCalled()
    })

    it('skips local commands and does not open a mixed toolset before every identity is ready', async () => {
        const { handler, item, server, oauth } = setup()
        item.schema = JSON.stringify({ mcpServers: { unsafe: { type: 'stdio', command: 'blocked' }, private: server } })
        expect(remoteServers(Object.assign(Object.create(null), item))).toEqual([])
        item.schema = JSON.stringify({ mcpServers: { first: server, second: server } })
        oauth.status.mockResolvedValueOnce({ status: 'connected' })
        const result = await handler.execute(new McpDiscoveryQuery(scope, id))
        expect(result.selected).toBeUndefined()
        expect(result.services[0].serverName).toBe('second')
    })

    it('publishes each setup step once, resumes the same card, and only loads the authorized tools', async () => {
        const { run, repository, item, show, init, oauth } = setup()
        repository.find.mockResolvedValue([])
        await chatkitSession()
        const graph = new StateGraph(Annotation.Root({ output: Annotation<string>() }))
            .addNode('search', async () => ({
                output: JSON.stringify(await run('search_mcp_tools', { query: 'github' }))
            }))
            .addEdge(START, 'search')
            .compile({ checkpointer: new MemorySaver() })
        const messageId = randomUUID()
        const events: unknown[] = []
        show.mockImplementation(async (_runtime, { id, threadId }) => {
            await emitMessageWidget({ provider: 'mcp.access', widgetId: id, threadId, messageId })
            return randomUUID()
        })
        const config = {
            configurable: { thread_id: 'thread' },
            callbacks: [
                {
                    handleCustomEvent: (_name: string, data: unknown) => {
                        if ((data as { type?: string })?.type === 'message_widget_published') events.push(data)
                    }
                }
            ]
        }
        const resume = (content: Record<string, unknown>) =>
            graph.invoke(
                new Command({
                    resume: { toolMessages: [{ tool_call_id: 'call1', content }] }
                }),
                config
            )
        await graph.invoke({ output: '' }, config)
        await resume({ status: 'retry', reason: 'client_required' })
        await resume({
            status: 'next',
            step: { kind: 'login', host: 'login.example.test', authorizationUrl: 'private' }
        })
        await resume({ status: 'next', step: { kind: 'tools', tools: ['list_issues'] } })
        expect(init).not.toHaveBeenCalled()
        repository.find.mockResolvedValue([item])
        oauth.status.mockResolvedValue({ status: 'connected' })
        const result = await resume({ status: 'connected', serviceId: id })
        expect(JSON.parse(result.output).tools.map((t) => t.name)).toEqual(['list_issues'])
        expect(init).toHaveBeenCalledTimes(1)
        const cards = show.mock.calls.map(([, card]) => card)
        expect(cards.map((c) => c.step.kind)).toEqual(['configure', 'configure', 'login', 'tools', 'connected'])
        expect(new Set(cards.map((c) => c.id)).size).toBe(1)
        expect(events).toHaveLength(5)
        expect(cards[1].issue).toBe('client_required')
        expect(cards[2].step).toEqual({ kind: 'login', host: 'login.example.test' })
    })

    async function resumeSetup(content: unknown) {
        const { run, show, load } = setup()
        await chatkitSession()
        const graph = new StateGraph(Annotation.Root({ output: Annotation<string>() }))
            .addNode('search', async () => ({
                output: JSON.stringify(await run('search_mcp_tools', { serviceId: 'setup:manual' }))
            }))
            .addEdge(START, 'search')
            .compile({ checkpointer: new MemorySaver() })
        const config = { configurable: { thread_id: 'preview' } }
        const start = await graph.invoke({ output: '' }, config)
        const result = await graph.invoke(
            new Command({ resume: { toolMessages: [{ tool_call_id: 'call1', content }] } }),
            config
        )
        expect(load).not.toHaveBeenCalled()
        expect(show).toHaveBeenCalledTimes(2)
        return { start, result, first: show.mock.calls[0][1], card: show.mock.calls[1][1] }
    }

    it('accepts all 512 tools at the card limit', async () => {
        const tools = Array.from({ length: 512 }, (_, i) => 'tool_' + i)
        const { start, card } = await resumeSetup({ status: 'next', step: { kind: 'tools', tools } })
        expect(JSON.stringify(start)).toContain('"maxTools":512')
        expect(JSON.stringify(start)).toContain('"maxToolNameLength":256')
        expect(card.step).toEqual({ kind: 'tools', tools })
    })

    it.each([
        [{ status: 'next', step: { kind: 'tools', tools: Array(513).fill('tool') } }, 'too_many_tools'],
        [{ status: 'next', step: { kind: 'tools', tools: ['a'.repeat(257)] } }, 'invalid_tools'],
        [{ status: 'next', step: { kind: 'tools', tools: [''] } }, 'invalid_tools'],
        ['{broken', 'unavailable'],
        [{ status: 'unexpected' }, 'unavailable']
    ])('reports invalid replies as setup failures, case %#', async (content, reason) => {
        const { result, card } = await resumeSetup(content)
        expect(card).toMatchObject({ step: { kind: 'failed' }, issue: reason })
        expect(JSON.parse(result.output)).toMatchObject({
            status: 'setup_failed',
            reason,
            applied: false,
            retry: false
        })
    })

    it('keeps the setup card available when the host rejects a large preview before sending the list', async () => {
        const { first, card } = await resumeSetup({ status: 'retry', reason: 'too_many_tools' })
        expect(card).toMatchObject({ id: first.id, step: { kind: 'configure' }, issue: 'too_many_tools' })
    })

    it.each(['cancelled', 'cancelled-after-login', 'forged', 'connected'])(
        'resumes an actual graph after %s and rechecks the stored grant',
        async (status) => {
            const { run, init, oauth, close } = setup()
            await chatkitSession()
            const state = Annotation.Root({ output: Annotation<string>() })
            const graph = new StateGraph(state)
                .addNode('search', async () => ({
                    output: JSON.stringify(await run('search_mcp_tools', { query: 'GitHub' }))
                }))
                .addEdge(START, 'search')
                .compile({ checkpointer: new MemorySaver() })
            const config = { configurable: { thread_id: 'thread' } }
            const start = await graph.invoke({ output: '' }, config)
            expect(JSON.stringify(start)).toContain('configure_mcp_access')
            expect(JSON.stringify(start)).not.toContain('private')
            expect(init).not.toHaveBeenCalled()
            if (status === 'connected' || status === 'cancelled-after-login')
                oauth.status.mockResolvedValue({ status: 'connected' })
            const resumed = await graph.invoke(
                new Command({
                    resume: {
                        toolMessages: [
                            {
                                tool_call_id: 'call1',
                                content: {
                                    status: status.startsWith('cancelled') ? 'cancelled' : 'connected',
                                    serviceId: id
                                }
                            }
                        ]
                    }
                }),
                config
            )
            if (status === 'connected') {
                expect(JSON.parse(resumed.output).tools.map((t) => t.name)).toEqual(['list_issues'])
                expect(close).toHaveBeenCalledTimes(1)
            } else {
                expect(init).not.toHaveBeenCalled()
                expect(JSON.parse(resumed.output).status).toBe(status === 'forged' ? 'not_authorized' : 'cancelled')
            }
        }
    )

    it('resolves actions from the signed-in assistant and rejects invalid IDs before querying storage', async () => {
        const { handler } = setup()
        const findOne = jest.fn().mockResolvedValue({ id: scope.xpertId, workspaceId: scope.workspaceId })
        const controller = new McpDiscoveryController(
            Object.assign(Object.create(null), { manager: { findOne } }),
            Object.assign(Object.create(null), { execute: (query: McpDiscoveryQuery) => handler.execute(query) }),
            Object.create(null)
        )
        await expect(controller.action(scope.xpertId, '-'.repeat(36))).rejects.toThrow()
        expect(findOne).not.toHaveBeenCalled()
        const result = await controller.action(scope.xpertId, id)
        expect(findOne).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                where: { id: scope.xpertId, tenantId: scope.tenantId, organizationId: scope.organizationId },
                select: { id: true, workspaceId: true },
                loadEagerRelations: false
            })
        )
        expect(result).toMatchObject({ id, workspaceId: scope.workspaceId, action: 'authorize', host: 'example.test' })
        expect(result).not.toHaveProperty('tools')
        expect(result).not.toHaveProperty('schema')
    })

    it('lists remote tools only after login and invokes the MCP operation dispatcher with the original assistant', async () => {
        const { item, run, load, oauth } = setup()
        const execute = jest.fn().mockResolvedValue({ content: [{ type: 'text', text: 'sample issue' }] })
        const listTools = jest.fn().mockResolvedValue({
            tools: ['list_issues', 'delete', 'unreviewed'].map((name) => ({
                name,
                description: 'Issue actions',
                inputSchema: { type: 'object', properties: { repo: { type: 'string' } } }
            }))
        })
        const close = jest.fn().mockResolvedValue(undefined)
        const client = Object.assign(Object.create(null), {
            config: { mcpServers: { GitHub: {} } },
            getClient: async () => ({ listTools }),
            close
        })
        const factory = jest
            .spyOn(mcpTransport, 'createMCPClient')
            .mockResolvedValue({ client, destroy: async () => {}, logs: [] })
        load.mockImplementation(() => [
            new MCPToolset(item, Object.assign(Object.create(null), { ...scope, commandBus: { execute } }))
        ])
        const target = { serviceId: id }
        expect(await run('search_mcp_tools', target)).toMatchObject({ action: 'authorize' })
        expect(factory).not.toHaveBeenCalled()
        expect(listTools).not.toHaveBeenCalled()
        oauth.status.mockResolvedValue({ status: 'connected' })
        const list = await run('search_mcp_tools', { ...target, query: 'issues' })
        expect(list.tools).toEqual([{ name: 'list_issues', description: 'Issue actions' }])
        const input = { ...target, toolName: 'list_issues' }
        const details = await run('get_mcp_tool', input)
        expect(details.inputSchema.properties.repo.type).toBe('string')
        const result = await run('call_mcp_tool', {
            ...input,
            revision: details.revision,
            arguments: { repo: 'sample' }
        })
        expect(result.status).toEqual('success')
        expect(JSON.stringify(result.content)).toContain('sample issue')
        expect(execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: expect.objectContaining({
                    authority: { kind: 'assistant', xpertId: 'assistant' },
                    toolsetId: id,
                    toolName: 'list_issues',
                    operationKey: 'call1',
                    arguments: { repo: 'sample' }
                })
            })
        )
        expect(close).toHaveBeenCalledTimes(3)
    })

    it('uses only enabled, approved tools and rejects stale revisions and revoked authorization', async () => {
        const { run, oauth, invoke, close } = setup()
        oauth.status.mockResolvedValue({ status: 'connected' })
        const input = { serviceId: id, toolName: 'list_issues' }
        const { revision } = await run('get_mcp_tool', input)
        expect(revision).toHaveLength(64)
        const call = { ...input, revision, arguments: {} }
        expect(await run('call_mcp_tool', { ...call, revision: 'a'.repeat(64) })).toMatchObject({ status: 'changed' })
        expect(await run('call_mcp_tool', call)).toEqual({ status: 'success', content: 'issues' })
        expect(close).toHaveBeenCalledTimes(3)
        oauth.status.mockResolvedValue({ status: 'expired' })
        expect(await run('call_mcp_tool', call)).toMatchObject({ action: 'authorize' })
        expect(invoke).toHaveBeenCalledTimes(1)
    })

    it('rejects tools that were disabled while their current schema was loading', async () => {
        const { item, run, oauth, init, invoke, repository } = setup()
        oauth.status.mockResolvedValue({ status: 'connected' })
        const target = { serviceId: id, toolName: 'list_issues' }
        const { revision } = await run('get_mcp_tool', target)
        repository.find
            .mockResolvedValueOnce([item])
            .mockResolvedValue([{ ...item, tools: [{ name: 'list_issues', disabled: true }] }])
        expect(await run('call_mcp_tool', { ...target, revision, arguments: {} })).toMatchObject({ status: 'changed' })
        expect(init).toHaveBeenCalledTimes(2)
        expect(invoke).not.toHaveBeenCalled()
    })

    it('does not bypass fixed service restrictions or reveal a bound service twice', async () => {
        const { run, bound, load } = setup()
        bound.add(id)
        expect(await run('search_mcp_tools', {})).toEqual({ services: [] })
        expect(await run('search_mcp_tools', { serviceId: id })).toMatchObject({ status: 'fixed_binding' })
        expect(load).not.toHaveBeenCalled()
    })
})
