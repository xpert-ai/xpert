import { SandboxTerminalClosedReason, SandboxTerminalErrorCode, SandboxTerminalServerEvent } from '@xpert-ai/contracts'
import type { SandboxTerminalOpenOptions } from '@xpert-ai/plugin-sdk'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { Socket } from 'socket.io'
import { SocketRequestContextInterceptor } from '@xpert-ai/server-core'
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host'
import { defer, firstValueFrom } from 'rxjs'
import { SandboxConversationContextService } from './sandbox-conversation-context.service'
import { SandboxTerminalGateway } from './sandbox-terminal.gateway'
import { ForbiddenException } from '@nestjs/common'

describe('SandboxTerminalGateway', () => {
    let gateway: SandboxTerminalGateway
    let sandboxConversationContextService: {
        resolveConversationSandbox: jest.Mock
    }
    let client: {
        emit: jest.Mock
        handshake?: {
            auth?: { organizationId?: string }
            headers?: { 'organization-id'?: string; 'tenant-id'?: string }
            user?: {
                id: string
                tenantId: string
            }
        }
        id: string
    }

    beforeEach(() => {
        sandboxConversationContextService = {
            resolveConversationSandbox: jest.fn()
        }
        gateway = new SandboxTerminalGateway(
            sandboxConversationContextService as unknown as SandboxConversationContextService
        )
        client = {
            emit: jest.fn(),
            id: 'socket-1'
        }
    })

    afterEach(() => {
        jest.clearAllMocks()
    })

    it('preserves each authenticated socket context during concurrent workspace resolution', async () => {
        const entered: string[] = []
        const resolved: string[] = []
        let release: () => void = () => undefined
        const bothEntered = new Promise<void>((resolve) => {
            release = resolve
        })
        sandboxConversationContextService.resolveConversationSandbox.mockImplementation(async ({ actor }) => {
            entered.push(actor.id)
            if (entered.length === 2) release()
            await bothEntered

            expect(RequestContext.currentUserId()).toBe(actor.id)
            expect(RequestContext.currentTenantId()).toBe(actor.tenantId)
            expect(RequestContext.getOrganizationId()).toBe(`org-${actor.id}`)
            expect(RequestContext.currentInitiatorId()).toEqual(actor.id)
            resolved.push(actor.id)
            return { provider: 'unsupported', sandbox: {} }
        })

        await Promise.all(
            ['first', 'second'].map((id) => {
                const socket = {
                    id,
                    emit: jest.fn(),
                    handshake: {
                        user: { id, tenantId: `tenant-${id}` },
                        // Client secrets normalize scope into headers; JWT clients send auth scope.
                        ...(id === 'first'
                            ? { headers: { 'organization-id': `org-${id}`, 'tenant-id': 'untrusted-tenant' } }
                            : { auth: { organizationId: `org-${id}` } })
                    }
                }
                const env = new ExecutionContextHost([socket])
                return firstValueFrom(
                    new SocketRequestContextInterceptor().intercept(env, {
                        handle: () =>
                            defer(() =>
                                gateway.open(
                                    { conversationId: `conversation-${id}`, requestId: id, cols: 80, rows: 24 },
                                    env.switchToWs().getClient<Socket>()
                                )
                            )
                    })
                )
            })
        )

        expect(entered).toEqual(['first', 'second'])
        expect(resolved).toEqual(['first', 'second'])
        expect(RequestContext.currentUserId()).toBeNull()
    })

    it('opens terminal sessions and forwards input and resize operations', async () => {
        client.handshake = {
            user: {
                id: 'user-1',
                tenantId: 'tenant-1'
            }
        }
        let openOptions: SandboxTerminalOpenOptions | null = null
        const session = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'local-shell-sandbox',
            sandbox: {
                backend: {
                    open: jest.fn((options: SandboxTerminalOpenOptions) => {
                        openOptions = options
                        return session
                    })
                }
            },
            workingDirectory: '/workspace/project-1'
        })

        await gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                projectId: 'project-1',
                requestId: 'request-1',
                rows: 32
            },
            client as unknown as Socket
        )

        expect(sandboxConversationContextService.resolveConversationSandbox).toHaveBeenCalledWith({
            actor: {
                id: 'user-1',
                tenantId: 'tenant-1'
            },
            conversationId: 'conversation-1',
            projectId: 'project-1'
        })
        expect(openOptions?.cols).toBe(120)
        expect(openOptions?.rows).toBe(32)
        expect(client.emit).toHaveBeenCalledWith(
            SandboxTerminalServerEvent.Opened,
            expect.objectContaining({
                provider: 'local-shell-sandbox',
                requestId: 'request-1',
                sessionId: expect.any(String),
                workingDirectory: '/workspace/project-1'
            })
        )

        const openedPayload = findEmitPayload(client.emit, SandboxTerminalServerEvent.Opened)
        const sessionId = openedPayload?.sessionId
        expect(typeof sessionId).toBe('string')

        await gateway.input(
            {
                data: 'ls\r',
                sessionId
            },
            client as unknown as Socket
        )
        await gateway.resize(
            {
                cols: 140,
                rows: 40,
                sessionId
            },
            client as unknown as Socket
        )

        expect(session.write).toHaveBeenCalledWith('ls\r')
        expect(session.resize).toHaveBeenCalledWith(140, 40)

        openOptions?.onOutput('file-a\r\n')
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Output, {
            data: 'file-a\r\n',
            sessionId
        })
    })

    it('returns unsupported provider errors when the sandbox backend has no terminal adapter', async () => {
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'legacy-provider',
            sandbox: {
                backend: {
                    execute: jest.fn()
                }
            },
            workingDirectory: '/workspace/project-1'
        })

        await gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-unsupported',
                rows: 32
            },
            client as unknown as Socket
        )

        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Error, {
            code: SandboxTerminalErrorCode.UnsupportedProvider,
            message: 'Sandbox provider "legacy-provider" does not support terminal sessions.',
            requestId: 'request-unsupported'
        })
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Closed, {
            reason: SandboxTerminalClosedReason.UnsupportedProvider,
            requestId: 'request-unsupported'
        })
    })

    it('preserves the provider restriction code for clients to show capability guidance', async () => {
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'docker-sandbox',
            sandbox: {
                backend: {
                    open: jest.fn().mockRejectedValue(
                        new ForbiddenException({
                            code: SandboxTerminalErrorCode.ComputerDesktopRequired,
                            message: 'Use the Computer desktop terminal.'
                        })
                    )
                }
            }
        })
        await gateway.open(
            { conversationId: 'conversation-1', requestId: 'restriction', cols: 80, rows: 24 },
            client as unknown as Socket
        )
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Error, {
            code: SandboxTerminalErrorCode.ComputerDesktopRequired,
            message: 'Use the Computer desktop terminal.',
            requestId: 'restriction'
        })
        expect(client.emit).not.toHaveBeenCalledWith(SandboxTerminalServerEvent.Opened, expect.anything())
    })

    it('forwards terminal transport errors instead of reporting a normal process exit', async () => {
        let openOptions: SandboxTerminalOpenOptions | null = null
        const session = { close: jest.fn(), resize: jest.fn(), write: jest.fn() }
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'nsjail',
            sandbox: {
                backend: {
                    open: jest.fn((options: SandboxTerminalOpenOptions) => {
                        openOptions = options
                        return session
                    })
                }
            },
            workingDirectory: '/workspace'
        })

        await gateway.open(
            {
                cols: 80,
                conversationId: 'conversation-1',
                requestId: 'request-error',
                rows: 24
            },
            client as unknown as Socket
        )
        const sessionId = findEmitPayload(client.emit, SandboxTerminalServerEvent.Opened)?.sessionId

        openOptions?.onError?.(new Error('NsJail Runner authentication failed'))
        await Promise.resolve()

        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Error, {
            code: SandboxTerminalErrorCode.ProviderUnavailable,
            message: 'NsJail Runner authentication failed',
            sessionId
        })
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Closed, {
            reason: SandboxTerminalClosedReason.Error,
            sessionId
        })
        expect(client.emit).not.toHaveBeenCalledWith(
            SandboxTerminalServerEvent.Exit,
            expect.objectContaining({ sessionId })
        )
        expect(session.close).toHaveBeenCalledTimes(1)
    })

    it('closes sessions explicitly and on socket disconnect', async () => {
        const firstSession = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        const secondSession = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        const backend = {
            open: jest.fn().mockResolvedValueOnce(firstSession).mockResolvedValueOnce(secondSession)
        }
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'local-shell-sandbox',
            sandbox: {
                backend
            },
            workingDirectory: '/workspace/project-1'
        })

        await gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-close-1',
                rows: 32
            },
            client as unknown as Socket
        )
        const firstSessionId = findEmitPayload(
            client.emit,
            SandboxTerminalServerEvent.Opened,
            'request-close-1'
        )?.sessionId

        await gateway.close(
            {
                sessionId: firstSessionId
            },
            client as unknown as Socket
        )

        expect(firstSession.close).toHaveBeenCalled()
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Closed, {
            reason: SandboxTerminalClosedReason.ClientClosed,
            sessionId: firstSessionId
        })

        await gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-close-2',
                rows: 32
            },
            client as unknown as Socket
        )
        const secondSessionId = findEmitPayload(
            client.emit,
            SandboxTerminalServerEvent.Opened,
            'request-close-2'
        )?.sessionId

        await gateway.handleDisconnect(client as unknown as Socket)

        expect(secondSession.close).toHaveBeenCalled()
        expect(client.emit).not.toHaveBeenCalledWith(SandboxTerminalServerEvent.Closed, {
            reason: SandboxTerminalClosedReason.SocketDisconnected,
            sessionId: secondSessionId
        })
    })

    it('cancels a pending open by request id and closes a session that resolves late', async () => {
        let resolveSession: ((session: { close: jest.Mock; resize: jest.Mock; write: jest.Mock }) => void) | null = null
        let markOpenStarted: () => void = () => undefined
        const openStarted = new Promise<void>((resolve) => {
            markOpenStarted = resolve
        })
        const session = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        const openPromise = new Promise<typeof session>((resolve) => {
            resolveSession = resolve
        })
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'nsjail',
            sandbox: {
                backend: {
                    open: jest.fn(() => {
                        markOpenStarted()
                        return openPromise
                    })
                }
            },
            workingDirectory: '/workspace'
        })

        const gatewayOpen = gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-pending',
                rows: 32
            },
            client as unknown as Socket
        )
        await openStarted

        await gateway.close(
            {
                requestId: 'request-pending'
            },
            client as unknown as Socket
        )
        resolveSession?.(session)
        await gatewayOpen

        expect(session.close).toHaveBeenCalledTimes(1)
        expect(client.emit).toHaveBeenCalledWith(SandboxTerminalServerEvent.Closed, {
            reason: SandboxTerminalClosedReason.ClientClosed,
            requestId: 'request-pending'
        })
        expect(client.emit).not.toHaveBeenCalledWith(
            SandboxTerminalServerEvent.Opened,
            expect.objectContaining({ requestId: 'request-pending' })
        )
    })

    it('closes a pending session that resolves after its socket disconnects', async () => {
        let resolveSession: ((session: { close: jest.Mock; resize: jest.Mock; write: jest.Mock }) => void) | null = null
        let markOpenStarted: () => void = () => undefined
        const openStarted = new Promise<void>((resolve) => {
            markOpenStarted = resolve
        })
        const session = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        const openPromise = new Promise<typeof session>((resolve) => {
            resolveSession = resolve
        })
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'nsjail',
            sandbox: {
                backend: {
                    open: jest.fn(() => {
                        markOpenStarted()
                        return openPromise
                    })
                }
            },
            workingDirectory: '/workspace'
        })

        const gatewayOpen = gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-disconnected',
                rows: 32
            },
            client as unknown as Socket
        )
        await openStarted

        await gateway.handleDisconnect(client as unknown as Socket)
        resolveSession?.(session)
        await gatewayOpen

        expect(session.close).toHaveBeenCalledTimes(1)
        expect(client.emit).not.toHaveBeenCalledWith(
            SandboxTerminalServerEvent.Opened,
            expect.objectContaining({ requestId: 'request-disconnected' })
        )
    })

    it('closes an opened session by its request id when the opened event has not reached the client', async () => {
        const session = {
            close: jest.fn(),
            resize: jest.fn(),
            write: jest.fn()
        }
        sandboxConversationContextService.resolveConversationSandbox.mockResolvedValue({
            provider: 'nsjail',
            sandbox: {
                backend: {
                    open: jest.fn(() => session)
                }
            },
            workingDirectory: '/workspace'
        })

        await gateway.open(
            {
                cols: 120,
                conversationId: 'conversation-1',
                requestId: 'request-opened',
                rows: 32
            },
            client as unknown as Socket
        )

        await gateway.close(
            {
                requestId: 'request-opened'
            },
            client as unknown as Socket
        )

        expect(session.close).toHaveBeenCalledTimes(1)
        expect(client.emit).toHaveBeenCalledWith(
            SandboxTerminalServerEvent.Closed,
            expect.objectContaining({
                reason: SandboxTerminalClosedReason.ClientClosed,
                sessionId: expect.any(String)
            })
        )
    })
})

function findEmitPayload(emit: jest.Mock, eventName: SandboxTerminalServerEvent, requestId?: string) {
    const matchingCall = emit.mock.calls.find(([event, payload]) => {
        if (event !== eventName) {
            return false
        }
        if (!requestId) {
            return true
        }
        return typeof payload === 'object' && payload !== null && Reflect.get(payload, 'requestId') === requestId
    })
    return matchingCall?.[1] as { requestId?: string; sessionId?: string } | undefined
}
