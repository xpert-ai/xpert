import { NsjailRunnerClient, NsjailRunnerRequestError } from './nsjail-runner.client'
import { NsjailSandbox } from './nsjail-sandbox'

const runtimeId = 'a'.repeat(32)
const request = { serviceId: 'process', command: 'exit 7', cwd: '/workspace', env: [], port: null, readyPattern: null }
const exited = {
    serviceId: 'process',
    status: 'failed',
    exitCode: 7,
    signal: null,
    actualPort: null,
    startedAt: null,
    stoppedAt: null,
    transportMode: 'none'
}

describe('explicit process startup', () => {
    afterEach(() => jest.restoreAllMocks())

    it.each([undefined, false, 'true'])(
        'rejects an unsupported Runner capability %p before launch',
        async (capability) => {
            const fetch = jest.spyOn(global, 'fetch').mockResolvedValue(
                new Response(
                    JSON.stringify({
                        status: 'ok',
                        capabilities: { processPrivateFiles: true, processStartup: capability }
                    })
                )
            )
            const client = new NsjailRunnerClient({ baseUrl: 'http://runner:8090', token: 'fixture' })
            await expect(client.startService(runtimeId, { ...request, startupMode: 'process' })).rejects.toMatchObject({
                status: 501
            })
            expect(fetch).toHaveBeenCalledTimes(1)
            expect(fetch).toHaveBeenCalledWith('http://runner:8090/health', expect.objectContaining({ method: 'GET' }))
        }
    )

    it('forwards process mode independently of private-file support and preserves the exit result', async () => {
        const fetch = jest
            .spyOn(global, 'fetch')
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ status: 'ok', capabilities: { processStartup: true } }))
            )
            .mockResolvedValueOnce(new Response(JSON.stringify(exited)))
        const client = new NsjailRunnerClient({ baseUrl: 'http://runner:8090', token: 'fixture' })
        await expect(client.startService(runtimeId, { ...request, startupMode: 'process' })).resolves.toMatchObject({
            exitCode: 7,
            status: 'failed'
        })
        expect(fetch).toHaveBeenLastCalledWith(
            `http://runner:8090/v1/runtimes/${runtimeId}/services`,
            expect.objectContaining({ method: 'POST', body: JSON.stringify({ ...request, startupMode: 'process' }) })
        )
    })

    it('keeps ordinary service startup compatible with older Runners', async () => {
        const fetch = jest
            .spyOn(global, 'fetch')
            .mockResolvedValue(new Response(JSON.stringify({ ...exited, status: 'running', exitCode: null })))
        const client = new NsjailRunnerClient({ baseUrl: 'http://runner:8090', token: 'fixture' })
        await client.startService(runtimeId, request)
        expect(fetch).toHaveBeenCalledTimes(1)
        expect(fetch).toHaveBeenCalledWith(
            `http://runner:8090/v1/runtimes/${runtimeId}/services`,
            expect.objectContaining({ method: 'POST' })
        )
    })

    it('forwards the selected mode and never recreates a lost process without attachments', async () => {
        const missing = new NsjailRunnerRequestError('Runtime not found', 404, 'NsJail runtime not found')
        const startService = jest.fn().mockResolvedValueOnce(exited).mockRejectedValueOnce(missing)
        const createRuntime = jest.fn()
        const sandbox = new NsjailSandbox({
            client: {
                startService,
                createRuntime,
                prepareProcess: jest.fn(async () => 'a'.repeat(32))
            } as unknown as NsjailRunnerClient,
            runtimeId,
            workspacePath: '/sandbox/fixture',
            workingDirectory: '/workspace'
        })
        const options = { ...request, startupMode: 'process' as const }
        await expect(sandbox.startService(options)).resolves.toMatchObject({ status: 'failed', exitCode: 7 })
        expect(startService).toHaveBeenCalledWith(runtimeId, expect.objectContaining({ startupMode: 'process' }))
        await expect(sandbox.startService(options)).rejects.toBe(missing)
        expect(startService).toHaveBeenCalledTimes(2)
        expect(createRuntime).not.toHaveBeenCalled()
    })
})

describe('definitive process rejection and sealed cancellation', () => {
    afterEach(() => jest.restoreAllMocks())
    it('keeps pre-transport rejection distinct from a network-unknown launch', async () => {
        const { NsjailProcessStartRejectedError } = await import('./nsjail-runner.client')
        const onStateChange = jest.fn()
        const startService = jest.fn()
        const prepareProcess = jest.fn().mockRejectedValue(new NsjailProcessStartRejectedError('unsupported', 501))
        const sandbox = new NsjailSandbox({
            client: { startService, prepareProcess } as unknown as NsjailRunnerClient,
            runtimeId,
            workspacePath: '/sandbox/fixture',
            workingDirectory: '/workspace'
        })
        await expect(
            sandbox.startService({ ...request, startupMode: 'process', onStateChange })
        ).resolves.toMatchObject({
            exitCode: null,
            processOutcome: { state: 'not_started', reason: 'startup_rejected' }
        })
        expect(startService).not.toHaveBeenCalled()
        prepareProcess.mockResolvedValue('a'.repeat(32))
        startService.mockRejectedValue(new TypeError('connection lost'))
        await expect(sandbox.startService({ ...request, startupMode: 'process', onStateChange })).rejects.toThrow(
            'connection lost'
        )
        expect(onStateChange).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'starting', exitCode: null }))
        expect(onStateChange.mock.calls.at(-1)[0].processOutcome).toBeUndefined()
    })
    it('uses the persisted generation for cancellation without looking up a replacement generation', async () => {
        const stopService = jest.fn().mockResolvedValue({
            ...exited,
            exitCode: null,
            status: 'stopped',
            generation: 'a'.repeat(32),
            processOutcome: { state: 'not_started', reason: 'cancelled' }
        })
        const prepareProcess = jest.fn()
        const sandbox = new NsjailSandbox({
            client: { stopService, prepareProcess } as unknown as NsjailRunnerClient,
            runtimeId,
            workspacePath: '/sandbox/fixture',
            workingDirectory: '/workspace'
        })
        const service = {
            id: 'process',
            conversationId: null,
            provider: 'nsjail',
            name: 'fixture',
            command: 'exit 0',
            workingDirectory: '/workspace',
            status: 'running' as const,
            runtimeRef: { runtimeId, serviceId: 'process', generation: 'a'.repeat(32) }
        }
        await expect(sandbox.stopService({ service, startupMode: 'process' })).resolves.toMatchObject({
            processOutcome: { state: 'not_started', reason: 'cancelled' }
        })
        expect(stopService).toHaveBeenCalledWith(runtimeId, 'process', 'a'.repeat(32))
        expect(prepareProcess).not.toHaveBeenCalled()
        await expect(
            sandbox.stopService({ service: { ...service, runtimeRef: null }, startupMode: 'process' })
        ).rejects.toThrow()
        expect(stopService).toHaveBeenCalledTimes(1)
    })
})

it('process observation rejects missing or replaced generations while ordinary services still inspect', async () => {
    const listServices = jest.fn(async () => [{ ...exited, generation: 'b'.repeat(32) }])
    const sandbox = new NsjailSandbox({
        client: { listServices } as unknown as NsjailRunnerClient,
        runtimeId,
        workspacePath: '/sandbox/fixture',
        workingDirectory: '/workspace'
    })
    const service = {
        id: 'process',
        conversationId: null,
        provider: 'nsjail',
        name: 'fixture',
        command: 'exit 0',
        workingDirectory: '/workspace',
        status: 'running' as const
    }
    for (const reference of [undefined, { generation: 'a'.repeat(32) }]) {
        const result = await sandbox.listServices({
            startupMode: 'process',
            services: [{ ...service, runtimeRef: reference }]
        })
        expect(result.services[0].status).toBe('lost')
    }
    expect((await sandbox.listServices({ services: [service] })).services[0].exitCode).toBe(7)
})
