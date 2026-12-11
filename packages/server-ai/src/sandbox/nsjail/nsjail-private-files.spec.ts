import { createHash } from 'node:crypto'
import { NsjailRunnerClient, NsjailRunnerRequestError } from './nsjail-runner.client'
import { nsjailPrivateFiles } from './nsjail-private-files'
import { NsjailSandbox } from './nsjail-sandbox'
import * as quotaPolicy from '../../shared/volume/storage-quota-policy'

const runtimeId = 'a'.repeat(32)
const handle = {
    version: 1 as const,
    environmentId: `nsjail-${runtimeId}`,
    processId: 'process',
    generation: 'b'.repeat(32),
    attachmentId: 'c'.repeat(32),
    directory: '/run/xpert-private'
}
afterEach(() => jest.restoreAllMocks())

it('checks scope, file path, size and returned digest before exposing private content', async () => {
    const content = Buffer.from('synthetic'),
        sha256 = createHash('sha256').update(content).digest('hex')
    const rpc = jest.fn().mockResolvedValue({ contentBase64: content.toString('base64'), sha256 })
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, async () => undefined)
    expect(await api.readPrivateFile(handle, 'auth/state', 100)).toEqual({ buffer: content, sha256 })
    await expect(api.readPrivateFile({ ...handle, environmentId: 'another' }, 'auth', 100)).rejects.toThrow()
    await expect(api.readPrivateFile(handle, '../outside', 100)).rejects.toThrow()
    await expect(api.writePrivateFile(handle, 'auth', Buffer.alloc(4 * 1024 * 1024 + 1), null)).rejects.toThrow()
    rpc.mockResolvedValue({ contentBase64: content.toString('base64'), sha256: '0'.repeat(64) })
    await expect(api.readPrivateFile(handle, 'auth/state', 100)).rejects.toThrow('Invalid private file result')
})

it('release is idempotent for an absent original attachment but never masks an authorization or transport failure', async () => {
    const rpc = jest
        .fn()
        .mockRejectedValue(
            new NsjailRunnerRequestError('gone', 404, 'Attachment absent', 'private_attachment_unavailable')
        )
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, async () => undefined)
    await expect(api.releasePrivateFiles(handle)).resolves.toBeUndefined()
    await expect(api.readPrivateFile(handle, 'auth', 100)).rejects.toThrow('gone')
    rpc.mockRejectedValue(new NsjailRunnerRequestError('gone', 404, 'NsJail runtime not found'))
    await expect(api.releasePrivateFiles(handle)).resolves.toBeUndefined()
    rpc.mockRejectedValue(new NsjailRunnerRequestError('denied', 403))
    await expect(api.releasePrivateFiles(handle)).rejects.toThrow('denied')
    rpc.mockRejectedValue(new TypeError('connection lost'))
    await expect(api.releasePrivateFiles(handle)).rejects.toThrow('connection lost')
})

it('does not mistake an unrelated HTTP 404 for confirmed attachment release', async () => {
    const error = new NsjailRunnerRequestError('Unknown route', 404, 'Route not found')
    const rpc = jest.fn().mockRejectedValue(error)
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, async () => undefined)
    await expect(api.releasePrivateFiles(handle)).rejects.toBe(error)
})

it('validates process references and exact returned ownership before accepting a prepared attachment', async () => {
    const rpc = jest.fn().mockResolvedValue(handle)
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, async () => undefined)
    for (const processId of ['', '../outside', 'a'.repeat(129)]) {
        await expect(api.preparePrivateFiles(processId)).rejects.toThrow()
    }
    expect(rpc).not.toHaveBeenCalled()
    expect(await api.preparePrivateFiles('process')).toEqual(handle)
    for (const foreign of [
        { ...handle, processId: 'other' },
        { ...handle, environmentId: 'other' },
        { ...handle, generation: 'invalid' },
        { ...handle, directory: '/workspace' }
    ]) {
        rpc.mockResolvedValue(foreign)
        await expect(api.preparePrivateFiles('process')).rejects.toThrow()
    }
})

it('rejects malformed base64, oversized reads and invalid limits without exposing content', async () => {
    const content = Buffer.from('synthetic!'),
        sha256 = createHash('sha256').update(content).digest('hex')
    const rpc = jest.fn()
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, async () => undefined)
    for (const maxBytes of [0, -1, 0.5, 4 * 1024 * 1024 + 1]) {
        await expect(api.readPrivateFile(handle, 'state', maxBytes)).rejects.toThrow()
    }
    for (const path of ['/absolute', './state', 'a//b', 'a/../b', 'a\\b', 'a\0b']) {
        await expect(api.readPrivateFile(handle, path, 100)).rejects.toThrow()
    }
    expect(rpc).not.toHaveBeenCalled()
    for (const contentBase64 of [
        content.toString('base64') + '\n',
        'not-base64',
        content.toString('base64').replace(/=$/, '')
    ]) {
        rpc.mockResolvedValue({ contentBase64, sha256 })
        await expect(api.readPrivateFile(handle, 'state', 100)).rejects.toThrow('Invalid private file result')
    }
    rpc.mockResolvedValue({ contentBase64: content.toString('base64'), sha256 })
    await expect(api.readPrivateFile(handle, 'state', 8)).rejects.toThrow()
})

it('preserves create-only and CAS writes and verifies empty and maximum-sized file receipts', async () => {
    const rpc = jest.fn(),
        storage = jest.fn(async () => undefined)
    const api = nsjailPrivateFiles({ privateFileRequest: rpc } as never, runtimeId, storage)
    for (const content of [Buffer.alloc(0), Buffer.alloc(4 * 1024 * 1024, 120)]) {
        const sha256 = createHash('sha256').update(content).digest('hex')
        rpc.mockResolvedValue({ sha256 })
        await expect(api.writePrivateFile(handle, 'state', content, null)).resolves.toEqual({ sha256 })
        expect(rpc).toHaveBeenLastCalledWith(runtimeId, 'write', expect.objectContaining({ expectedHash: null }))
        await api.writePrivateFile(handle, 'state', content, sha256)
        expect(rpc).toHaveBeenLastCalledWith(runtimeId, 'write', expect.objectContaining({ expectedHash: sha256 }))
    }
    rpc.mockResolvedValue({ sha256: '0'.repeat(64) })
    await expect(api.writePrivateFile(handle, 'state', Buffer.from('fixture'), null)).rejects.toThrow(
        'Invalid private file result'
    )
    expect(storage).toHaveBeenCalledTimes(5)
})

it('private attachment prepare and write cannot bypass an enforced storage budget', async () => {
    jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true)
    const rpc = jest.fn()
    const sandbox = new NsjailSandbox({
        runtimeId,
        workingDirectory: '/workspace',
        workspacePath: '/isolated',
        processPrivateFiles: true,
        client: {
            privateFileRequest: rpc,
            getHealth: jest.fn().mockResolvedValue({ capabilities: { storageBudget: true } })
        } as never
    })
    sandbox.bindStorageBudget((operation) => operation({ maxWorkspaceBytes: 100, maxTemporaryBytes: 100 }))
    await expect(sandbox.privateFiles.preparePrivateFiles('process')).rejects.toMatchObject({ status: 403 })
    await expect(
        sandbox.privateFiles.writePrivateFile(handle, 'auth', Buffer.from('fixture'), null)
    ).rejects.toMatchObject({ status: 403 })
    expect(rpc).not.toHaveBeenCalled()
})

it('a process carrying private files never invokes runtime recovery after a missing-runtime start', async () => {
    jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(false)
    const createRuntime = jest.fn(),
        startService = jest
            .fn()
            .mockRejectedValue(new NsjailRunnerRequestError('gone', 404, 'NsJail runtime not found'))
    const client = { createRuntime, startService } as unknown as NsjailRunnerClient
    const sandbox = new NsjailSandbox({
        runtimeId,
        workingDirectory: '/workspace',
        workspacePath: '/isolated',
        processPrivateFiles: true,
        client
    })
    await expect(
        sandbox.startService({ serviceId: 'process', cwd: '/workspace', command: 'work', privateFiles: handle })
    ).rejects.toThrow('gone')
    expect(createRuntime).not.toHaveBeenCalled()
    expect(startService).toHaveBeenCalledTimes(1)
    const legacy = new NsjailSandbox({ runtimeId, workingDirectory: '/workspace', workspacePath: '/isolated', client })
    expect(legacy.privateFiles).toBeUndefined()
})
