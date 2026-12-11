import { NsjailRunnerClient } from './nsjail-runner.client'

describe('NsjailRunnerClient', () => {
    const fetchSpy = jest.spyOn(global, 'fetch')
    const client = new NsjailRunnerClient({ baseUrl: 'http://runner:8090/', token: 'secret' })

    beforeEach(() => {
        fetchSpy.mockReset()
    })

    afterAll(() => {
        fetchSpy.mockRestore()
    })

    it('allows a storage-budget upload to finish snapshotting a large workspace', async () => {
        jest.useFakeTimers()
        try {
            fetchSpy.mockImplementationOnce(async (_, options) => {
                await new Promise((resolve) => setTimeout(resolve, 11_000))
                if (options?.signal?.aborted) throw new Error('Upload aborted during snapshot')
                return new Response('[]', { status: 200 })
            })
            const upload = client.uploadFiles('a'.repeat(32), [], { maxWorkspaceBytes: 1024, maxTemporaryBytes: 512 })
            await jest.advanceTimersByTimeAsync(11_000)
            await expect(upload).resolves.toEqual([])
        } finally {
            jest.useRealTimers()
        }
    })

    it('checks authenticated Runner health', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ status: 'ok' }), {
                headers: { 'content-type': 'application/json' },
                status: 200
            })
        )

        await expect(client.isHealthy()).resolves.toBe(true)
        expect(fetchSpy).toHaveBeenCalledWith(
            'http://runner:8090/health',
            expect.objectContaining({
                headers: expect.objectContaining({ authorization: 'Bearer secret' }),
                method: 'GET'
            })
        )
    })

    it('treats legacy Runner health as available without Project Content protection', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ status: 'ok' }), {
                headers: { 'content-type': 'application/json' },
                status: 200
            })
        )

        await expect(client.getHealth()).resolves.toEqual({
            available: true,
            capabilities: {
                projectContentReadOnly: false,
                appDataProtection: false,
                storageBudget: false,
                atomicWorkspaceFiles: false,
                processPrivateFiles: false,
                processStartup: false,
                processCancellation: false
            },
            protocolVersion: null
        })
    })

    it('parses the Runner protocol and Project Content capability', async () => {
        fetchSpy.mockResolvedValue(
            new Response(
                JSON.stringify({
                    capabilities: {
                        projectContentReadOnly: true,
                        appDataProtection: true,
                        storageBudget: true,
                        atomicWorkspaceFiles: true,
                        processPrivateFiles: true,
                        processStartup: true,
                        processCancellation: true
                    },
                    protocolVersion: 4,
                    status: 'ok'
                }),
                {
                    headers: { 'content-type': 'application/json' },
                    status: 200
                }
            )
        )

        await expect(client.getHealth()).resolves.toEqual({
            available: true,
            capabilities: {
                projectContentReadOnly: true,
                appDataProtection: true,
                storageBudget: true,
                atomicWorkspaceFiles: true,
                processPrivateFiles: true,
                processStartup: true,
                processCancellation: true
            },
            protocolVersion: 4
        })
    })

    it.each(['json', 'stream'])('preserves the snapshot conflict code in a %s response', async (transport) => {
        const failure = { error: 'Inspection interrupted', code: 'workspace_snapshot_unstable' }
        const stream = transport === 'stream'
        fetchSpy.mockResolvedValue(
            new Response(
                stream ? JSON.stringify({ ...failure, type: 'error', status: 409 }) + '\n' : JSON.stringify(failure),
                {
                    status: stream ? 200 : 409,
                    headers: { 'content-type': stream ? 'application/x-ndjson' : 'application/json' }
                }
            )
        )
        const runtime = 'a'.repeat(32)
        const execution = stream ? client.streamExecute(runtime, 'pwd', jest.fn()) : client.execute(runtime, 'pwd')
        await expect(execution).rejects.toMatchObject({ status: 409, runnerMessage: failure.error, code: failure.code })
        expect(fetchSpy).toHaveBeenCalledTimes(1)
    })

    it('maps execute options and validates the Runner result', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ exitCode: 0, output: 'ok\n', timedOut: false, truncated: false }), {
                headers: { 'content-type': 'application/json' },
                status: 200
            })
        )

        await expect(
            client.execute('a'.repeat(32), 'printf ok', { maxOutputBytes: 1234, timeoutMs: 2500 })
        ).resolves.toEqual({ exitCode: 0, output: 'ok\n', timedOut: false, truncated: false })

        expect(fetchSpy).toHaveBeenCalledWith(
            `http://runner:8090/v1/runtimes/${'a'.repeat(32)}/exec`,
            expect.objectContaining({
                body: JSON.stringify({ command: 'printf ok', maxOutputBytes: 1234, timeoutMs: 2500 }),
                headers: expect.objectContaining({ authorization: 'Bearer secret' }),
                method: 'POST'
            })
        )
    })

    it('delivers complete stream lines and returns the final result', async () => {
        const stream = new ReadableStream<Uint8Array>({
            start(controller) {
                controller.enqueue(new TextEncoder().encode('{"data":"first","type":"line"}\n{"data":"sec'))
                controller.enqueue(
                    new TextEncoder().encode(
                        'ond","type":"line"}\n{"result":{"exitCode":0,"output":"first\\nsecond\\n","timedOut":false,"truncated":false},"type":"result"}\n'
                    )
                )
                controller.close()
            }
        })
        fetchSpy.mockResolvedValue(new Response(stream, { status: 200 }))
        const onLine = jest.fn()

        await expect(client.streamExecute('b'.repeat(32), 'command', onLine, { timeoutMs: 1000 })).resolves.toEqual({
            exitCode: 0,
            output: 'first\nsecond\n',
            timedOut: false,
            truncated: false
        })
        expect(onLine.mock.calls).toEqual([['first'], ['second']])
    })

    it('rejects malformed Runner results instead of trusting the RPC boundary', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ exitCode: '0', output: 'ok', timedOut: false, truncated: false }), {
                headers: { 'content-type': 'application/json' },
                status: 200
            })
        )

        await expect(client.execute('c'.repeat(32), 'command')).rejects.toThrow('invalid execution result')
    })

    it('rejects malformed nullable service fields at the RPC boundary', async () => {
        fetchSpy.mockResolvedValue(
            new Response(
                JSON.stringify([
                    {
                        actualPort: '8765',
                        exitCode: null,
                        serviceId: 'web',
                        signal: null,
                        startedAt: null,
                        status: 'running',
                        stoppedAt: null,
                        transportMode: 'http'
                    }
                ]),
                { headers: { 'content-type': 'application/json' }, status: 200 }
            )
        )

        await expect(client.listServices('d'.repeat(32))).rejects.toThrow('invalid service state')
    })

    it('preserves permanent HTTP status for terminal polling decisions', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ error: 'Terminal session not found' }), {
                headers: { 'content-type': 'application/json' },
                status: 404
            })
        )

        await expect(client.pollTerminal('e'.repeat(32), 'terminal')).rejects.toMatchObject({
            runnerMessage: 'Terminal session not found',
            status: 404
        })
    })

    it.each([302, 404, 500])(
        'returns proxied HTTP %s responses without following or converting them',
        async (status) => {
            fetchSpy.mockResolvedValue(
                new Response(null, {
                    headers: { 'x-xpert-nsjail-proxy-response': '1' },
                    status
                })
            )

            await expect(
                client.proxyService('f'.repeat(32), 'web', {
                    bodyBase64: '',
                    headers: {},
                    method: 'GET',
                    path: '/'
                })
            ).resolves.toMatchObject({ status })
            expect(fetchSpy).toHaveBeenLastCalledWith(
                `http://runner:8090/v1/runtimes/${'f'.repeat(32)}/services/web/proxy`,
                expect.objectContaining({ redirect: 'manual' })
            )
        }
    )

    it('keeps unmarked Runner failures in the RPC error path', async () => {
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ error: 'NsJail runtime not found' }), {
                headers: { 'content-type': 'application/json' },
                status: 404
            })
        )

        await expect(
            client.proxyService('f'.repeat(32), 'web', {
                bodyBase64: '',
                headers: {},
                method: 'GET',
                path: '/'
            })
        ).rejects.toMatchObject({
            runnerMessage: 'NsJail runtime not found',
            status: 404
        })
    })

    it('cancels an in-flight proxy request when the downstream signal aborts', async () => {
        const controller = new AbortController()
        fetchSpy.mockImplementation(
            (_input, init) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener(
                        'abort',
                        () => {
                            const error = new Error('aborted')
                            error.name = 'AbortError'
                            reject(error)
                        },
                        { once: true }
                    )
                })
        )

        const response = client.proxyService(
            'f'.repeat(32),
            'web',
            {
                bodyBase64: '',
                headers: {},
                method: 'GET',
                path: '/'
            },
            controller.signal
        )
        controller.abort()

        await expect(response).rejects.toMatchObject({ name: 'AbortError' })
        expect(fetchSpy).toHaveBeenLastCalledWith(
            expect.any(String),
            expect.objectContaining({ signal: controller.signal })
        )
    })
})
