import { RequestContext } from '@xpert-ai/plugin-sdk'
import { WorkflowNodeTypeEnum, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { McpUpgradeService } from './mcp-upgrade.service'
import { waitForToolChange } from './watch'
import { Logger } from '@nestjs/common'

describe('MCP discovery and storage boundaries', () => {
    afterEach(() => jest.restoreAllMocks())
    function setup() {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('actor')
        const audit = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined)
        const workspace = { id: 'ws', tenantId: 'tenant', organizationId: 'org' }
        const item = {
            id: 'svc',
            workspaceId: 'ws',
            tenantId: 'tenant',
            organizationId: 'org',
            name: 'Docs',
            schema: '{"mcpServers":{"docs":{"url":"https://example.test"}}}',
            category: XpertToolsetCategoryEnum.MCP,
            tools: []
        }
        const access = {
            assertCanWrite: jest.fn().mockResolvedValue({ workspace }),
            assertCanManage: jest.fn().mockResolvedValue({ workspace })
        }
        const tx = {
            findOne: jest.fn().mockResolvedValue(item),
            query: jest.fn().mockResolvedValue([[], 1]),
            save: jest.fn(),
            find: jest.fn().mockResolvedValue([]),
            create: jest.fn((_, v) => v)
        }
        const manager = {
            findOne: jest.fn().mockResolvedValue(item),
            find: tx.find,
            transaction: jest.fn((run) => run(tx))
        }
        const repository = Object.assign(Object.create(null), { findOne: jest.fn().mockResolvedValue(item), manager })
        const list = jest.fn().mockResolvedValue([{ name: 'one', inputSchema: { type: 'object' } }])
        const connection = {
            serverNames: () => ['docs'],
            formatToolName: (_s, n) => n,
            describeServer: jest.fn().mockResolvedValue({ capabilities: { tools: { listChanged: true } } }),
            usesModernHttp: () => false
        }
        const dispose = jest.fn()
        const subscriptions = {
            onCoreNotification: jest.fn().mockImplementation(async (notify) => {
                notify({ kind: 'tools_list_changed' })
                return dispose
            }),
            listen: jest.fn()
        }
        const consumer = Object.assign(Object.create(null), { connection, tools: { list }, subscriptions })
        const capabilities = Object.assign(Object.create(null), {
            withConsumer: jest.fn((_w, _id, run) => run(consumer))
        })
        const service = new McpUpgradeService(
            repository,
            Object.assign(Object.create(null), access),
            capabilities,
            Object.create(null)
        )
        return {
            service,
            audit,
            repository,
            access,
            tx,
            manager,
            list,
            consumer,
            dispose,
            connection,
            capabilities,
            subscriptions,
            item
        }
    }
    it('lets authors read the stored selection policy without manager operations or credentials', async () => {
        const { service, access, manager, capabilities, repository, item } = setup()
        access.assertCanManage.mockRejectedValue(new Error('manager only'))
        repository.findOne.mockResolvedValue({ ...item, tools: [{ name: 'offline' }] })
        manager.findOne.mockResolvedValue({
            mcpToolSnapshot: {
                target: 'private',
                tools: { offline: { hash: null, explicit: false }, added: { hash: 'private', explicit: true } }
            }
        })
        await expect(service.state('ws', 'svc')).resolves.toEqual({ explicit: ['added'], unavailable: ['offline'] })
        expect(access.assertCanWrite).toHaveBeenCalledWith('ws')
        await expect(service.check('ws', 'svc')).rejects.toThrow('manager only')
        await expect(service.watch('ws', 'svc', new AbortController().signal)).rejects.toThrow('manager only')
        await expect(service.upgrade('ws', 'svc')).rejects.toThrow('manager only')
        access.assertCanWrite.mockRejectedValue(new Error('author only'))
        await expect(service.state('ws', 'svc')).rejects.toThrow('author only')
        expect(repository.findOne).toHaveBeenCalledTimes(1)
        expect(capabilities.withConsumer).not.toHaveBeenCalled()
        expect(manager.transaction).not.toHaveBeenCalled()
    })

    it('refuses a denied manager or changed workspace permissions and makes no writes', async () => {
        const { service, access, manager, capabilities } = setup()
        access.assertCanManage.mockRejectedValueOnce(new Error('denied'))
        await expect(service.upgrade('ws', 'svc')).rejects.toThrow('denied')
        expect(capabilities.withConsumer).not.toHaveBeenCalled()
        access.assertCanManage
            .mockResolvedValueOnce({ workspace: { tenantId: 'tenant', organizationId: 'org' } })
            .mockRejectedValueOnce(new Error('revoked'))
        await expect(service.upgrade('ws', 'svc')).rejects.toThrow('revoked')
        expect(manager.transaction).not.toHaveBeenCalled()
    })
    it('leaves all saved state intact if even one server fails', async () => {
        const { service, manager, list, connection } = setup()
        connection.serverNames = () => ['docs', 'other']
        list.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('offline'))
        await expect(service.upgrade('ws', 'svc')).rejects.toThrow('offline')
        expect(manager.transaction).not.toHaveBeenCalled()
    })
    it('does not overwrite concurrent upgrades or log a rolled back operation', async () => {
        const { service, tx, audit } = setup()
        tx.findOne.mockResolvedValueOnce({ mcpToolSnapshot: { upgradedAt: 'later' } })
        await expect(service.upgrade('ws', 'svc')).rejects.toMatchObject({ status: 409 })
        expect(tx.save).not.toHaveBeenCalled()
        tx.query.mockResolvedValueOnce([[], 0])
        await expect(service.upgrade('ws', 'svc')).rejects.toMatchObject({ status: 409 })
        expect(audit).not.toHaveBeenCalled()
    })
    it('can check without storing state and can upgrade directly without a check', async () => {
        const { service, manager, tx, audit, item, repository } = setup()
        const report = await service.check('ws', 'svc')
        expect(report.changes).toMatchObject([{ name: 'one', kind: 'added' }])
        expect(manager.transaction).not.toHaveBeenCalled()
        expect(audit).not.toHaveBeenCalled()
        const result = await service.upgrade('ws', 'svc')
        expect(result.explicit).toEqual(['one'])
        expect(tx.create).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ toolsetId: 'svc', name: 'one', disabled: false })
        )
        const [json, ...args] = tx.query.mock.calls[0][1]
        expect(args).toEqual(['actor', 'svc', 'tenant', 'org', 'ws'])
        expect(json).not.toContain('example.test')
        expect(JSON.parse(json)).toMatchObject({ upgradedById: 'actor', upgradedAt: result.upgradedAt })
        expect(JSON.parse(String(audit.mock.calls[0][0]))).toEqual({
            event: 'mcp.tools.upgraded',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'ws',
            toolsetId: 'svc',
            userId: 'actor',
            upgradedAt: result.upgradedAt,
            changes: [{ name: 'one', kind: 'added' }]
        })
        manager.findOne.mockResolvedValue({ ...item, mcpToolSnapshot: JSON.parse(json) })
        repository.findOne.mockResolvedValue({ ...item, tools: [{ name: 'one' }] })
        await service.upgrade('ws', 'svc')
        expect(manager.transaction).toHaveBeenCalledTimes(1)
        expect(audit).toHaveBeenCalledTimes(1)
    })
    it('updates only definitions and preserves a disabled tool and its saved parameters', async () => {
        const { service, repository, tx, item } = setup()
        const existing = { ...item, tools: [{ id: 'existing', name: 'one', disabled: true, parameters: { q: 1 } }] }
        repository.findOne.mockResolvedValue(existing)
        tx.findOne.mockResolvedValue(existing)
        await service.upgrade('ws', 'svc')
        expect(tx.save).toHaveBeenCalledWith(expect.anything(), {
            id: 'existing',
            description: '',
            schema: { type: 'object' }
        })
        expect(tx.create).not.toHaveBeenCalled()
    })
    it('counts only explicit bindings and direct workflow references when an added tool changes or disappears', async () => {
        const { service, tx, item, list, manager, repository } = setup()
        const {
            explicit: [name]
        } = await service.upgrade('ws', 'svc')
        manager.findOne.mockResolvedValue({ ...item, mcpToolSnapshot: JSON.parse(tx.query.mock.calls[0][1][0]) })
        repository.findOne.mockResolvedValue({ ...item, tools: [{ name, disabled: false }] })
        const graph = (selected: string[]) => ({
            nodes: [
                { type: 'toolset', key: item.id, entity: item },
                { type: 'agent', key: 'main', entity: { options: { availableTools: { Docs: selected } } } },
                { type: 'agent', key: 'implicit', entity: {} }
            ],
            connections: ['main', 'implicit'].map((from) => ({ type: 'toolset', from, to: item.id }))
        })
        const draft = graph([])
        const workflow = { type: WorkflowNodeTypeEnum.TOOL, toolsetId: item.id, toolName: name }
        tx.find.mockResolvedValue([
            { id: 'unbound', graph: graph([]), draft: graph(['other']) },
            { id: 'bound', graph: graph([name]), draft: graph([name]) },
            {
                id: 'flow',
                draft: { ...draft, nodes: [...draft.nodes, { type: 'workflow', key: 'step', entity: workflow }] }
            }
        ])
        list.mockResolvedValueOnce([
            { name, inputSchema: { type: 'object' }, description: 'Updated' }
        ]).mockResolvedValueOnce([])
        for (const kind of ['changed', 'missing']) {
            const result = await service.check('ws', 'svc')
            expect(result.changes[0].kind).toBe(kind)
            expect(result.changes[0].affected).toMatchObject([
                { id: 'bound', published: ['main'], draft: ['main'] },
                { id: 'flow', published: [], draft: ['step'] }
            ])
        }
    })
    it('cleans up legacy notifications, handles modern notifications and falls back to manual refresh', async () => {
        const { consumer, dispose, connection, subscriptions } = setup()
        const signal = new AbortController().signal
        await expect(waitForToolChange(consumer, signal)).resolves.toEqual({ changed: true, supported: true })
        expect(dispose).toHaveBeenCalled()
        connection.usesModernHttp = () => true
        subscriptions.listen.mockResolvedValue(
            (async function* () {
                yield { method: 'notifications/tools/list_changed' }
            })()
        )
        await expect(waitForToolChange(consumer, signal)).resolves.toEqual({ changed: true, supported: true })
        connection.describeServer.mockResolvedValue({ capabilities: {} })
        await expect(waitForToolChange(consumer, signal)).resolves.toEqual({ changed: false, supported: false })
        expect(subscriptions.listen).toHaveBeenCalledTimes(1)
    })
})
