import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { NsjailRunnerClient, NsjailRunnerRequestError } from './nsjail-runner.client'
import { NsjailSandbox } from './nsjail-sandbox'
import * as quotaPolicy from '../../shared/volume/storage-quota-policy'

function createSandbox(client: NsjailRunnerClient, protectProjectContent = false) {
    return new NsjailSandbox({
        client,
        ...(protectProjectContent ? { protectProjectContent: true as const } : {}),
        runtimeId: 'a'.repeat(32),
        workspacePath: '/sandbox/project-1',
        workingDirectory: '/workspace'
    })
}

function waitForPolling(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve))
}

describe('NsjailSandbox', () => {
    beforeEach(() => jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true))
    afterEach(() => jest.restoreAllMocks())
    it('requires a quota-capable runner and forwards the remaining account allowance', async () => {
        const allowance = { maxWorkspaceBytes: 12, maxTemporaryBytes: 16 }
        const getHealth = jest.fn().mockResolvedValue({ capabilities: { storageBudget: false } })
        const execute = jest.fn().mockResolvedValue({ exitCode: 0, output: 'ok' })
        const sandbox = createSandbox({ getHealth, execute } as unknown as NsjailRunnerClient)
        sandbox.bindStorageBudget((operation) => operation(allowance))
        await expect(sandbox.execute('write')).rejects.toMatchObject({ status: 503 })
        expect(execute).not.toHaveBeenCalled()
        getHealth.mockResolvedValue({ capabilities: { storageBudget: true } })
        await sandbox.execute('write')
        expect(execute).toHaveBeenCalledWith('a'.repeat(32), 'write', undefined, allowance)
        execute.mockRejectedValue(new NsjailRunnerRequestError('Storage limit exceeded', 507))
        await expect(sandbox.execute('overflow')).rejects.toMatchObject({
            status: 413,
            response: { code: 'application_storage_limit' }
        })
    })

    it('blocks unbounded terminals and service proxying for a managed account', async () => {
        const createTerminal = jest.fn(),
            proxyService = jest.fn()
        const sandbox = createSandbox({
            createTerminal,
            proxyService,
            getHealth: jest.fn().mockResolvedValue({ capabilities: { storageBudget: true } })
        } as unknown as NsjailRunnerClient)
        sandbox.bindStorageBudget((operation) => operation({ maxWorkspaceBytes: 12, maxTemporaryBytes: 16 }))
        await expect(
            sandbox.open({ cols: 80, onExit: jest.fn(), onOutput: jest.fn(), rows: 24 })
        ).rejects.toMatchObject({ status: 403 })
        await expect(sandbox.proxyServiceRequest({} as never)).rejects.toMatchObject({ status: 403 })
        expect(createTerminal).not.toHaveBeenCalled()
        expect(proxyService).not.toHaveBeenCalled()
    })

    it('reports lost services without recreating a missing runtime during discovery', async () => {
        const createRuntime = jest.fn()
        const listServices = jest
            .fn()
            .mockRejectedValue(
                new NsjailRunnerRequestError('NsJail Runner request failed', 404, 'NsJail runtime not found')
            )
        const sandbox = createSandbox({ createRuntime, listServices } as unknown as NsjailRunnerClient)
        const service = {
            id: 'service',
            conversationId: 'conversation',
            provider: 'nsjail',
            name: 'web',
            command: 'serve',
            workingDirectory: '/workspace',
            status: 'running' as const
        }
        await expect(sandbox.listServices({ services: [service] })).resolves.toMatchObject({
            services: [{ id: 'service', status: 'lost' }]
        })
        expect(listServices).toHaveBeenCalledTimes(1)
        expect(createRuntime).not.toHaveBeenCalled()
    })

    it('does not recreate a vanished runtime to read logs or cancel a service', async () => {
        const missing = new NsjailRunnerRequestError('Runtime not found', 404, 'NsJail runtime not found')
        const createRuntime = jest.fn(),
            getServiceLogs = jest.fn().mockRejectedValue(missing),
            stopService = jest.fn().mockRejectedValue(missing)
        const sandbox = createSandbox({ createRuntime, getServiceLogs, stopService } as never)
        const service = {
            id: 'service',
            conversationId: 'conversation',
            provider: 'nsjail',
            name: 'worker',
            command: 'work',
            workingDirectory: '/workspace',
            status: 'running' as const
        }
        await expect(sandbox.getServiceLogs({ service })).rejects.toBe(missing)
        await expect(sandbox.stopService({ service })).rejects.toBe(missing)
        expect(createRuntime).not.toHaveBeenCalled()
        expect(getServiceLogs).toHaveBeenCalledTimes(1)
        expect(stopService).toHaveBeenCalledTimes(1)
    })

    it('reports terminal exit after the Runner returns the final event', async () => {
        const onExit = jest.fn()
        const pollTerminal = jest.fn().mockResolvedValue({
            exitCode: 0,
            exited: true,
            output: 'done',
            signal: null
        })
        const sandbox = createSandbox({
            createTerminal: jest.fn().mockResolvedValue('terminal'),
            pollTerminal
        } as unknown as NsjailRunnerClient)

        await sandbox.open({ cols: 80, onExit, onOutput: jest.fn(), rows: 24 })
        await waitForPolling()

        expect(pollTerminal).toHaveBeenCalledTimes(1)
        expect(onExit).toHaveBeenCalledWith({ exitCode: 0, signal: null })
    })

    it('reports a permanent terminal Runner error separately from process exit', async () => {
        const onError = jest.fn()
        const onExit = jest.fn()
        const pollTerminal = jest.fn().mockRejectedValue(new NsjailRunnerRequestError('Runtime not found', 404))
        const sandbox = createSandbox({
            createTerminal: jest.fn().mockResolvedValue('terminal'),
            pollTerminal
        } as unknown as NsjailRunnerClient)

        await sandbox.open({ cols: 80, onError, onExit, onOutput: jest.fn(), rows: 24 })
        await waitForPolling()
        await waitForPolling()

        expect(pollTerminal).toHaveBeenCalledTimes(1)
        expect(onError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Runtime not found' }))
        expect(onExit).not.toHaveBeenCalled()
    })

    it('atomically recreates a missing runtime and retries each operation once', async () => {
        const runtimeNotFound = new NsjailRunnerRequestError(
            'NsJail Runner request failed',
            404,
            'NsJail runtime not found'
        )
        const result = { exitCode: 0, output: 'ok', timedOut: false, truncated: false }
        const execute = jest
            .fn()
            .mockRejectedValueOnce(runtimeNotFound)
            .mockRejectedValueOnce(runtimeNotFound)
            .mockResolvedValue(result)
        const createRuntime = jest.fn().mockResolvedValue(undefined)
        const sandbox = createSandbox({ createRuntime, execute } as unknown as NsjailRunnerClient, true)

        await expect(Promise.all([sandbox.execute('first'), sandbox.execute('second')])).resolves.toEqual([
            result,
            result
        ])

        expect(createRuntime).toHaveBeenCalledTimes(1)
        expect(createRuntime).toHaveBeenCalledWith({
            runtimeId: 'a'.repeat(32),
            protectProjectContent: true,
            workingDirectory: '/workspace',
            workspacePath: '/sandbox/project-1'
        })
        expect(execute).toHaveBeenCalledTimes(4)
    })

    it('does not loop when the operation still returns runtime 404 after recovery', async () => {
        const runtimeNotFound = new NsjailRunnerRequestError(
            'NsJail Runner request failed',
            404,
            'NsJail runtime not found'
        )
        const execute = jest.fn().mockRejectedValue(runtimeNotFound)
        const createRuntime = jest.fn().mockResolvedValue(undefined)
        const sandbox = createSandbox({ createRuntime, execute } as unknown as NsjailRunnerClient)

        await expect(sandbox.execute('command')).rejects.toBe(runtimeNotFound)

        expect(createRuntime).toHaveBeenCalledTimes(1)
        expect(execute).toHaveBeenCalledTimes(2)
    })

    it('maps managed service state through the existing adapter contract', async () => {
        const onStateChange = jest.fn()
        const startService = jest.fn().mockResolvedValue({
            actualPort: 3000,
            exitCode: null,
            serviceId: 'service',
            signal: null,
            startedAt: '2026-07-13T00:00:00Z',
            status: 'running',
            stoppedAt: null,
            transportMode: 'http'
        })
        const sandbox = createSandbox({ startService } as unknown as NsjailRunnerClient)

        await expect(
            sandbox.startService({
                command: 'node server.js',
                cwd: '/workspace',
                onStateChange,
                port: 3000,
                serviceId: 'service'
            })
        ).resolves.toEqual(
            expect.objectContaining({
                actualPort: 3000,
                status: 'running',
                transportMode: 'http'
            })
        )
        expect(onStateChange.mock.calls.map(([state]) => state.status)).toEqual(['starting', 'running'])
    })

    it('forwards the original request body bytes to the Runner proxy', async () => {
        const body = Buffer.from('{ "second": 2, "first": 1 }\n')
        const proxyService = jest.fn().mockResolvedValue(new Response(null, { status: 204 }))
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const response = Object.assign(new EventEmitter(), {
            headersSent: false,
            setHeader: jest.fn(),
            end: jest.fn(),
            statusCode: 200,
            write: jest.fn().mockReturnValue(true)
        })
        const incoming = Object.assign(Readable.from([body]), {
            headers: {
                'content-length': String(body.byteLength),
                'content-type': 'application/json'
            },
            method: 'POST'
        })

        await sandbox.proxyServiceRequest({
            path: '/api',
            request: incoming as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(proxyService).toHaveBeenCalledWith(
            'a'.repeat(32),
            'service',
            expect.objectContaining({
                bodyBase64: body.toString('base64'),
                method: 'POST',
                path: '/api'
            }),
            expect.anything()
        )
    })

    it('rewrites preview paths and filters upstream length after changing the body', async () => {
        const proxyService = jest.fn().mockResolvedValue(
            new Response('<script src="/app.js"></script>', {
                headers: {
                    'content-length': '31',
                    'content-type': 'text/html; charset=utf-8'
                },
                status: 200
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const response = Object.assign(new EventEmitter(), {
            body: '',
            headers: new Map<string, number | string | string[]>(),
            headersSent: false,
            setHeader(name: string, value: number | string | string[]) {
                this.headers.set(name.toLowerCase(), value)
            },
            end(chunk?: string | Buffer) {
                this.body = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : (chunk ?? '')
                this.headersSent = true
            },
            statusCode: 200,
            write: jest.fn()
        })
        const previewUrl = '/api/sandbox/conversations/conversation/services/service/proxy/'

        await sandbox.proxyServiceRequest({
            path: '/',
            request: Object.assign(new EventEmitter(), {
                headers: {},
                method: 'GET',
                readableEnded: true
            }) as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl,
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(response.body).toContain(`src="${previewUrl}app.js"`)
        expect(response.headers.has('content-length')).toBe(false)
    })

    it('preserves redirects while keeping root-relative locations inside the preview proxy', async () => {
        const proxyService = jest.fn().mockResolvedValue(
            new Response(null, {
                headers: {
                    location: '/login?next=%2F',
                    'x-xpert-nsjail-proxy-response': '1'
                },
                status: 302
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const response = Object.assign(new EventEmitter(), {
            headers: new Map<string, number | string | string[]>(),
            headersSent: false,
            setHeader(name: string, value: number | string | string[]) {
                this.headers.set(name.toLowerCase(), value)
            },
            end: jest.fn(),
            statusCode: 200,
            write: jest.fn().mockReturnValue(true)
        })

        await sandbox.proxyServiceRequest({
            path: '/',
            request: Object.assign(new EventEmitter(), {
                headers: {},
                method: 'GET',
                readableEnded: true
            }) as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(response.statusCode).toBe(302)
        expect(response.headers.get('location')).toBe('/preview/login?next=%2F')
        expect(response.headers.has('x-xpert-nsjail-proxy-response')).toBe(false)
    })

    it('rejects rewriteable preview responses larger than 16 MiB', async () => {
        const proxyService = jest.fn().mockResolvedValue(
            new Response('x'.repeat(16 * 1024 * 1024 + 1), {
                headers: { 'content-type': 'text/html; charset=utf-8' },
                status: 200
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const response = Object.assign(new EventEmitter(), {
            body: '',
            headers: new Map<string, number | string | string[]>(),
            headersSent: false,
            setHeader(name: string, value: number | string | string[]) {
                this.headers.set(name.toLowerCase(), value)
            },
            end(chunk?: string | Buffer) {
                this.body = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : (chunk ?? '')
                this.headersSent = true
            },
            statusCode: 200,
            write: jest.fn().mockReturnValue(true)
        })

        await sandbox.proxyServiceRequest({
            path: '/',
            request: Object.assign(new EventEmitter(), {
                headers: {},
                method: 'GET',
                readableEnded: true
            }) as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(response.statusCode).toBe(502)
        expect(response.body).toContain('exceeds 16777216 bytes')
    })

    it('streams SSE response chunks without buffering the response body', async () => {
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('data: one\n\n'))
                controller.enqueue(new TextEncoder().encode('data: two\n\n'))
                controller.close()
            }
        })
        const proxyService = jest.fn().mockResolvedValue(
            new Response(stream, {
                headers: { 'content-type': 'text/event-stream' },
                status: 200
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const chunks: string[] = []
        const response = Object.assign(new EventEmitter(), {
            headersSent: false,
            setHeader: jest.fn(),
            end: jest.fn(() => {
                response.headersSent = true
            }),
            statusCode: 200,
            write(chunk: Buffer) {
                chunks.push(chunk.toString('utf8'))
                return true
            }
        })

        await sandbox.proxyServiceRequest({
            path: '/events',
            request: Object.assign(new EventEmitter(), {
                headers: {},
                method: 'GET',
                readableEnded: true
            }) as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(chunks.join('')).toBe('data: one\n\ndata: two\n\n')
        expect(response.end).toHaveBeenCalledTimes(1)
    })

    it('waits for downstream drain before reading more upstream data', async () => {
        const read = jest
            .fn()
            .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('first') })
            .mockResolvedValueOnce({ done: false, value: new TextEncoder().encode('second') })
            .mockResolvedValueOnce({ done: true, value: undefined })
        const reader = {
            cancel: jest.fn().mockResolvedValue(undefined),
            read,
            releaseLock: jest.fn()
        }
        const proxyService = jest.fn().mockResolvedValue({
            body: { getReader: () => reader },
            headers: new Headers({ 'content-type': 'application/octet-stream' }),
            status: 200
        })
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const incoming = Object.assign(new EventEmitter(), {
            headers: {},
            method: 'GET',
            readableEnded: true
        })
        const chunks: string[] = []
        const response = Object.assign(new EventEmitter(), {
            headersSent: false,
            setHeader: jest.fn(),
            end: jest.fn(),
            statusCode: 200,
            write: jest
                .fn()
                .mockImplementationOnce((chunk: Buffer) => {
                    chunks.push(chunk.toString('utf8'))
                    return false
                })
                .mockImplementation((chunk: Buffer) => {
                    chunks.push(chunk.toString('utf8'))
                    return true
                })
        })

        const operation = sandbox.proxyServiceRequest({
            path: '/download',
            request: incoming as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })
        await waitForPolling()

        expect(read).toHaveBeenCalledTimes(1)
        response.emit('drain')
        await operation

        expect(chunks).toEqual(['first', 'second'])
        expect(response.end).toHaveBeenCalledTimes(1)
    })

    it('aborts the Runner request and cancels its body when the browser disconnects', async () => {
        const cancel = jest.fn()
        let streamController: ReadableStreamDefaultController<Uint8Array> | null = null
        const stream = new ReadableStream<Uint8Array>({
            cancel,
            start(controller) {
                streamController = controller
            }
        })
        const proxyService = jest.fn().mockResolvedValue(
            new Response(stream, {
                headers: { 'content-type': 'text/event-stream' },
                status: 200
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const incoming = Object.assign(new EventEmitter(), {
            headers: {},
            method: 'GET',
            readableEnded: true
        })
        const response = Object.assign(new EventEmitter(), {
            headersSent: false,
            setHeader: jest.fn(),
            end: jest.fn(),
            statusCode: 200,
            write: jest.fn().mockReturnValue(true)
        })

        const operation = sandbox.proxyServiceRequest({
            path: '/events',
            request: incoming as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })
        await waitForPolling()
        response.emit('close')
        await waitForPolling()

        const signal = proxyService.mock.calls[0]?.[3] as AbortSignal | undefined
        const wasCanceled = cancel.mock.calls.length > 0
        if (!wasCanceled) {
            streamController?.close()
        }
        await operation

        expect(signal?.aborted).toBe(true)
        expect(cancel).toHaveBeenCalledTimes(1)
        expect(response.end).not.toHaveBeenCalled()
    })

    it('does not expose platform credentials to the sandbox service or accept its cookies', async () => {
        const upstreamHeaders = new Headers({
            'content-type': 'text/plain',
            'x-xpert-nsjail-proxy-response': '1'
        })
        upstreamHeaders.append('set-cookie', 'session=abc; Path=/; HttpOnly')
        upstreamHeaders.append('set-cookie', 'csrf=def; Path=/; SameSite=Lax')
        upstreamHeaders.set('service-worker-allowed', '/')
        const proxyService = jest.fn().mockResolvedValue(
            new Response('ok', {
                headers: upstreamHeaders,
                status: 200
            })
        )
        const sandbox = createSandbox({ proxyService } as unknown as NsjailRunnerClient)
        const response = Object.assign(new EventEmitter(), {
            headers: new Map<string, number | string | string[]>(),
            headersSent: false,
            setHeader(name: string, value: number | string | string[]) {
                this.headers.set(name.toLowerCase(), value)
            },
            end: jest.fn(() => {
                response.headersSent = true
            }),
            statusCode: 200,
            write: jest.fn().mockReturnValue(true)
        })

        await sandbox.proxyServiceRequest({
            path: '/',
            request: Object.assign(new EventEmitter(), {
                headers: {
                    authorization: 'Bearer platform-token',
                    cookie: 'session=platform',
                    'x-api-key': 'platform-api-key',
                    'x-client-secret': 'platform-client-secret',
                    'x-csrf-token': 'platform-csrf',
                    'x-request-id': 'request-id'
                },
                method: 'GET',
                readableEnded: true
            }) as never,
            response: response as never,
            service: {
                command: 'node server.js',
                conversationId: 'conversation',
                id: 'service',
                name: 'web',
                previewUrl: '/preview/',
                provider: 'nsjail',
                status: 'running',
                transportMode: 'http',
                workingDirectory: '/workspace'
            }
        })

        expect(proxyService).toHaveBeenCalledWith(
            'a'.repeat(32),
            'service',
            expect.objectContaining({
                headers: { 'x-request-id': 'request-id' }
            }),
            expect.anything()
        )
        expect(response.headers.has('set-cookie')).toBe(false)
        expect(response.headers.has('service-worker-allowed')).toBe(false)
        expect(response.headers.has('x-xpert-nsjail-proxy-response')).toBe(false)
    })
})
