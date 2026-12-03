import { exec as execCallback } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtemp, readFile, rm, writeFile, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { VolumeHandle } from '../../shared/volume/volume'
import { writeWorkspaceFile } from '../../shared/volume/workspace-file-io'
import { NsjailWorkspaceFiles } from './nsjail-workspace-files'
import { NsjailSandbox } from './nsjail-sandbox'
import { NsjailRunnerClient } from './nsjail-runner.client'
import * as quotaPolicy from '../../shared/volume/storage-quota-policy'

const exec = promisify(execCallback)
describe('coordinated NsJail file helpers', () => {
    let root: string, volume: VolumeHandle, channel: NsjailWorkspaceFiles, sandbox: NsjailSandbox
    let client: NsjailRunnerClient, execute: jest.SpyInstance, budget: jest.Mock
    const allowance = { maxWorkspaceBytes: Number.MAX_SAFE_INTEGER, maxTemporaryBytes: 16 }
    beforeEach(async () => {
        jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(false)
        root = await mkdtemp(path.join(tmpdir(), 'nsjail-file-channel-'))
        volume = new VolumeHandle({ tenantId: 'tenant', catalog: 'projects', projectId: 'project' }, root, root, '')
        channel = new NsjailWorkspaceFiles(volume, { volumeRoot: root, workspaceRoot: root, workspacePath: root }, root)
        client = new NsjailRunnerClient({ baseUrl: 'http://unused', token: 'unused' })
        jest.spyOn(client, 'getHealth').mockResolvedValue({
            available: true,
            protocolVersion: 4,
            capabilities: {
                storageBudget: true,
                atomicWorkspaceFiles: true,
                projectContentReadOnly: true,
                appDataProtection: true
            }
        })
        execute = jest.spyOn(client, 'execute').mockImplementation(async (_runtime, command) => {
            // Execute the actual SDK-generated commands, without pretending to test a Linux jail here.
            const result = await exec(command, {
                cwd: root,
                env: { ...process.env, PATH: path.dirname(process.execPath) + ':' + process.env.PATH }
            }).catch((error: { code: number; stdout: string; stderr: string }) => error)
            return {
                output: result.stdout + result.stderr,
                exitCode: 'code' in result ? result.code : 0,
                truncated: false
            }
        })
        sandbox = new NsjailSandbox({
            client,
            atomicWorkspaceFiles: true,
            runtimeId: 'runtime',
            workspacePath: root,
            workingDirectory: root
        })
        budget = jest.fn()
        sandbox.bindStorageBudget(async (operation) => {
            await budget()
            return operation(allowance)
        })
        sandbox.bindWorkspaceFiles(channel)
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
    })

    it('allows parallel requests for separate files without forwarding workspace budgets', async () => {
        const results = await Promise.all(
            Array.from({ length: 6 }, (_, i) => sandbox.write(`chapters/${i}.md`, `chapter ${i}`))
        )
        expect(results.every((result) => !result.error)).toBe(true)
        for (let i = 0; i < 6; i++)
            expect(await readFile(path.join(root, `chapters/${i}.md`), 'utf8')).toBe(`chapter ${i}`)
        expect(execute.mock.calls.every((call) => call[3] === undefined)).toBe(true)
        expect(budget).toHaveBeenCalledTimes(6)
    })

    it('preserves every concurrent append across separate sandbox instances', async () => {
        const other = new NsjailSandbox({
            client,
            atomicWorkspaceFiles: true,
            runtimeId: 'other',
            workspacePath: root,
            workingDirectory: root
        })
        other.bindWorkspaceFiles(
            new NsjailWorkspaceFiles(volume, { volumeRoot: root, workspaceRoot: root, workspacePath: root }, root)
        )
        const results = await Promise.all(
            Array.from({ length: 6 }, (_, i) => (i % 2 ? sandbox : other).append('shared.md', `${i}\n`))
        )
        expect(results.every((result) => !result.error)).toBe(true)
        expect((await readFile(path.join(root, 'shared.md'), 'utf8')).trim().split('\n').sort()).toEqual([
            '0',
            '1',
            '2',
            '3',
            '4',
            '5'
        ])
    })

    it('does not overwrite a concurrent create or replay a failed multi-edit', async () => {
        const creates = await Promise.all([sandbox.write('body.md', 'first'), sandbox.write('body.md', 'second')])
        expect(creates.filter((result) => result.error)).toHaveLength(1)
        const before = await readFile(path.join(root, 'body.md'), 'utf8')
        const result = await sandbox.multiEdit('body.md', [
            { oldString: before, newString: 'edited' },
            { oldString: 'missing', newString: 'bad' }
        ])
        expect(result.progress).toMatchObject({ appliedEdits: 1, failedEdit: 2 })
        expect(await readFile(path.join(root, 'body.md'), 'utf8')).toBe('edited')
    })

    it('retains the host file API compare-and-swap guarantee', async () => {
        const options = { authorize: async () => undefined, assertUnmanaged: async () => undefined }
        const original = await writeWorkspaceFile(volume, 'body.md', Buffer.from('first'), options)
        await sandbox.append('body.md', ' appended')
        await expect(
            writeWorkspaceFile(volume, 'body.md', Buffer.from('stale'), { ...options, expectedHash: original.sha256 })
        ).rejects.toMatchObject({ status: 409 })
    })

    it('preserves original bytes on failure and rejects protected paths and symlinks', async () => {
        await writeFile(path.join(root, 'body.md'), 'original')
        budget.mockRejectedValueOnce(new Error('unauthorized scope'))
        await expect(sandbox.append('body.md', 'bad')).rejects.toThrow('unauthorized scope')
        expect(await readFile(path.join(root, 'body.md'), 'utf8')).toBe('original')
        for (const name of ['../outside', '.apps/data', 'project.md', 'skills/a.md'])
            expect(() => sandbox.write(name, 'bad')).toThrow()
        await symlink('body.md', path.join(root, 'alias.md'))
        expect((await sandbox.append('alias.md', 'bad')).error).toBeTruthy()
        expect(await readFile(path.join(root, 'body.md'), 'utf8')).toBe('original')
    })

    it('retains bounded execution for public shell commands and enforce mode', async () => {
        await sandbox.execute('true')
        expect(execute.mock.calls.at(-1)?.[3]).toEqual(allowance)
        jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true)
        await sandbox.write('enforced.md', 'body')
        expect(execute.mock.calls.at(-1)?.[3]).toEqual(allowance)
    })

    it('falls back to the bounded channel when the runner lacks atomic file support', async () => {
        const legacy = new NsjailSandbox({ client, runtimeId: 'legacy', workspacePath: root, workingDirectory: root })
        legacy.bindWorkspaceFiles(channel)
        legacy.bindStorageBudget((operation) => operation(allowance))
        await legacy.read('missing.md')
        expect(execute.mock.calls.at(-1)?.[3]).toEqual(allowance)
    })

    it('selects identity-preserving atomic uploads only in observation mode', async () => {
        const upload = jest.spyOn(client, 'uploadFiles').mockResolvedValue([{ path: 'image.png', error: null }])
        await sandbox.uploadFiles([['image.png', Buffer.from('image')]])
        expect(upload.mock.calls[0].slice(2)).toEqual([undefined, true])
        jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true)
        await sandbox.uploadFiles([['image.png', Buffer.from('image')]])
        expect(upload.mock.calls[1].slice(2)).toEqual([allowance, false])
    })

    it('queues file mutations until an active legacy shell transaction finishes', async () => {
        let started!: () => void, finish!: () => void
        const running = new Promise<void>((resolve) => {
            started = resolve
        })
        const release = new Promise<void>((resolve) => {
            finish = resolve
        })
        execute.mockImplementationOnce(async () => {
            started()
            await release
            return { output: '', exitCode: 0, truncated: false }
        })
        const shell = sandbox.execute('long command')
        await running
        let written = false
        const writing = sandbox.write('after.md', 'body').then(() => {
            written = true
        })
        await new Promise((resolve) => setTimeout(resolve, 150))
        expect(written).toBe(false)
        finish()
        await Promise.all([shell, writing])
        expect(written).toBe(true)
    })

    it('reads a complete file without waiting for the mutation lease', async () => {
        await sandbox.write('read.md', 'complete generation')
        await channel.exclusive(async () => {
            expect(await sandbox.read(path.join(root, 'read.md'))).toContain('complete generation')
        })
    })
})
