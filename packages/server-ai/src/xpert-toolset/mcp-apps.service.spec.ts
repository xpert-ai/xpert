import { MCP_APP_TOOL_AUTHORIZE } from '@xpert-ai/chatkit-types'
import { RequestContext as ActorRequestContext } from '@xpert-ai/plugin-sdk'
import { McpAppHistoryService } from '../mcp-app-runtime/mcp-app-history.service'
import { McpAppHistoryStoreService } from '../mcp-app-runtime/mcp-app-history-store.service'
import { ForbiddenException, GoneException, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { MultiServerMCPClient } from '@langchain/mcp-adapters'
import type { IApiPrincipal, TMcpToolAppMeta } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/server-core'
import { RequestContext as SdkRequestContext } from '@xpert-ai/plugin-sdk'
import { ChatMessageService } from '../chat-message/chat-message.service'
import { McpAppAuditService, McpAppInstanceStoreService, McpAppToolApprovalService } from '../mcp-app-runtime'
import { McpAppsService } from './mcp-apps.service'
import type { McpAppInstance } from './provider/mcp/app-support'
import { XpertToolsetService } from './xpert-toolset.service'

jest.mock('./provider/mcp/types', () => ({ createMCPClient: jest.fn() }))
jest.mock('./provider/mcp/pro', () => ({ createProMCPClient: jest.fn() }))
jest.mock('./provider/mcp/app-support', () => ({
    appendMcpAppLog: jest.fn(),
    appendMcpAppMessage: jest.fn(),
    applyMcpAppInstanceSnapshot: jest.fn(),
    callMcpAppTool: jest.fn(),
    configureMcpAppInstancePersistence: jest.fn(),
    getInitialMcpAppToolInput: jest.fn(),
    getInitialMcpAppToolResult: jest.fn(),
    getMcpAppInstance: jest.fn(() => ({
        id: 'app-1',
        toolset: {
            id: 'toolset-1',
            tenantId: 'tenant-1',
            workspaceId: 'workspace-1'
        },
        toolMeta: {
            serverName: 'default',
            name: 'write_file',
            displayName: 'write_file',
            visibility: ['model', 'app']
        }
    })),
    getMcpAppToolMetadata: jest.fn(),
    detachMcpAppInstancesForClient: jest.fn(() => 1),
    isMcpAppTokenRequired: jest.fn(() => false),
    listMcpAppVisibleToolMetadata: jest.fn(),
    listMcpToolAppMetadata: jest.fn(),
    readMcpAppResource: jest.fn(),
    readMcpAppServerResource: jest.fn(),
    refreshMcpAppInstanceToken: jest.fn(),
    createMcpAppInstanceToken: jest.fn(() => 'refreshed-token'),
    removeMcpAppInstance: jest.fn(),
    restoreMcpAppInstance: jest.fn(),
    runMcpAppInstanceMutation: jest.fn((_appInstanceId: string, task: () => Promise<unknown>) => task()),
    snapshotMcpAppInstance: jest.fn(),
    updateMcpAppModelContext: jest.fn(),
    verifyMcpAppInstanceToken: jest.fn(),
    waitForMcpAppInstancePersistence: jest.fn()
}))

import {
    callMcpAppTool,
    getMcpAppInstance,
    getMcpAppToolMetadata,
    getInitialMcpAppToolInput,
    getInitialMcpAppToolResult,
    isMcpAppTokenRequired,
    listMcpToolAppMetadata,
    readMcpAppResource,
    refreshMcpAppInstanceToken,
    removeMcpAppInstance,
    restoreMcpAppInstance
} from './provider/mcp/app-support'
import { createMCPClient } from './provider/mcp/types'
import { createProMCPClient } from './provider/mcp/pro'

const mockCallMcpAppTool = jest.mocked(callMcpAppTool)
const mockCreateMcpClient = jest.mocked(createMCPClient)
const mockGetMcpAppInstance = jest.mocked(getMcpAppInstance)
const mockGetMcpAppToolMetadata = jest.mocked(getMcpAppToolMetadata)
const mockGetInitialMcpAppToolInput = jest.mocked(getInitialMcpAppToolInput)
const mockGetInitialMcpAppToolResult = jest.mocked(getInitialMcpAppToolResult)
const mockIsMcpAppTokenRequired = jest.mocked(isMcpAppTokenRequired)
const mockListMcpToolAppMetadata = jest.mocked(listMcpToolAppMetadata)
const mockReadMcpAppResource = jest.mocked(readMcpAppResource)
const mockRefreshMcpAppInstanceToken = jest.mocked(refreshMcpAppInstanceToken)
const mockRestoreMcpAppInstance = jest.mocked(restoreMcpAppInstance)

describe('McpAppsService RPC approval orchestration', () => {
    const mint = jest.fn()
    const actorTokens = { createScopedApi: jest.fn(() => ({ getToken: mint })) }
    let approvals: {
        risk: jest.Mock
        request: jest.Mock
        consume: jest.Mock
        approve: jest.Mock
        reject: jest.Mock
    }
    let instanceStore: { get: jest.Mock; delete: jest.Mock; resume: jest.Mock }
    let messageService: { findOneAuthorized: jest.Mock }
    let history: { load: jest.Mock }
    let historyStore: { preserve: jest.Mock }
    let queryBus: { execute: jest.Mock }
    let toolsetService: { findOne: jest.Mock; isPro: jest.Mock }
    let service: McpAppsService

    beforeEach(() => {
        approvals = {
            risk: jest.fn(McpAppToolApprovalService.prototype.risk),
            request: jest.fn().mockResolvedValue({
                approvalId: 'approval-1',
                risk: 'write',
                expiresAt: Date.now() + 60_000
            }),
            consume: jest.fn(),
            approve: jest.fn(),
            reject: jest.fn()
        }
        const audit = {
            start: jest.fn().mockResolvedValue({ id: 'audit-1' }),
            finish: jest.fn()
        }
        instanceStore = { get: jest.fn().mockResolvedValue(null), delete: jest.fn(), resume: jest.fn() }
        messageService = { findOneAuthorized: jest.fn() }
        history = { load: jest.fn() }
        historyStore = { preserve: jest.fn() }
        queryBus = { execute: jest.fn() }
        toolsetService = { findOne: jest.fn(), isPro: jest.fn().mockReturnValue(false) }
        service = new McpAppsService(
            toolsetService as unknown as XpertToolsetService,
            {} as CommandBus,
            queryBus as unknown as QueryBus,
            messageService as unknown as ChatMessageService,
            audit as unknown as McpAppAuditService,
            instanceStore as unknown as McpAppInstanceStoreService,
            approvals as unknown as McpAppToolApprovalService,
            history as unknown as McpAppHistoryService,
            historyStore as unknown as McpAppHistoryStoreService,
            actorTokens
        )
        mockGetMcpAppToolMetadata.mockResolvedValue({
            serverName: 'default',
            name: 'write_file',
            displayName: 'write_file',
            visibility: ['model', 'app'],
            annotations: { readOnlyHint: false }
        })
        mockCallMcpAppTool.mockResolvedValue({ content: [{ type: 'text', text: 'done' }] })
    })

    afterEach(() => {
        jest.restoreAllMocks()
        jest.clearAllMocks()
    })

    function mockToolsetTrust(trustToolAnnotations?: boolean) {
        const instance = mockGetMcpAppInstance('app-1')
        if (!instance) throw new Error('Expected an App instance')
        mockGetMcpAppInstance.mockReturnValueOnce({
            ...instance,
            toolset: { ...instance.toolset, options: { trustToolAnnotations } }
        })
        return instance.toolMeta
    }

    it('tears down a lease through one versioned persistence operation', async () => {
        await expect(service.teardown('app-1')).resolves.toEqual({ removed: true })
        expect(removeMcpAppInstance).toHaveBeenCalledTimes(1)
        expect(removeMcpAppInstance).toHaveBeenCalledWith('app-1')
        expect(instanceStore.delete).not.toHaveBeenCalled()
    })

    it('retains a paused native form on unmount and returns its scoped continuation', async () => {
        const instance = mockGetMcpAppInstance('app-1')!
        const assertAccess = jest.fn()
        mockGetMcpAppInstance.mockReturnValue({
            ...instance,
            toolCallId: 'call-1',
            executionContext: { xpertId: 'assistant', conversationId: 'conversation', executionId: 'run' },
            middleware: {
                source: {
                    kind: 'middleware',
                    provider: 'settings',
                    nodeKey: 'settings',
                    agentKey: 'Main',
                    pluginName: 'test',
                    interruptAfter: true
                },
                assertAccess,
                callTool: jest.fn(),
                listTools: jest.fn(),
                readResource: jest.fn(),
                requiresApproval: jest.fn()
            }
        })
        await expect(service.teardown('app-1')).resolves.toEqual({ removed: false })
        expect(instanceStore.delete).not.toHaveBeenCalled()
        expect(mockRefreshMcpAppInstanceToken).toHaveBeenCalled()
        const response = await service.handleRpc('app-1', {
            jsonrpc: '2.0',
            id: 1,
            method: 'ui/message',
            params: { role: 'user', content: [{ type: 'text', text: 'Continue' }] }
        })
        expect(response).toMatchObject({
            result: { continuation: { type: 'tool_after', toolCallId: 'call-1', executionId: 'run' } }
        })
        expect(assertAccess).toHaveBeenCalled()
        mockGetMcpAppInstance.mockReturnValue(instance)
    })

    it('authorizes view tools through RPC without executing the similarly named server tool', async () => {
        mockToolsetTrust(true)
        const params = { viewId: 'view-1', name: 'edit', arguments: { text: 'report' } }
        const approvalId = '11111111-1111-4111-8111-111111111111'
        const pending = await service.handleRpc('app-1', { id: 1, method: MCP_APP_TOOL_AUTHORIZE, params })
        expect(pending).toMatchObject({ error: { code: -32001 } })
        expect(approvals.request).toHaveBeenCalledWith(
            expect.objectContaining({
                appInstanceId: 'app-1',
                purpose: 'view-tool',
                toolName: 'app:edit',
                arguments: params,
                risk: 'write'
            })
        )
        const approved = await service.handleRpc('app-1', {
            id: 2,
            method: MCP_APP_TOOL_AUTHORIZE,
            params: { ...params, approvalId }
        })
        expect(approved).toMatchObject({ result: {} })
        expect(approvals.consume).toHaveBeenCalledWith({
            approvalId,
            appInstanceId: 'app-1',
            purpose: 'view-tool',
            toolName: 'app:edit',
            arguments: params
        })
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
        approvals.consume.mockRejectedValueOnce(new ForbiddenException())
        expect(
            await service.handleRpc('app-1', {
                id: 3,
                method: MCP_APP_TOOL_AUTHORIZE,
                params: { ...params, approvalId }
            })
        ).toMatchObject({ error: { code: -32000 } })
    })

    it('checks App actor access before creating a view-tool approval', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-2')
        const instance = mockGetMcpAppInstance('app-1')
        if (!instance) throw new Error('Expected an App instance')
        mockGetMcpAppInstance.mockReturnValueOnce({ ...instance, userId: 'user-1' })
        await expect(
            service.handleRpc('app-1', {
                id: 1,
                method: MCP_APP_TOOL_AUTHORIZE,
                params: { viewId: 'view', name: 'edit', arguments: {} }
            })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(approvals.request).not.toHaveBeenCalled()
        expect(approvals.consume).not.toHaveBeenCalled()
    })

    it('rejects an app instance bound to another user before invoking a tool', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-2')
        const instance = mockGetMcpAppInstance('app-1')
        if (!instance) {
            throw new Error('Expected the default MCP App test instance')
        }
        mockGetMcpAppInstance.mockReturnValueOnce({
            ...instance,
            userId: 'user-1'
        })

        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'write_file', arguments: { path: 'report.txt' } }
            })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('rejects a session bound to another Assistant before App RPC', async () => {
        const instance = mockGetMcpAppInstance('app-1')!
        mockGetMcpAppInstance.mockReturnValueOnce({
            ...instance,
            executionContext: { xpertId: 'assistant-a', conversationId: 'conversation', executionId: 'run' }
        })
        jest.spyOn(SdkRequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'api_key',
            resourceScope: { kind: 'assistant', xpertId: 'assistant-b' }
        } as IApiPrincipal)
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'write_file', arguments: {} }
            })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('accepts an expert App only through its persisted same-thread delegation', async () => {
        const instance = mockGetMcpAppInstance('app-1')!
        mockGetMcpAppInstance.mockReturnValueOnce({
            ...instance,
            executionContext: {
                xpertId: 'expert',
                conversationId: 'conversation',
                executionId: 'child',
                threadId: 'thread'
            }
        })
        jest.spyOn(SdkRequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'api_key',
            resourceScope: { kind: 'assistant', xpertId: 'main' }
        } as IApiPrincipal)
        queryBus.execute.mockImplementation(async (query) =>
            query.id === 'child'
                ? { id: 'child', xpertId: 'expert', threadId: 'thread', parentId: 'root' }
                : { id: 'root', xpertId: 'main', threadId: 'thread' }
        )
        approvals.risk.mockReturnValue('read')
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'write_file', arguments: {} }
            })
        ).resolves.toMatchObject({ result: { content: [{ text: 'done' }] } })
        expect(queryBus.execute).toHaveBeenCalledTimes(2)
        expect(mockCallMcpAppTool).toHaveBeenCalledTimes(1)
    })

    it('rejects another Assistant audience before restoring an App backend', async () => {
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        instanceStore.get.mockResolvedValue({ executionContext: { xpertId: 'assistant-a' } })
        jest.spyOn(SdkRequestContext, 'currentApiPrincipal').mockReturnValue({
            principalType: 'api_key',
            resourceScope: { kind: 'assistant', xpertId: 'assistant-b' }
        } as IApiPrincipal)
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 1,
                method: 'tools/call',
                params: { name: 'write_file', arguments: {} }
            })
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect(mockCreateMcpClient).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('does not execute a write tool before approval or after approval consumption is rejected', async () => {
        const pending = await service.handleRpc('app-1', {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'write_file', arguments: { path: 'report.txt' } }
        })

        expect(pending).toMatchObject({ error: { code: -32001 } })
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()

        approvals.consume.mockRejectedValueOnce(new Error('approval was rejected'))
        const rejected = await service.handleRpc('app-1', {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
                name: 'write_file',
                arguments: { path: 'report.txt' },
                approvalId: 'approval-1'
            }
        })

        expect(rejected).toMatchObject({ error: { code: -32000, message: 'approval was rejected' } })
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it.each([
        { trust: undefined, annotations: { readOnlyHint: true }, risk: 'write' },
        { trust: false, annotations: { readOnlyHint: true }, risk: 'write' },
        { trust: JSON.parse('"true"'), annotations: { readOnlyHint: true }, risk: 'write' },
        { trust: true, annotations: { readOnlyHint: true }, risk: 'read' },
        { trust: true, annotations: {}, risk: 'write' },
        { trust: true, annotations: { readOnlyHint: false }, risk: 'write' },
        { trust: true, annotations: { readOnlyHint: true, openWorldHint: true }, risk: 'write' },
        { trust: true, annotations: { readOnlyHint: true, destructiveHint: true }, risk: 'destructive' }
    ])('classifies $annotations as $risk with toolset trust=$trust', async ({ trust, annotations, risk }) => {
        const toolMeta = mockToolsetTrust(trust)
        mockGetMcpAppToolMetadata.mockResolvedValueOnce({
            ...toolMeta,
            name: 'inspect',
            displayName: 'inspect',
            annotations
        })

        const response = await service.handleRpc('app-1', { id: 3, method: 'tools/call', params: { name: 'inspect' } })

        if (risk !== 'read') {
            expect(response).toMatchObject({ error: { code: -32001 } })
            expect(approvals.request).toHaveBeenCalledWith(expect.objectContaining({ risk }))
            expect(mockCallMcpAppTool).not.toHaveBeenCalled()
            return
        }
        expect(response).toMatchObject({ result: { content: [{ type: 'text', text: 'done' }] } })
        expect(approvals.request).not.toHaveBeenCalled()
        expect(approvals.consume).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).toHaveBeenCalledTimes(1)
    })

    it('uses the standard pip display mode and normalizes the legacy alias', async () => {
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 4,
                method: 'ui/request-display-mode',
                params: { mode: 'pip' }
            })
        ).resolves.toMatchObject({ result: { mode: 'pip' } })
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 5,
                method: 'ui/request-display-mode',
                params: { mode: 'picture-in-picture' }
            })
        ).resolves.toMatchObject({ result: { mode: 'pip' } })
    })

    it('validates ui/open-link through the audited host RPC boundary', async () => {
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 6,
                method: 'ui/open-link',
                params: { url: 'https://docs.example.com/report' }
            })
        ).resolves.toMatchObject({ result: {} })
        await expect(
            service.handleRpc('app-1', {
                jsonrpc: '2.0',
                id: 7,
                method: 'ui/open-link',
                params: { url: 'javascript:alert(1)' }
            })
        ).resolves.toMatchObject({ error: { code: -32000, message: expect.stringContaining('http or https') } })
    })

    it.each([
        [null, 'MCP_APP_SESSION_UNAVAILABLE'],
        [{ executionContext: { xpertId: 'assistant' } }, 'MCP_APP_SESSION_EXPIRED']
    ])('returns a structured expired lease error without reviving (%s)', async (snapshot, code) => {
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        history.load.mockResolvedValue({ snapshot, history: {} })
        await expect(service.getResource('app-old', { messageId: 'message-old' })).rejects.toMatchObject({
            response: { code },
            status: 410
        })
        expect(history.load).toHaveBeenCalledWith('app-old', 'message-old')
        expect(mockRestoreMcpAppInstance).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('does not expose missing sessions without an authorized message', async () => {
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        await expect(service.getResource('app-old')).rejects.toBeInstanceOf(NotFoundException)
        expect(history.load).not.toHaveBeenCalled()
    })

    it('preserves history ACL denial rather than translating it to session expiry', async () => {
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        history.load.mockRejectedValue(new ForbiddenException())
        await expect(service.getResource('app-old', { messageId: 'foreign-message' })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('refuses to resume legacy cards without trusted provenance', async () => {
        history.load.mockResolvedValue({ snapshot: null, history: { canResume: false } })
        await expect(service.resume('app-old', 'message-old')).rejects.toBeInstanceOf(GoneException)
        expect(mockCreateMcpClient).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('explicitly resumes the same card with a fresh lease without replaying its opening tool', async () => {
        const original = {
            version: 1,
            stateVersion: 1,
            appInstanceId: 'app-resume',
            userId: 'user-1',
            source: {
                kind: 'middleware' as const,
                provider: 'maps',
                nodeKey: 'maps',
                agentKey: 'agent',
                pluginName: 'maps',
                interruptAfter: false
            },
            executionContext: { xpertId: 'assistant', executionId: 'run', conversationId: 'conversation' },
            toolResult: { structuredContent: { rows: [{ amount: 12 }] } },
            expiresAt: 1
        }
        const active = mockGetMcpAppInstance('app-1')!
        const assertAccess = jest.fn()
        const restored: McpAppInstance = {
            ...active,
            id: 'app-resume',
            userId: 'user-1',
            executionContext: original.executionContext,
            middleware: {
                source: original.source,
                assertAccess,
                callTool: jest.fn(),
                readResource: jest.fn(),
                listTools: jest.fn(),
                requiresApproval: jest.fn()
            }
        }
        const restore = jest.fn(async (snapshot, options) => {
            await options.prepareSession(snapshot)
            return restored
        })
        Object.assign(service, { middlewareApps: { restore } })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        const presentation = {
            version: 1,
            type: 'chart',
            title: 'Recorded amount',
            target: { entityId: 'sales', entityTypeCode: 'cube', externalKey: 'sales' },
            visualizationSpec: { fields: [], view: { kind: 'bar' } }
        }
        history.load.mockResolvedValue({
            snapshot: { ...original, historyVisualization: presentation },
            history: { canResume: true }
        })
        instanceStore.resume.mockResolvedValue({ ...original, stateVersion: 10, expiresAt: Date.now() + 1000 })
        messageService.findOneAuthorized.mockResolvedValue({
            content: [{ type: 'McpApp', appInstanceId: 'app-resume' }]
        })
        mockGetMcpAppInstance.mockReturnValueOnce(null).mockReturnValueOnce(restored)
        mockReadMcpAppResource.mockResolvedValue({ text: '<main>Maps</main>' } as Awaited<
            ReturnType<typeof readMcpAppResource>
        >)
        await expect(service.resume('app-resume', 'message')).resolves.toMatchObject({
            appInstanceToken: 'refreshed-token'
        })
        expect(history.load).toHaveBeenCalledWith('app-resume', 'message')
        expect(instanceStore.resume).toHaveBeenCalledWith(
            {
                ...original,
                toolResult: { ...original.toolResult, _meta: { 'xpertai/history-visualization': presentation } }
            },
            expect.any(Number)
        )
        expect(assertAccess).toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('reuses a valid in-memory lease for repeated resume without extending its expiry', async () => {
        const expiry = Date.now() + 10_000
        const active = { ...mockGetMcpAppInstance('app-1')!, userId: 'user-1', expiresAt: expiry }
        history.load.mockResolvedValue({
            snapshot: {
                userId: 'user-1',
                toolsetId: 'toolset-1',
                executionContext: { xpertId: 'assistant', executionId: 'run', conversationId: 'conversation' }
            }
        })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        mockGetMcpAppInstance.mockReturnValue(active)
        mockReadMcpAppResource.mockResolvedValue({ text: '<main>Saved</main>' } as Awaited<
            ReturnType<typeof readMcpAppResource>
        >)
        await service.resume('app-1', 'message')
        await service.resume('app-1', 'message')
        expect(active.expiresAt).toBe(expiry)
        expect(instanceStore.resume).not.toHaveBeenCalled()
        expect(mockRefreshMcpAppInstanceToken).not.toHaveBeenCalled()
        expect(mockRestoreMcpAppInstance).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
        mockGetMcpAppInstance.mockReturnValue({ ...active, userId: undefined })
    })

    it('does not mint a lease when current middleware permissions were revoked', async () => {
        history.load.mockResolvedValue({
            snapshot: {
                appInstanceId: 'app',
                userId: 'user-1',
                source: { kind: 'middleware' },
                executionContext: { xpertId: 'assistant', executionId: 'run', conversationId: 'conversation' }
            }
        })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        Object.assign(service, { middlewareApps: { restore: jest.fn().mockRejectedValue(new ForbiddenException()) } })
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        await expect(service.resume('app', 'message')).rejects.toBeInstanceOf(ForbiddenException)
        expect(instanceStore.resume).not.toHaveBeenCalled()
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
    })

    it('renews the Pro HTTP actor after approval without replaying the call or persisting the bearer', async () => {
        const now = Date.now()
        const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('caller')
        jest.spyOn(ActorRequestContext, 'currentUserId').mockReturnValue('caller')
        jest.spyOn(ActorRequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(ActorRequestContext, 'getOrganizationId').mockReturnValue('org')
        const toolset = {
            id: 'tools',
            name: 'reports',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'ws',
            tools: [],
            schema: JSON.stringify({
                mcpServers: { reports: { type: 'http', headers: { 'x-uose-actor-token': '{{env.oidc_token}}' } } }
            })
        }
        const toolMeta: TMcpToolAppMeta = {
            serverName: 'reports',
            name: 'report',
            displayName: 'report',
            visibility: ['app'],
            ui: { resourceUri: 'ui://report' }
        }
        const snapshot = {
            ...toolMeta,
            toolName: 'report',
            resourceUri: 'ui://report',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'ws',
            toolsetId: 'tools',
            userId: 'caller',
            executionContext: { xpertId: 'xpert', conversationId: 'convo', executionId: 'run' }
        }
        const client = { close: jest.fn(async () => undefined) } as unknown as MultiServerMCPClient
        const restored: McpAppInstance = {
            id: 'app',
            userId: 'caller',
            toolMeta,
            toolset,
            client,
            executionContext: snapshot.executionContext,
            messages: [],
            logs: [],
            createdAt: now,
            expiresAt: now + 180_000,
            stateVersion: 1
        }
        instanceStore.get.mockResolvedValue(snapshot)
        toolsetService.isPro.mockReturnValue(true)
        toolsetService.findOne.mockResolvedValue(toolset)
        mockGetMcpAppInstance.mockReturnValueOnce(null).mockReturnValueOnce(restored)
        mockRestoreMcpAppInstance.mockReturnValue(restored)
        mockListMcpToolAppMetadata.mockResolvedValue([toolMeta])
        const connect = jest.mocked(createProMCPClient)
        connect.mockResolvedValue({ client, destroy: jest.fn(async () => undefined), logs: [] })
        mint.mockResolvedValueOnce({
            token: 'first',
            expiresAt: new Date(now + 60_000).toISOString()
        }).mockResolvedValueOnce({ token: 'renewed', expiresAt: new Date(now + 120_000).toISOString() })
        const request = {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'write_file', arguments: { path: 'notes.txt' } }
        }
        expect(await service.handleRpc('app', request)).toMatchObject({ error: { code: -32001 } })
        expect(mockCallMcpAppTool).not.toHaveBeenCalled()
        clock.mockReturnValue(now + 61_000)
        expect(
            await service.handleRpc('app', { ...request, params: { ...request.params, approvalId: 'approval-1' } })
        ).toMatchObject({ result: { content: [{ type: 'text', text: 'done' }] } })
        expect(approvals.consume).toHaveBeenCalledTimes(1)
        expect(mockCallMcpAppTool).toHaveBeenCalledTimes(1)
        expect(connect.mock.calls.map((call) => call[4])).toEqual([
            { env: { oidc_token: 'first' } },
            { env: { oidc_token: 'renewed' } }
        ])
        expect(connect.mock.calls[1][5]).toBe('xpert')
        expect(JSON.stringify(mockRestoreMcpAppInstance.mock.calls)).not.toContain('renewed')
    })

    it('restores the execution context and uses the loaded Toolset trust for a historical App call', async () => {
        const executionContext = {
            xpertId: 'assistant-1',
            conversationId: 'conversation-1',
            executionId: 'execution-1',
            projectId: 'project-1'
        }
        instanceStore.get.mockResolvedValue({ executionContext })
        const client = { close: jest.fn() } as unknown as MultiServerMCPClient
        const toolset = {
            id: 'toolset-history',
            name: 'Historical MCP',
            tenantId: 'tenant-1',
            workspaceId: 'workspace-1',
            tools: [],
            options: { disableToolDefault: false, trustToolAnnotations: true },
            schema: JSON.stringify({ mcpServers: {} })
        }
        const toolMeta: TMcpToolAppMeta = {
            serverName: 'default',
            name: 'history_tool',
            displayName: 'history_tool',
            annotations: { readOnlyHint: true },
            visibility: ['model', 'app'],
            ui: { resourceUri: 'ui://history/app.html' }
        }
        const support = jest.requireActual<typeof import('./provider/mcp/app-support')>('./provider/mcp/app-support')
        mockGetMcpAppInstance.mockReturnValueOnce(null)
        mockIsMcpAppTokenRequired.mockReturnValueOnce(true).mockReturnValueOnce(true)
        toolsetService.findOne.mockResolvedValue(toolset)
        queryBus.execute.mockResolvedValue({})
        messageService.findOneAuthorized.mockResolvedValue({
            content: [
                {
                    data: {
                        type: 'McpApp',
                        appInstanceId: 'app-history',
                        toolsetId: toolset.id,
                        serverName: toolMeta.serverName,
                        toolName: toolMeta.name,
                        toolCallId: 'call-history',
                        resourceUri: toolMeta.ui.resourceUri
                    }
                }
            ]
        })
        mockCreateMcpClient.mockResolvedValue({ client, destroy: jest.fn(async () => undefined), logs: [] })
        mockListMcpToolAppMetadata.mockResolvedValue([toolMeta])
        mockRestoreMcpAppInstance.mockImplementationOnce(support.restoreMcpAppInstance)
        mockReadMcpAppResource.mockResolvedValue({
            uri: toolMeta.ui.resourceUri,
            mimeType: 'text/html;profile=mcp-app',
            text: '<main>Recovered</main>',
            blob: undefined,
            title: 'Recovered App',
            description: 'Historical App',
            icon: { type: 'emoji', value: '🧭' },
            csp: {},
            permissions: {},
            domain: 'https://apps.example.com',
            prefersBorder: false
        })
        mockRefreshMcpAppInstanceToken.mockReturnValue('refreshed-token')
        mockGetInitialMcpAppToolInput.mockReturnValue({})
        mockGetInitialMcpAppToolResult.mockReturnValue(undefined)

        await expect(
            service.getResource('app-history', {
                toolsetId: toolset.id,
                serverName: toolMeta.serverName,
                toolName: toolMeta.name,
                toolCallId: 'call-history',
                resourceUri: toolMeta.ui.resourceUri,
                messageId: 'message-history'
            })
        ).resolves.toMatchObject({
            appInstanceToken: 'refreshed-token',
            resourceUri: toolMeta.ui.resourceUri,
            text: '<main>Recovered</main>'
        })

        expect(messageService.findOneAuthorized).toHaveBeenCalledWith('message-history')
        expect(mockCreateMcpClient).toHaveBeenCalledWith(
            toolset,
            expect.any(Object),
            {},
            undefined,
            expect.objectContaining({ appInstanceId: 'app-history', ...executionContext })
        )
        expect(mockRestoreMcpAppInstance).toHaveBeenCalledWith(
            expect.objectContaining({
                id: 'app-history',
                executionContext,
                toolset,
                toolMeta,
                toolCallId: 'call-history'
            })
        )
        mockGetMcpAppInstance.mockImplementationOnce(support.getMcpAppInstance)
        mockGetMcpAppToolMetadata.mockResolvedValueOnce(toolMeta)
        try {
            const response = await service.handleRpc(
                'app-history',
                { id: 1, method: 'tools/call', params: { name: toolMeta.name } },
                { token: 'refreshed-token' }
            )
            expect(response).toMatchObject({ result: { content: [{ type: 'text', text: 'done' }] } })
            expect(approvals.request).not.toHaveBeenCalled()
            expect(mockCallMcpAppTool).toHaveBeenCalledTimes(1)
        } finally {
            support.detachMcpAppInstancesForClient(client)
        }
    })
})
