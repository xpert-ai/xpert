import { NsjailSandboxProvider, NsjailWorkspacePathMapper } from './nsjail-sandbox.provider'

const protectedRunnerHealth = {
    capabilities: { projectContentReadOnly: true, appDataProtection: true },
    protocolVersion: 3,
    status: 'ok'
}

describe('NsjailSandboxProvider', () => {
    const fetchSpy = jest.spyOn(global, 'fetch')
    const originalUrl = process.env.NSJAIL_RUNNER_URL
    const originalToken = process.env.NSJAIL_RUNNER_TOKEN

    beforeEach(() => {
        fetchSpy.mockReset()
        delete process.env.NSJAIL_RUNNER_URL
        delete process.env.NSJAIL_RUNNER_TOKEN
    })

    afterAll(() => {
        fetchSpy.mockRestore()
        if (originalUrl === undefined) {
            delete process.env.NSJAIL_RUNNER_URL
        } else {
            process.env.NSJAIL_RUNNER_URL = originalUrl
        }
        if (originalToken === undefined) {
            delete process.env.NSJAIL_RUNNER_TOKEN
        } else {
            process.env.NSJAIL_RUNNER_TOKEN = originalToken
        }
    })

    it('uses deployment configuration for provider discovery without probing transient Runner health', async () => {
        const provider = new NsjailSandboxProvider()
        expect(provider.capabilities.projectContentReadOnly).toBe(true)
        await expect(provider.isAvailable()).resolves.toBe(false)

        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy.mockRejectedValue(new Error('Runner is restarting'))

        await expect(provider.isAvailable()).resolves.toBe(true)
        await expect(provider.isAvailable()).resolves.toBe(true)
        expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('keeps a configured provider discoverable when the Runner rejects the token', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'invalid'
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ error: 'Unauthorized' }), {
                headers: { 'content-type': 'application/json' },
                status: 401
            })
        )

        await expect(new NsjailSandboxProvider().isAvailable()).resolves.toBe(true)
        expect(fetchSpy).not.toHaveBeenCalled()
    })

    it('creates a stable Runner runtime from the existing workspace binding', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy
            .mockResolvedValueOnce(
                new Response(JSON.stringify(protectedRunnerHealth), {
                    headers: { 'content-type': 'application/json' },
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ runtimeId: 'runtime' }), {
                    headers: { 'content-type': 'application/json' },
                    status: 201
                })
            )

        const sandbox = await new NsjailSandboxProvider().create({
            environmentId: 'environment-1',
            tenantId: 'tenant-1',
            workFor: { id: 'project-1', type: 'project' },
            workingDirectory: '/workspace/session',
            workspaceBinding: {
                bindSource: '/host/sandbox/project-1',
                containerMountPath: '/workspace',
                volumeRoot: '/sandbox/tenant-1/project/project-1',
                workspacePath: '/workspace/session',
                workspaceRoot: '/workspace'
            }
        })

        expect(sandbox.id).toMatch(/^nsjail-[a-f0-9]{32}$/)
        expect(sandbox.environmentId).toBe('environment-1')
        expect(sandbox.workingDirectory).toBe('/workspace/session')
        expect(fetchSpy).toHaveBeenLastCalledWith(
            'http://runner:8090/v1/runtimes',
            expect.objectContaining({
                body: expect.stringContaining('"protectProjectContent":true'),
                method: 'POST'
            })
        )
        expect(fetchSpy.mock.calls.at(-1)?.[1]?.body).toEqual(
            expect.stringContaining('"workspacePath":"/sandbox/tenant-1/project/project-1"')
        )
    })

    it('does not request Project Content protection for non-Project runtimes', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy
            .mockResolvedValueOnce(
                new Response(JSON.stringify(protectedRunnerHealth), {
                    headers: { 'content-type': 'application/json' },
                    status: 200
                })
            )
            .mockResolvedValueOnce(
                new Response(JSON.stringify({ runtimeId: 'runtime' }), {
                    headers: { 'content-type': 'application/json' },
                    status: 201
                })
            )

        await new NsjailSandboxProvider().create({
            tenantId: 'tenant-1',
            workFor: { id: 'user-1', type: 'user' },
            workspaceBinding: {
                volumeRoot: '/sandbox/tenant-1/user/user-1',
                workspacePath: '/workspace',
                workspaceRoot: '/workspace'
            }
        })

        expect(fetchSpy.mock.calls.at(-1)?.[1]?.body).not.toEqual(expect.stringContaining('protectProjectContent'))
    })

    it.each([
        { protocolVersion: 2, capabilities: { appDataProtection: true } },
        { protocolVersion: 3, capabilities: { appDataProtection: false } }
    ])('fails closed for an unprotected non-Project Runner: %j', async (health) => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy.mockResolvedValue(new Response(JSON.stringify({ status: 'ok', ...health })))
        await expect(
            new NsjailSandboxProvider().create({
                tenantId: 'tenant-1',
                workFor: { type: 'user', id: 'user-1' },
                workspaceBinding: {
                    volumeRoot: '/sandbox/tenant-1/user/user-1',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace'
                }
            })
        ).rejects.toThrow('protocol 3')
        expect(fetchSpy).toHaveBeenCalledTimes(1)
    })

    it('fails closed when a legacy Runner cannot declare Project Content protection', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ status: 'ok' }), {
                headers: { 'content-type': 'application/json' },
                status: 200
            })
        )

        await expect(
            new NsjailSandboxProvider().create({
                workFor: { id: 'project-1', type: 'project' },
                workspaceBinding: {
                    volumeRoot: '/sandbox/tenant-1/project/project-1',
                    workspacePath: '/workspace',
                    workspaceRoot: '/workspace'
                }
            })
        ).rejects.toThrow('does not declare support for read-only Project Content')
        expect(fetchSpy).toHaveBeenCalledTimes(1)
        expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://runner:8090/health')
    })

    it('rejects creation when the configured Runner is unhealthy', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'invalid'
        fetchSpy.mockResolvedValue(
            new Response(JSON.stringify({ error: 'Unauthorized' }), {
                headers: { 'content-type': 'application/json' },
                status: 401
            })
        )

        await expect(
            new NsjailSandboxProvider().create({
                workFor: { id: 'project-1', type: 'project' },
                workspaceBinding: {
                    volumeRoot: '/sandbox/tenant-1/project/project-1',
                    workspacePath: '/workspace',
                    workspaceRoot: '/workspace'
                }
            })
        ).rejects.toThrow('not healthy or rejected')
        expect(fetchSpy).toHaveBeenCalledTimes(1)
        expect(fetchSpy.mock.calls[0]?.[0]).toBe('http://runner:8090/health')
    })

    it('uses distinct runtime ids for different normalized working directories', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy
            .mockResolvedValueOnce(
                new Response(JSON.stringify(protectedRunnerHealth), {
                    headers: { 'content-type': 'application/json' },
                    status: 200
                })
            )
            .mockImplementation(() =>
                Promise.resolve(
                    new Response(JSON.stringify({ runtimeId: 'runtime' }), {
                        headers: { 'content-type': 'application/json' },
                        status: 201
                    })
                )
            )

        const provider = new NsjailSandboxProvider()
        const createOptions = {
            tenantId: 'tenant-1',
            workFor: { id: 'project-1', type: 'project' as const },
            workspaceBinding: {
                volumeRoot: '/sandbox/tenant-1/project/project-1',
                workspacePath: '/workspace',
                workspaceRoot: '/workspace'
            }
        }

        const first = await provider.create({ ...createOptions, workingDirectory: '/workspace/a/' })
        const second = await provider.create({ ...createOptions, workingDirectory: '/workspace/b' })

        expect(first.id).not.toBe(second.id)
        expect(first.workingDirectory).toBe('/workspace/a')
    })

    it('includes Project Content protection in the runtime identity', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy
            .mockResolvedValueOnce(
                new Response(JSON.stringify(protectedRunnerHealth), {
                    headers: { 'content-type': 'application/json' },
                    status: 200
                })
            )
            .mockImplementation(() =>
                Promise.resolve(
                    new Response(JSON.stringify({ runtimeId: 'runtime' }), {
                        headers: { 'content-type': 'application/json' },
                        status: 201
                    })
                )
            )

        const provider = new NsjailSandboxProvider()
        const createOptions = {
            tenantId: 'tenant-1',
            workFor: { id: 'environment-1', type: 'environment' as const },
            workspaceBinding: {
                volumeRoot: '/sandbox/tenant-1/project/project-1',
                workspacePath: '/workspace',
                workspaceRoot: '/workspace'
            }
        }

        const unprotected = await provider.create(createOptions)
        const protectedRuntime = await provider.create({ ...createOptions, protectProjectContent: true })

        expect(unprotected.id).not.toBe(protectedRuntime.id)
        const runtimeBodies = fetchSpy.mock.calls
            .filter(([url]) => url === 'http://runner:8090/v1/runtimes')
            .map(([, init]) => init?.body)
        expect(runtimeBodies[0]).not.toEqual(expect.stringContaining('protectProjectContent'))
        expect(runtimeBodies[1]).toEqual(expect.stringContaining('"protectProjectContent":true'))
    })

    it('does not fall back to a host directory when the workspace binding is missing', async () => {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'

        await expect(
            new NsjailSandboxProvider().create({ workFor: { id: 'project-1', type: 'project' } })
        ).rejects.toThrow('explicit workspace binding')
        expect(fetchSpy).not.toHaveBeenCalled()
    })

    const reconnectOptions = {
        tenantId: 'tenant-1',
        environmentId: 'environment-1',
        workFor: { id: 'project-1', type: 'project' as const },
        workingDirectory: '/workspace/session/',
        workspaceBinding: {
            volumeRoot: '/sandbox/tenant-1/project/project-1',
            workspaceRoot: '/workspace',
            workspacePath: '/workspace/session'
        }
    }
    const jsonResponse = (body: unknown, status = 200) =>
        new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' }
        })
    function reconnectResponses(response: () => Promise<Response>) {
        process.env.NSJAIL_RUNNER_URL = 'http://runner:8090'
        process.env.NSJAIL_RUNNER_TOKEN = 'secret'
        fetchSpy.mockImplementation((url) =>
            String(url).endsWith('/health') ? Promise.resolve(jsonResponse(protectedRunnerHealth)) : response()
        )
    }

    it('connects the exact creation identity after worker loss using only GET requests', async () => {
        reconnectResponses(async () => jsonResponse({ runtimeId: 'runtime' }, 201))
        const original = await new NsjailSandboxProvider().create(reconnectOptions)
        const createBody = JSON.parse(String(fetchSpy.mock.calls.at(-1)?.[1]?.body))
        fetchSpy.mockClear()
        reconnectResponses(async () => jsonResponse([]))
        const connected = await new NsjailSandboxProvider().findExisting(reconnectOptions)
        expect(connected?.id).toBe(original.id)
        expect(connected?.environmentId).toBe(original.environmentId)
        expect(connected?.workingDirectory).toBe('/workspace/session')
        expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
            'http://runner:8090/health',
            `http://runner:8090/v1/runtimes/${createBody.runtimeId}/services`
        ])
        expect(fetchSpy.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
    })

    it('returns null only when the Runner confirms that the original runtime is absent', async () => {
        reconnectResponses(async () => jsonResponse({ error: 'NsJail runtime not found' }, 404))
        expect(await new NsjailSandboxProvider().findExisting(reconnectOptions)).toBeNull()
        expect(fetchSpy.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
    })

    it.each([403, 500, 404])('preserves Runner failure %s without creating or claiming absence', async (status) => {
        reconnectResponses(async () => jsonResponse({ error: 'different failure' }, status))
        await expect(new NsjailSandboxProvider().findExisting(reconnectOptions)).rejects.toMatchObject({ status })
        expect(fetchSpy.mock.calls.every(([, init]) => init?.method === 'GET')).toBe(true)
    })

    it('preserves network failure and checks protection capabilities during passive connection', async () => {
        const error = new TypeError('connection interrupted')
        reconnectResponses(async () => {
            throw error
        })
        await expect(new NsjailSandboxProvider().findExisting(reconnectOptions)).rejects.toBe(error)
        fetchSpy.mockClear()
        fetchSpy.mockResolvedValue(jsonResponse({ status: 'ok' }))
        await expect(new NsjailSandboxProvider().findExisting(reconnectOptions)).rejects.toThrow(
            'read-only Project Content'
        )
        expect(fetchSpy).toHaveBeenCalledTimes(1)
    })
})

describe('NsjailWorkspacePathMapper', () => {
    const mapper = new NsjailWorkspacePathMapper()

    it('maps a host volume into the NsJail workspace contract', () => {
        const binding = mapper.mapVolumeToWorkspace(
            {
                hostRoot: '/mnt/sandbox/tenant-1/project/project-1',
                serverRoot: '/sandbox/tenant-1/project/project-1'
            },
            { serverPath: '/sandbox/tenant-1/project/project-1/sessions/conversation-1' }
        )

        expect(binding).toEqual({
            bindSource: '/mnt/sandbox/tenant-1/project/project-1',
            containerMountPath: '/workspace',
            volumeRoot: '/sandbox/tenant-1/project/project-1',
            workspacePath: '/workspace/sessions/conversation-1',
            workspaceRoot: '/workspace'
        })
        expect(mapper.mapWorkspaceToVolume(binding, '/workspace/sessions/conversation-1')).toBe(
            '/sandbox/tenant-1/project/project-1/sessions/conversation-1'
        )
    })

    it('rejects paths outside the mapped workspace', () => {
        expect(() =>
            mapper.mapVolumeToWorkspace(
                {
                    hostRoot: '/mnt/sandbox/tenant-1/project/project-1',
                    serverRoot: '/sandbox/tenant-1/project/project-1'
                },
                { serverPath: '/sandbox/tenant-1/project/project-2' }
            )
        ).toThrow('outside of the mapped volume root')
    })
})
