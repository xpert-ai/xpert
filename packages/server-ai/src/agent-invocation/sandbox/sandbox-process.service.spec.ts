import { randomUUID } from 'node:crypto'
import { AgentInvocationScope, AgentSandboxReceipt } from '@xpert-ai/plugin-sdk'
import { AgentSandboxProcessService } from './sandbox-process.service'
import { createExecutionIdentity } from '@xpert-ai/server-core'
import { IUser } from '@xpert-ai/contracts'
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { VolumeHandle } from '../../shared/volume/volume'

function fixture(volumePath = '/unused') {
    const id = randomUUID(),
        conversationId = randomUUID(),
        projectId = randomUUID()
    const scope: AgentInvocationScope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        userId: randomUUID(),
        callerXpertId: randomUUID(),
        workspaceId: randomUUID(),
        callerAgentKey: 'worker',
        parentExecutionId: randomUUID(),
        conversationId,
        projectId
    }
    const target = {
        bindingId: randomUUID(),
        provider: 'fixture',
        revision: '1',
        reference: 'sandbox',
        configuration: {}
    }
    const identity = createExecutionIdentity({ id: scope.userId, tenantId: scope.tenantId, isActive: true } as IUser, {
        tenantId: scope.tenantId,
        organizationId: scope.organizationId,
        userId: scope.userId,
        kind: 'user'
    })
    const invocations = { findOneBy: jest.fn(async () => ({ invocation: { scope, request: { target } } })) }
    const bindings = { findOneBy: jest.fn(async () => ({ enabled: true, target, workspaceIds: [scope.workspaceId] })) }
    let process
    const processes = {
        findOneBy: jest.fn(async () => process),
        insert: jest.fn(async (value) => {
            if (process) throw new Error('duplicate')
            process = { ...value }
        }),
        save: jest.fn(async (value) => {
            process = value
            return value
        })
    }
    let state = 'running',
        exitCode: number | null = null
    const adapter = {
        id: 'isolated-runtime',
        executionEnvironment: { capabilities: ['managed-process-tree-termination'] },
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
        getServiceLogs: jest.fn(async () => ({ stdout: '123456789', stderr: '' }))
    }
    const sandbox = {
        backend: adapter,
        provider: 'fixture',
        volumePath,
        workspaceBinding: { workspaceRoot: '/workspace' }
    }
    const sandboxes = {
        authorizeConversation: jest.fn(async () => sandbox),
        resolveConversationSandbox: jest.fn(async () => sandbox),
        findExistingSandbox: jest.fn(async () => sandbox)
    }
    const managed = {
        assertEnabled: jest.fn(async () => undefined),
        deployment: jest.fn(async () => ({
            type: 'sandbox',
            command: '/bin/echo',
            args: [],
            environment: { TOKEN: 'transient-secret' },
            timeoutMs: 5000
        }))
    }
    const files = { write: jest.fn(async () => ({ sha256: 'a'.repeat(64) })) }
    const commands = { execute: jest.fn(async () => identity) }
    const service = new AgentSandboxProcessService(
        invocations as never,
        bindings as never,
        processes as never,
        commands as never,
        managed as never,
        sandboxes as never,
        files as never
    )
    const receipt: AgentSandboxReceipt = {
        version: 1,
        invocationId: id,
        processId: id,
        environmentId: adapter.id,
        workspacePath: '/workspace',
        executionDirectory: `/workspace/.agent-invocations/${id}`
    }
    return {
        service,
        scope,
        target,
        receipt,
        api: service.forScope(scope),
        processes,
        invocations,
        bindings,
        adapter,
        managed,
        sandboxes,
        files,
        commands,
        lost: () => {
            state = 'lost'
        },
        terminal: () => {
            state = 'stopped'
            exitCode = 0
        }
    }
}

it('never recreates a missing environment during start replay or file writes', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => undefined)
    await f.api.start(f.receipt, [], checkpoint)
    f.sandboxes.resolveConversationSandbox.mockClear()
    f.sandboxes.findExistingSandbox.mockResolvedValue(null)
    await expect(f.api.start(f.receipt, [], checkpoint)).rejects.toMatchObject({ code: 'ProviderUnavailable' })
    await expect(f.api.writeFile(f.receipt, 'task.txt', Buffer.from('task'), null)).rejects.toMatchObject({
        code: 'ProviderUnavailable'
    })
    expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    expect(checkpoint).toHaveBeenCalledTimes(1)
    expect(f.files.write).not.toHaveBeenCalled()
})

it('prepares the invocation directory explicitly, but refuses a non-sandbox deployment before allocation', async () => {
    const root = await mkdtemp(join(tmpdir(), 'invocation-prepare-'))
    const f = fixture(root)
    try {
        expect(await f.api.prepare(f.receipt.invocationId)).toEqual(f.receipt)
        expect(f.sandboxes.resolveConversationSandbox).toHaveBeenCalledTimes(1)
        f.managed.deployment.mockResolvedValueOnce({
            type: 'host',
            command: 'echo',
            args: [],
            environment: { TOKEN: 'transient-secret' },
            timeoutMs: 5000
        })
        await expect(f.api.prepare(f.receipt.invocationId)).rejects.toMatchObject({ code: 'Unsupported' })
        expect(f.sandboxes.resolveConversationSandbox).toHaveBeenCalledTimes(1)
    } finally {
        await rm(root, { recursive: true, force: true })
    }
})

it('allows only one concurrent launch for the same invocation reservation', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => undefined)
    await Promise.all([f.api.start(f.receipt, [], checkpoint), f.api.start(f.receipt, [], checkpoint)])
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    expect(checkpoint).toHaveBeenCalledTimes(1)
})

it('binds optional private attachments to the original process and environment', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => undefined)
    const handle = {
        version: 1 as const,
        processId: f.receipt.processId,
        environmentId: f.receipt.environmentId,
        directory: '/private',
        generation: 'generation',
        attachmentId: randomUUID()
    }
    await expect(
        f.api.start(f.receipt, [], checkpoint, { privateFiles: { ...handle, processId: randomUUID() } })
    ).rejects.toMatchObject({ code: 'InvalidScope' })
    await expect(
        f.api.start(f.receipt, [], checkpoint, { privateFiles: { ...handle, environmentId: 'other' } })
    ).rejects.toMatchObject({ code: 'InvalidScope' })
    expect(f.processes.insert).not.toHaveBeenCalled()
    await f.api.start(f.receipt, [], checkpoint, { privateFiles: handle })
    expect(f.adapter.startService).toHaveBeenCalledWith(
        expect.objectContaining({ privateFiles: handle, startupMode: 'process' })
    )
    expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
})

it('treats private cleanup as idempotent only after ownership and project access succeed', async () => {
    const f = fixture()
    const handle = {
        version: 1 as const,
        processId: f.receipt.processId,
        environmentId: f.receipt.environmentId,
        directory: '/private',
        generation: 'generation',
        attachmentId: randomUUID()
    }
    f.sandboxes.findExistingSandbox.mockResolvedValue(null)
    await expect(f.api.privateFiles.releasePrivateFiles(handle)).resolves.toBeUndefined()
    f.sandboxes.authorizeConversation.mockRejectedValueOnce(new Error('project access revoked'))
    await expect(f.api.privateFiles.releasePrivateFiles(handle)).rejects.toThrow('project access revoked')
    expect(f.commands.execute).toHaveBeenCalledTimes(2)
    expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
})

it('observes and cancels the original process after the launch deployment changes', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => undefined)
    await f.api.start(f.receipt, [], checkpoint)
    f.managed.deployment.mockReset().mockRejectedValue(new Error('deployment revision changed'))
    expect(await f.api.start(f.receipt, [], checkpoint)).toEqual({ state: 'running' })
    expect(await f.api.inspect(f.receipt)).toEqual({ state: 'running' })
    expect(await f.api.logs(f.receipt, 4)).toMatchObject({ stdout: '6789' })
    await f.api.writeFile(f.receipt, 'evidence.txt', Buffer.from('proof'), 'b'.repeat(64))
    expect(await f.api.stop(f.receipt)).toEqual({ state: 'exited', exitCode: 143 })
    expect(f.managed.deployment).not.toHaveBeenCalled()
    expect(f.managed.assertEnabled).toHaveBeenLastCalledWith(
        f.scope,
        expect.objectContaining({ enabled: true }),
        'inspect'
    )
    expect(checkpoint).toHaveBeenCalledTimes(1)
    expect(f.files.write).toHaveBeenCalledWith(
        expect.objectContaining({
            path: `.agent-invocations/${f.receipt.invocationId}/evidence.txt`,
            expectedHash: 'b'.repeat(64)
        })
    )
})

it('rejects an outdated first launch and an oversized command before reserving or checkpointing', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => undefined)
    f.managed.deployment.mockRejectedValueOnce(new Error('deployment revision changed'))
    await expect(f.api.start(f.receipt, [], checkpoint)).rejects.toThrow('deployment revision changed')
    await expect(f.api.start(f.receipt, ['界'.repeat(90000)], checkpoint)).rejects.toMatchObject({
        code: 'InvalidRequest'
    })
    expect(f.processes.insert).not.toHaveBeenCalled()
    expect(checkpoint).not.toHaveBeenCalled()
    expect(f.adapter.startService).not.toHaveBeenCalled()
})

it('rechecks binding workspace access, runtime admission and project access on passive operations', async () => {
    const f = fixture()
    await f.api.start(f.receipt, [], async () => undefined)
    f.bindings.findOneBy.mockResolvedValueOnce({ enabled: true, target: f.target, workspaceIds: [] })
    await expect(f.api.inspect(f.receipt)).rejects.toMatchObject({ code: 'InvalidScope' })
    f.managed.assertEnabled.mockRejectedValueOnce(new Error('runtime revoked'))
    await expect(f.api.stop(f.receipt)).rejects.toThrow('runtime revoked')
    f.sandboxes.authorizeConversation.mockRejectedValueOnce(new Error('project access revoked'))
    await expect(f.api.logs(f.receipt, 4)).rejects.toThrow('project access revoked')
    expect(f.adapter.stopService).not.toHaveBeenCalled()
    expect(f.adapter.getServiceLogs).not.toHaveBeenCalled()
})

it('checkpoints once before launch and observes a reserved invocation after worker replacement', async () => {
    const f = fixture(),
        checkpoint = jest.fn(async () => {
            expect(f.processes.insert).toHaveBeenCalledTimes(1)
            expect(f.adapter.startService).not.toHaveBeenCalled()
        })
    expect(await f.api.start(f.receipt, ['task.txt'], checkpoint)).toEqual({ state: 'running' })
    expect(JSON.stringify(f.processes.insert.mock.calls)).not.toContain('transient-secret')
    await f.service.forScope(f.scope).start(f.receipt, ['task.txt'], checkpoint)
    expect(checkpoint).toHaveBeenCalledTimes(1)
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    expect(f.adapter.startService).toHaveBeenCalledWith(expect.objectContaining({ startupMode: 'process' }))
})

it('never retries an uncertain launch, including a cached failed callback with no live process', async () => {
    const f = fixture()
    f.adapter.startService.mockRejectedValueOnce(new Error('connection lost after launch'))
    expect(await f.api.start(f.receipt, [], async () => undefined)).toEqual({ state: 'unknown' })
    f.lost()
    expect(await f.api.start(f.receipt, [], async () => undefined)).toEqual({ state: 'unknown' })
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    f.adapter.stopService.mockRejectedValueOnce(new Error('Original generation unavailable'))
    expect(await f.api.stop(f.receipt)).toEqual({ state: 'unknown' })
    expect(f.adapter.stopService).toHaveBeenCalledWith(expect.objectContaining({ startupMode: 'process' }))
})

it('does not launch when checkpoint persistence fails', async () => {
    const f = fixture()
    await expect(
        f.api.start(f.receipt, [], async () => {
            throw new Error('checkpoint unavailable')
        })
    ).rejects.toThrow('checkpoint unavailable')
    expect(f.adapter.startService).not.toHaveBeenCalled()
    f.lost()
    expect(await f.api.inspect(f.receipt)).toEqual({ state: 'unknown' })
})

it('revalidates persisted ownership and rejects forged process and file references', async () => {
    const f = fixture()
    await expect(f.service.forScope({ ...f.scope, userId: randomUUID() }).inspect(f.receipt)).rejects.toThrow()
    await expect(f.api.inspect({ ...f.receipt, processId: randomUUID() })).rejects.toThrow()
    await expect(f.api.writeFile(f.receipt, '../escape', Buffer.from('x'), null)).rejects.toThrow()
    f.bindings.findOneBy.mockResolvedValueOnce(null)
    await expect(f.api.start(f.receipt, [], async () => undefined)).rejects.toThrow()
    expect(f.adapter.startService).not.toHaveBeenCalled()
})

it('bounds logs, confirms cancellation from live state, and never creates a sandbox during inspection', async () => {
    const f = fixture()
    await f.api.start(f.receipt, [], async () => undefined)
    f.sandboxes.resolveConversationSandbox.mockClear()
    expect(await f.api.logs(f.receipt, 4)).toEqual({ stdout: '6789', stderr: '', truncated: true })
    expect(await f.api.stop(f.receipt)).toEqual({ state: 'exited', exitCode: 143 })
    expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
})

it('reads complete bounded files despite short reads and rejects symlink escapes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'invocation-files-'))
    const f = fixture(root),
        path = join(root, '.agent-invocations', f.receipt.invocationId)
    const originalOpen = VolumeHandle.openFileSnapshot.bind(VolumeHandle)
    const open = jest.spyOn(VolumeHandle, 'openFileSnapshot').mockImplementation(async (...args) => {
        const result = await originalOpen(...args)
        const read = result.fileHandle.read.bind(result.fileHandle)
        jest.spyOn(result.fileHandle, 'read').mockImplementation(
            (buffer: Buffer, offset: number, length: number, position: number) =>
                read(buffer, offset, Math.min(length, 2), position)
        )
        return result
    })
    try {
        await mkdir(path, { recursive: true })
        await writeFile(join(path, 'report.txt'), 'complete report')
        await writeFile(join(root, 'outside.txt'), 'outside')
        await symlink(join(root, 'outside.txt'), join(path, 'escape.txt'))
        const result = await f.api.readFile(f.receipt, 'report.txt', 15)
        expect(Buffer.from(result.buffer).toString()).toBe('complete report')
        await expect(f.api.readFile(f.receipt, 'report.txt', 5)).rejects.toThrow()
        await expect(f.api.readFile(f.receipt, 'escape.txt', 100)).rejects.toThrow()
        await expect(f.api.readFile(f.receipt, '../../outside.txt', 100)).rejects.toThrow()
        expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
    } finally {
        open.mockRestore()
        await rm(root, { recursive: true, force: true })
    }
})

it('persists a definitive pre-transport rejection without needing a fabricated Runner exit', async () => {
    const f = fixture()
    const outcome = { state: 'not_started' as const, reason: 'startup_rejected' as const }
    f.adapter.startService.mockImplementationOnce(async () => ({ status: 'failed', processOutcome: outcome }))
    expect(await f.api.start(f.receipt, [], async () => undefined)).toEqual(outcome)
    f.adapter.listServices.mockRejectedValue(new Error('transport offline'))
    expect(await f.api.inspect(f.receipt)).toEqual(outcome)
    expect(await f.api.stop(f.receipt)).toEqual(outcome)
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    expect(f.adapter.stopService).not.toHaveBeenCalled()
})
it('seals an unknown original process through cancellation and retains its evidence on observation', async () => {
    const f = fixture()
    f.adapter.startService.mockRejectedValueOnce(new Error('transport ambiguous'))
    await f.api.start(f.receipt, [], async () => undefined)
    f.lost()
    const outcome = { state: 'not_started' as const, reason: 'cancelled' as const }
    f.adapter.stopService.mockImplementationOnce(async () => ({
        status: 'stopped',
        exitCode: null,
        processOutcome: outcome
    }))
    expect(await f.api.stop(f.receipt)).toEqual(outcome)
    expect(await f.api.inspect(f.receipt)).toEqual(outcome)
    expect(f.adapter.startService).toHaveBeenCalledTimes(1)
    expect(f.sandboxes.resolveConversationSandbox).not.toHaveBeenCalled()
})
