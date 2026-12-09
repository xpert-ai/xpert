const commands = { execute: async () => null }
import { SandboxAcquireBackendHandler } from './acquire-backend.handler'
import { SandboxAcquireBackendCommand } from '../acquire-backend.command'
import type { SandboxProviderRegistry } from '@xpert-ai/plugin-sdk'
import { NsjailSandbox } from '../../nsjail/nsjail-sandbox'
import { NsjailRunnerClient } from '../../nsjail/nsjail-runner.client'
import { createRuntimeVolumeClient } from '../../../shared/volume/volume'

describe('SandboxAcquireBackendHandler', () => {
    let registry: {
        list: jest.Mock
    }
    let provider: {
        type: string
        capabilities?: { projectContentReadOnly: boolean }
        create: jest.Mock
        findExisting?: jest.Mock
        isAvailable?: jest.Mock
    }
    let handler: SandboxAcquireBackendHandler

    beforeEach(() => {
        provider = {
            type: 'local-shell-sandbox',
            capabilities: { projectContentReadOnly: true },
            create: jest.fn()
        }
        registry = {
            list: jest.fn(() => [provider])
        }
        handler = new SandboxAcquireBackendHandler(registry as unknown as SandboxProviderRegistry, commands as never)
    })

    afterEach(() => {
        jest.clearAllMocks()
    })

    it('preserves cache-only lookup for legacy providers without creating a runtime', async () => {
        const command = new SandboxAcquireBackendCommand({
            tenantId: 'tenant-1',
            provider: 'local-shell-sandbox',
            workingDirectory: '/workspace/a',
            workFor: { type: 'user', id: 'user-1' }
        })
        expect(await handler.find(command.params)).toBeNull()
        expect(provider.create).not.toHaveBeenCalled()
        provider.create.mockResolvedValue({ execute: jest.fn() })
        const created = await handler.execute(command)
        registry.list.mockClear()
        expect(await handler.find(command.params)).toBe(created)
        expect(registry.list).not.toHaveBeenCalled()
        expect(await handler.find({ ...command.params, workingDirectory: '/workspace/b' })).toBeNull()
        expect(provider.create).toHaveBeenCalledTimes(1)
    })

    it('binds the file coordinator only to the server-resolved Volume root', async () => {
        const volumeScope = { tenantId: 'tenant-1', catalog: 'projects' as const, projectId: 'project-1' }
        const root = createRuntimeVolumeClient().resolve(volumeScope).serverRoot
        const backend = new NsjailSandbox({
            client: new NsjailRunnerClient({ baseUrl: 'http://unused', token: 'unused' }),
            runtimeId: 'runtime',
            workspacePath: root,
            workingDirectory: '/workspace'
        })
        const bind = jest.spyOn(backend, 'bindWorkspaceFiles')
        provider.type = 'nsjail'
        provider.create.mockResolvedValue(backend)
        const params = {
            tenantId: 'tenant-1',
            provider: 'nsjail',
            workFor: { type: 'project' as const, id: 'project-1' },
            volumeScope,
            workspaceBinding: { volumeRoot: root, workspaceRoot: '/workspace', workspacePath: '/workspace' }
        }
        await handler.execute(new SandboxAcquireBackendCommand(params))
        expect(bind).toHaveBeenCalledTimes(1)
        await handler.execute(new SandboxAcquireBackendCommand(params))
        expect(bind).toHaveBeenCalledTimes(1)
        provider.create.mockResolvedValue(
            new NsjailSandbox({
                client: new NsjailRunnerClient({ baseUrl: 'http://unused', token: 'unused' }),
                runtimeId: 'foreign',
                workspacePath: root + '-foreign',
                workingDirectory: '/workspace'
            })
        )
        await expect(
            handler.execute(
                new SandboxAcquireBackendCommand({
                    ...params,
                    workspaceBinding: { ...params.workspaceBinding, volumeRoot: root + '-foreign' }
                })
            )
        ).rejects.toMatchObject({ status: 403 })
    })

    it('keeps conversation context in the application cache without exposing it to providers', async () => {
        provider.create.mockResolvedValue({ execute: jest.fn() })
        const params = {
            tenantId: 'tenant-1',
            provider: 'local-shell-sandbox',
            workFor: { type: 'user' as const, id: 'user-1' }
        }
        await handler.execute(new SandboxAcquireBackendCommand(params))
        const group = await handler.execute(
            new SandboxAcquireBackendCommand({ ...params, conversationId: 'group-runtime' })
        )
        expect(provider.create).toHaveBeenCalledTimes(2)
        expect(provider.create.mock.calls.every(([options]) => !('conversationId' in options))).toBe(true)
        expect(await handler.find({ ...params, conversationId: 'group-runtime' })).toBe(group)
        expect(await handler.find({ ...params, conversationId: 'other-runtime' })).toBeNull()
    })

    it('reconnects through an empty worker cache and retains tenant/environment identity', async () => {
        const backend = { id: 'existing', execute: jest.fn() }
        provider.findExisting = jest.fn().mockResolvedValue(backend)
        const params = {
            tenantId: 'tenant-1',
            environmentId: 'environment-1',
            provider: provider.type,
            workFor: { type: 'user' as const, id: 'user-1' },
            conversationId: 'conversation-1'
        }
        const connected = await handler.find(params)
        expect(connected?.backend).toBe(backend)
        expect(await handler.find(params)).toBe(connected)
        expect(provider.findExisting).toHaveBeenCalledTimes(1)
        expect(provider.findExisting.mock.calls[0][0]).not.toHaveProperty('conversationId')
        const replacement = new SandboxAcquireBackendHandler(
            registry as unknown as SandboxProviderRegistry,
            commands as never
        )
        expect((await replacement.find(params))?.backend).toBe(backend)
        await handler.find({ ...params, tenantId: 'tenant-2' })
        await handler.find({ ...params, environmentId: 'environment-2' })
        expect(provider.findExisting).toHaveBeenCalledTimes(4)
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('does not cache absence or replace failed passive lookups with creation', async () => {
        const params = {
            tenantId: 'tenant-1',
            provider: provider.type,
            workFor: { type: 'user' as const, id: 'user-1' }
        }
        provider.findExisting = jest.fn().mockResolvedValueOnce(null).mockRejectedValueOnce(new Error('offline'))
        expect(await handler.find(params)).toBeNull()
        await expect(handler.find(params)).rejects.toThrow('offline')
        provider.isAvailable = jest.fn().mockResolvedValue(false)
        await expect(handler.find(params)).rejects.toMatchObject({ response: { code: 'provider_unavailable' } })
        expect(provider.findExisting).toHaveBeenCalledTimes(2)
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('restores volume and storage-budget enforcement on a passively connected backend', async () => {
        const volumeScope = { tenantId: 'tenant-1', catalog: 'projects' as const, projectId: 'project-1' }
        const root = createRuntimeVolumeClient().resolve(volumeScope).serverRoot
        const backend = new NsjailSandbox({
            client: new NsjailRunnerClient({ baseUrl: 'http://unused', token: 'unused' }),
            runtimeId: 'runtime',
            workspacePath: root,
            workingDirectory: '/workspace'
        })
        const files = jest.spyOn(backend, 'bindWorkspaceFiles'),
            budget = jest.spyOn(backend, 'bindStorageBudget')
        provider.type = 'nsjail'
        provider.findExisting = jest.fn().mockResolvedValue(backend)
        await handler.find({
            tenantId: 'tenant-1',
            provider: provider.type,
            workFor: { type: 'project', id: 'project-1' },
            volumeScope,
            workspaceBinding: { volumeRoot: root, workspaceRoot: '/workspace', workspacePath: '/workspace' }
        })
        expect(files).toHaveBeenCalledTimes(1)
        expect(budget).toHaveBeenCalledTimes(1)
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('retains both conversation adapters when passive lookups finish concurrently', async () => {
        const backend = { execute: jest.fn() }
        const releases: Array<(value: typeof backend) => void> = []
        provider.findExisting = jest.fn(() => new Promise<typeof backend>((resolve) => releases.push(resolve)))
        const params = {
            tenantId: 'tenant-1',
            provider: provider.type,
            workFor: { type: 'user' as const, id: 'user-1' }
        }
        const first = handler.find({ ...params, conversationId: 'first' })
        const second = handler.find({ ...params, conversationId: 'second' })
        await new Promise<void>((resolve) => setImmediate(resolve))
        expect(releases).toHaveLength(2)
        releases[1](backend)
        const secondAdapter = await second
        releases[0](backend)
        const firstAdapter = await first
        expect(await handler.find({ ...params, conversationId: 'first' })).toBe(firstAdapter)
        expect(await handler.find({ ...params, conversationId: 'second' })).toBe(secondAdapter)
        expect(provider.findExisting).toHaveBeenCalledTimes(2)
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('enforces restored storage policy before a reconnected backend can launch a process', async () => {
        const startService = jest.fn()
        const backend = new NsjailSandbox({
            client: {
                startService,
                getHealth: jest.fn().mockResolvedValue({ capabilities: { storageBudget: true } })
            } as unknown as NsjailRunnerClient,
            runtimeId: 'runtime',
            workspacePath: '/sandbox/fixture',
            workingDirectory: '/workspace'
        })
        provider.type = 'nsjail'
        provider.findExisting = jest.fn().mockResolvedValue(backend)
        const quota = { execute: jest.fn(async () => ({ maxWorkspaceBytes: 100, maxTemporaryBytes: 100 })) }
        const recovered = new SandboxAcquireBackendHandler(
            registry as unknown as SandboxProviderRegistry,
            quota as never
        )
        await recovered.find({ tenantId: 'tenant-1', provider: provider.type, workFor: { type: 'user', id: 'user-1' } })
        await expect(
            backend.startService({ serviceId: 'process', command: 'work', cwd: '/workspace', startupMode: 'process' })
        ).rejects.toMatchObject({ status: 403 })
        expect(quota.execute).toHaveBeenCalledTimes(1)
        expect(startService).not.toHaveBeenCalled()
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('returns a non-retryable provider error when the configured provider is missing', async () => {
        registry.list.mockReturnValue([])
        await expect(
            handler.execute(
                new SandboxAcquireBackendCommand({
                    provider: 'missing',
                    workFor: { type: 'user', id: 'user-1' }
                })
            )
        ).rejects.toMatchObject({
            status: 400,
            response: { code: 'provider_unavailable' }
        })
        expect(provider.create).not.toHaveBeenCalled()
    })

    it('reuses the same backend when scope and working directory are unchanged', async () => {
        const backend = {
            id: 'sandbox-a',
            execute: jest.fn()
        }
        provider.create.mockResolvedValue(backend)

        const command = new SandboxAcquireBackendCommand({
            tenantId: 'tenant-1',
            provider: 'local-shell-sandbox',
            workingDirectory: '/workspace/a',
            workFor: {
                type: 'user',
                id: 'user-1'
            }
        })

        const first = await handler.execute(command)
        const second = await handler.execute(command)

        expect(registry.list).toHaveBeenCalledTimes(1)
        expect(provider.create).toHaveBeenCalledTimes(1)
        expect(first).toEqual(
            expect.objectContaining({
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace/a',
                backend
            })
        )
        expect(second).toBe(first)
    })

    it('creates distinct backends for different working directories in the same scope', async () => {
        const backendA = {
            id: 'sandbox-a',
            execute: jest.fn()
        }
        const backendB = {
            id: 'sandbox-b',
            execute: jest.fn()
        }
        provider.create.mockResolvedValueOnce(backendA).mockResolvedValueOnce(backendB)

        const first = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace/a',
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )
        const second = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace/b',
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )

        expect(provider.create).toHaveBeenCalledTimes(2)
        expect(first).toEqual(
            expect.objectContaining({
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace/a',
                backend: backendA
            })
        )
        expect(second).toEqual(
            expect.objectContaining({
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace/b',
                backend: backendB
            })
        )
    })

    it('creates distinct backends for different workspace bindings in the same scope and working directory', async () => {
        const backendA = {
            id: 'sandbox-a',
            execute: jest.fn()
        }
        const backendB = {
            id: 'sandbox-b',
            execute: jest.fn()
        }
        provider.create.mockResolvedValueOnce(backendA).mockResolvedValueOnce(backendB)

        const first = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace',
                workspaceBinding: {
                    volumeRoot: '/tmp/workspace-a',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace'
                },
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )
        const second = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace',
                workspaceBinding: {
                    volumeRoot: '/tmp/workspace-b',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace'
                },
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )

        expect(provider.create).toHaveBeenCalledTimes(2)
        expect(first.backend).toBe(backendA)
        expect(second.backend).toBe(backendB)
    })

    it('creates distinct backends when the same volume uses different workspace mounts', async () => {
        const backendA = {
            id: 'sandbox-a',
            execute: jest.fn()
        }
        const backendB = {
            id: 'sandbox-b',
            execute: jest.fn()
        }
        provider.create.mockResolvedValueOnce(backendA).mockResolvedValueOnce(backendB)

        const first = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace',
                workspaceBinding: {
                    volumeRoot: '/tmp/workspace',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace'
                },
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )
        const second = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/workspace',
                workspaceBinding: {
                    volumeRoot: '/tmp/workspace',
                    workspaceRoot: '/workspace-alt',
                    workspacePath: '/workspace-alt',
                    containerMountPath: '/workspace-alt'
                },
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )

        expect(provider.create).toHaveBeenCalledTimes(2)
        expect(first.backend).toBe(backendA)
        expect(second.backend).toBe(backendB)
    })

    it('returns workspace binding with the sandbox context', async () => {
        const backend = {
            id: 'sandbox-a',
            execute: jest.fn()
        }
        const workspaceBinding = {
            volumeRoot: '/tmp/xpert-workspace',
            workspaceRoot: '/tmp/xpert-workspace',
            workspacePath: '/tmp/xpert-workspace'
        }
        provider.create.mockResolvedValue(backend)

        const result = await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'local-shell-sandbox',
                workingDirectory: '/tmp/xpert-workspace',
                workspaceBinding,
                workFor: {
                    type: 'user',
                    id: 'user-1'
                }
            })
        )

        expect(provider.create).toHaveBeenCalledWith(
            expect.objectContaining({
                workspaceBinding
            })
        )
        expect((result as { workspaceBinding?: unknown }).workspaceBinding).toBe(workspaceBinding)
    })

    it('derives Project Content protection from the typed Project volume scope', async () => {
        provider.type = 'nsjail'
        provider.create.mockResolvedValue({ id: 'sandbox-project', execute: jest.fn() })

        await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'nsjail',
                volumeScope: {
                    tenantId: 'tenant-1',
                    catalog: 'projects',
                    projectId: 'project-1'
                },
                workingDirectory: '/workspace/agents/xpert-1',
                workspaceBinding: {
                    volumeRoot: '/sandbox/tenant-1/project/project-1',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace/agents/xpert-1'
                },
                workFor: { type: 'environment', id: 'environment-1' }
            })
        )

        expect(provider.create).toHaveBeenCalledWith(
            expect.objectContaining({
                protectProjectContent: true,
                workFor: { type: 'environment', id: 'environment-1' }
            })
        )

        await handler.execute(
            new SandboxAcquireBackendCommand({
                tenantId: 'tenant-1',
                provider: 'nsjail',
                workingDirectory: '/workspace/agents/xpert-1',
                workspaceBinding: {
                    volumeRoot: '/sandbox/tenant-1/project/project-1',
                    workspaceRoot: '/workspace',
                    workspacePath: '/workspace/agents/xpert-1'
                },
                workFor: { type: 'environment', id: 'environment-1' }
            })
        )

        expect(provider.create).toHaveBeenCalledTimes(2)
        expect(provider.create.mock.calls[1]?.[0]).not.toHaveProperty('protectProjectContent')
    })

    it('throws when provider is omitted', async () => {
        await expect(
            handler.execute(
                new SandboxAcquireBackendCommand({
                    tenantId: 'tenant-1',
                    workingDirectory: '/workspace/default',
                    workFor: {
                        type: 'user',
                        id: 'user-1'
                    }
                })
            )
        ).rejects.toThrow('Sandbox provider is required')
        expect(registry.list).not.toHaveBeenCalled()
    })

    it('rejects an explicitly selected provider when it is unavailable', async () => {
        provider.isAvailable = jest.fn().mockResolvedValue(false)

        await expect(
            handler.execute(
                new SandboxAcquireBackendCommand({
                    tenantId: 'tenant-1',
                    provider: 'local-shell-sandbox',
                    workingDirectory: '/workspace/default',
                    workFor: {
                        type: 'user',
                        id: 'user-1'
                    }
                })
            )
        ).rejects.toThrow('Sandbox provider is unavailable: local-shell-sandbox')
        expect(provider.create).not.toHaveBeenCalled()
    })

    it.each([undefined, { projectContentReadOnly: false }])(
        'temporarily allows providers without Project Content protection support while forwarding the protection request',
        async (capabilities) => {
            provider.type = 'unsupported-sandbox'
            provider.capabilities = capabilities
            const backend = { id: 'sandbox-project', execute: jest.fn() }
            provider.create.mockResolvedValue(backend)

            await expect(
                handler.execute(
                    new SandboxAcquireBackendCommand({
                        tenantId: 'tenant-1',
                        provider: 'unsupported-sandbox',
                        volumeScope: {
                            tenantId: 'tenant-1',
                            catalog: 'projects',
                            projectId: 'project-1'
                        },
                        workspaceBinding: {
                            volumeRoot: '/sandbox/tenant-1/project/project-1',
                            workspaceRoot: '/workspace',
                            workspacePath: '/workspace/agents/xpert-1'
                        },
                        workFor: { type: 'environment', id: 'environment-1' }
                    })
                )
            ).resolves.toMatchObject({ provider: 'unsupported-sandbox', backend })
            expect(provider.create).toHaveBeenCalledWith(expect.objectContaining({ protectProjectContent: true }))
        }
    )
})
