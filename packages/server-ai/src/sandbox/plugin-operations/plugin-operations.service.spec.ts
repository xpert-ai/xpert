import i18next from 'i18next'
import { randomUUID } from 'node:crypto'
import { IUser } from '@xpert-ai/contracts'
import { createExecutionIdentity, ResolveExecutionIdentityCommand, LoadedPluginRecord } from '@xpert-ai/server-core'
import { PluginSandboxOperationScope } from '@xpert-ai/plugin-sdk'
import { PluginSandboxOperationsService } from './plugin-operations.service'
import { SandboxManagedServiceEntity } from '../sandbox-managed-service.entity'
import { SandboxAcquireBackendCommand } from '../commands/acquire-backend.command'
import { SandboxFindBackendCommand } from '../commands/find-backend.command'

beforeAll(async () => {
    await i18next.init({ lng: 'en', fallbackLng: 'en', resources: {} })
})

function fixture() {
    const owner: PluginSandboxOperationScope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        pluginName: '@fixture/plugin'
    }
    const rows = new Map<string, SandboxManagedServiceEntity>()
    const matches = (
        row: SandboxManagedServiceEntity,
        where: { id: string; tenantId: string; organizationId: string; createdById: string }
    ) =>
        row &&
        row.id === where.id &&
        row.tenantId === where.tenantId &&
        row.organizationId === where.organizationId &&
        row.createdById === where.createdById
    const processes = {
        manager: {
            createQueryBuilder: () => {
                let row: SandboxManagedServiceEntity, metadata: string
                const builder = {
                    insert: () => builder,
                    into: () => builder,
                    values: (value: SandboxManagedServiceEntity) => {
                        row = value
                        return builder
                    },
                    setParameter: (_key: string, value: string) => {
                        metadata = value
                        return builder
                    },
                    execute: () => processes.insert({ ...row, metadata: JSON.parse(metadata) })
                }
                return builder
            }
        },
        findOneBy: jest.fn(async (where) =>
            matches(rows.get(where.id), where) ? structuredClone(rows.get(where.id)) : null
        ),
        insert: jest.fn(async (row) => {
            if (rows.has(row.id)) throw new Error('duplicate')
            rows.set(row.id, structuredClone(row))
        }),
        update: jest.fn(async (where, update) => {
            const row = rows.get(where.id)
            if (!matches(row, where) || row.ownerExecutionId) return { affected: 0 }
            Object.assign(row, update)
            return { affected: 1 }
        }),
        save: jest.fn(async (row) => {
            rows.set(row.id, structuredClone(row))
            return row
        })
    }
    const plugin = {
        id: randomUUID(),
        packageName: owner.pluginName,
        level: 'system',
        scopeKey: 'system',
        configurationStatus: 'valid'
    }
    const loaded = [{ packageName: owner.pluginName, scopeKey: 'system' }] as LoadedPluginRecord[]
    const plugins = { find: jest.fn(async () => [plugin]) }
    let state = 'running',
        exitCode: number | null = null
    const backend = {
        id: 'fixture-environment',
        execute: jest.fn(),
        executionEnvironment: { capabilities: ['managed-process-tree-termination'] },
        privateFiles: {
            preparePrivateFiles: jest.fn(async (processId) => ({
                version: 1,
                processId,
                environmentId: 'fixture-environment',
                generation: 'original',
                attachmentId: 'private',
                directory: '/private'
            })),
            readPrivateFile: jest.fn(),
            writePrivateFile: jest.fn(),
            releasePrivateFiles: jest.fn()
        },
        startService: jest.fn(async () => ({ status: 'running' })),
        listServices: jest.fn(async ({ services }) => ({
            services: services.map((service) => ({ ...service, status: state, exitCode }))
        })),
        stopService: jest.fn(async () => {
            state = 'stopped'
            exitCode = 143
            return { status: 'stopped', exitCode }
        }),
        restartService: jest.fn(),
        getServiceLogs: jest.fn(async () => ({ stdout: '', stderr: '' }))
    }
    const acquire = jest.fn(async () => ({ backend })),
        find = jest.fn(async () => ({ backend }))
    const commands = {
        execute: jest.fn(async (command) => {
            if (command instanceof ResolveExecutionIdentityCommand)
                return createExecutionIdentity(
                    { id: command.actor.userId, tenantId: command.actor.tenantId, isActive: true } as IUser,
                    command.actor
                )
            if (command instanceof SandboxAcquireBackendCommand) return acquire()
            if (command instanceof SandboxFindBackendCommand) return find()
            throw new Error('Unexpected command')
        })
    }
    const volume = { ensureRoot: jest.fn(async () => undefined), serverRoot: '/isolated', hostRoot: '/isolated' }
    const volumes = { resolve: jest.fn(() => volume) }
    const mapper = {
        mapVolumeToWorkspace: jest.fn(() => ({
            volumeRoot: '/isolated',
            workspaceRoot: '/workspace',
            workspacePath: '/workspace'
        }))
    }
    const service = () =>
        new PluginSandboxOperationsService(
            processes as never,
            plugins as never,
            commands as never,
            volumes as never,
            mapper as never,
            loaded
        )
    return {
        owner,
        rows,
        processes,
        plugins,
        plugin,
        loaded,
        backend,
        acquire,
        find,
        volume,
        volumes,
        service,
        api: service().createScopedApi(owner),
        lost: () => {
            state = 'lost'
        }
    }
}
const options = { command: '/bin/echo', args: ['hello'], timeoutMs: 10000 }

it('runs ordinary operations when the provider has no optional private-file channel', async () => {
    const f = fixture()
    Reflect.deleteProperty(f.backend, 'privateFiles')
    const receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    expect(await f.api.start(receipt, options, async () => undefined)).toEqual({ state: 'running' })
    expect(await f.api.inspect(receipt)).toEqual({ state: 'running' })
    await expect(f.api.preparePrivateFiles(receipt)).rejects.toThrow('Private files unavailable')
    expect(await f.api.stop(receipt)).toEqual({ state: 'exited', exitCode: 143 })
    expect(f.acquire).toHaveBeenCalledTimes(1)
})

it('claims one launch under concurrent callers and validates command size before claiming', async () => {
    const f = fixture(),
        receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    const checkpoint = jest.fn(async () => undefined)
    await expect(f.api.start(receipt, { ...options, args: ['界'.repeat(90000)] }, checkpoint)).rejects.toThrow('limit')
    expect(f.processes.update).not.toHaveBeenCalled()
    await Promise.all([f.api.start(receipt, options, checkpoint), f.api.start(receipt, options, checkpoint)])
    expect(f.backend.startService).toHaveBeenCalledTimes(1)
    expect(checkpoint).toHaveBeenCalledTimes(1)
})

it('revalidates the installation before cleanup and only suppresses confirmed original-environment absence', async () => {
    const f = fixture(),
        receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    const handle = await f.api.preparePrivateFiles(receipt)
    f.find.mockResolvedValueOnce(null)
    await expect(f.api.releasePrivateFiles(handle)).resolves.toBeUndefined()
    f.find.mockRejectedValueOnce(new Error('Runner unavailable'))
    await expect(f.api.releasePrivateFiles(handle)).rejects.toThrow('Runner unavailable')
    f.plugin.id = randomUUID()
    await expect(f.api.releasePrivateFiles(handle)).rejects.toThrow('ownership')
    expect(f.backend.privateFiles.releasePrivateFiles).not.toHaveBeenCalled()
    expect(f.acquire).toHaveBeenCalledTimes(1)
})

it('reserves once, checkpoints before launch, and reconnects after host replacement without acquiring', async () => {
    const f = fixture(),
        operationId = randomUUID()
    const receipt = await f.api.prepare({ operationId, provider: 'fixture' })
    expect(f.volumes.resolve).toHaveBeenCalledWith(
        expect.objectContaining({
            catalog: 'plugin-operations',
            userId: f.owner.userId,
            operationId: receipt.processId
        })
    )
    const checkpoint = jest.fn(async () => {
        expect(f.rows.get(receipt.processId).ownerExecutionId).toBe(receipt.processId)
        expect(f.backend.startService).not.toHaveBeenCalled()
    })
    await f.api.start(receipt, options, checkpoint)
    const recovered = f.service().createScopedApi(f.owner)
    expect(await recovered.prepare({ operationId, provider: 'fixture' })).toEqual(receipt)
    expect(await recovered.start(receipt, options, checkpoint)).toEqual({ state: 'running' })
    expect(await recovered.stop(receipt)).toEqual({ state: 'exited', exitCode: 143 })
    expect(f.backend.startService).toHaveBeenCalledTimes(1)
    expect(f.backend.startService).toHaveBeenCalledWith(expect.objectContaining({ startupMode: 'process' }))
    expect(f.acquire).toHaveBeenCalledTimes(1)
    expect(checkpoint).toHaveBeenCalledTimes(1)
})

it('rejects cross-user, tenant, organization and plugin references including private files', async () => {
    const f = fixture(),
        receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    const handle = await f.api.preparePrivateFiles(receipt)
    for (const key of ['userId', 'tenantId', 'organizationId', 'pluginName']) {
        const api = f
            .service()
            .createScopedApi({ ...f.owner, [key]: key === 'pluginName' ? '@fixture/other' : randomUUID() })
        await expect(api.inspect(receipt)).rejects.toThrow()
        await expect(api.readPrivateFile(handle, 'auth', 10)).rejects.toThrow()
    }
    await expect(
        f.api.writePrivateFile({ ...handle, environmentId: 'other' }, 'auth', new Uint8Array(), null)
    ).rejects.toThrow()
    expect(f.backend.privateFiles.readPrivateFile).not.toHaveBeenCalled()
    expect(f.backend.startService).not.toHaveBeenCalled()
})

it('never replays an ambiguous launch or recreates a lost environment', async () => {
    const f = fixture(),
        receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    const handle = await f.api.preparePrivateFiles(receipt)
    f.backend.startService.mockRejectedValueOnce(new Error('uncertain transport'))
    expect(await f.api.start(receipt, { ...options, privateFiles: handle }, async () => undefined)).toEqual({
        state: 'unknown'
    })
    f.lost()
    expect(await f.api.start(receipt, options, async () => undefined)).toEqual({ state: 'unknown' })
    f.backend.stopService.mockRejectedValueOnce(new Error('Original generation unavailable'))
    expect(await f.api.stop(receipt)).toEqual({ state: 'unknown' })
    f.find.mockResolvedValueOnce(null)
    await expect(f.api.readPrivateFile(handle, 'auth', 10)).rejects.toThrow('unavailable')
    expect(f.backend.startService).toHaveBeenCalledTimes(1)
    expect(f.backend.stopService).toHaveBeenCalledWith(expect.objectContaining({ startupMode: 'process' }))
    expect(f.acquire).toHaveBeenCalledTimes(1)
})

it('validates installed and loaded ownership on every operation and persists no environment secrets', async () => {
    const f = fixture(),
        receipt = await f.api.prepare({ operationId: randomUUID(), provider: 'fixture' })
    await f.api.start(receipt, { ...options, environment: { VALUE: 'transient-value' } }, async () => undefined)
    expect(JSON.stringify([...f.rows.values()])).not.toContain('transient-value')
    f.loaded.splice(0)
    await expect(f.api.inspect(receipt)).rejects.toThrow('owner unavailable')
    expect(f.acquire).toHaveBeenCalledTimes(1)
})

it('keeps a failed checkpoint reserved and cannot substitute a provider or forged receipt', async () => {
    const f = fixture(),
        operationId = randomUUID(),
        receipt = await f.api.prepare({ operationId, provider: 'fixture' })
    await expect(
        f.api.start(receipt, options, async () => {
            throw new Error('checkpoint failed')
        })
    ).rejects.toThrow('checkpoint failed')
    await f.api.start(receipt, options, async () => undefined)
    expect(f.backend.startService).not.toHaveBeenCalled()
    await expect(f.api.prepare({ operationId, provider: 'other' })).rejects.toThrow('conflict')
    await expect(f.api.inspect({ ...receipt, workspacePath: '/another' })).rejects.toThrow('ownership')
})
