import fsPromises from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { VolumeClient, VolumeHandle, VolumeRootResolution, VolumeScope } from './volume'
import { KnowledgeWorkAreaResolver, XpertWorkAreaResolver } from './work-area'
import { XpertWorkAreaExtensionRegistry } from './work-area-extension.registry'

describe('XpertWorkAreaResolver', () => {
    let tempRoot: string
    let resolver: XpertWorkAreaResolver
    let volumeClient: { resolve: jest.Mock }
    let extensions: XpertWorkAreaExtensionRegistry

    beforeEach(async () => {
        tempRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'xpert-work-area-'))
        volumeClient = {
            resolve: jest.fn((scope) => new VolumeHandle(scope, tempRoot, tempRoot, 'http://localhost/volume'))
        }
        extensions = new XpertWorkAreaExtensionRegistry()
        resolver = new XpertWorkAreaResolver(
            new TestVolumeClient(volumeClient.resolve),
            createWorkspaceMappers() as never,
            extensions
        )
    })

    afterEach(async () => {
        await fsPromises.rm(tempRoot, { recursive: true, force: true })
        jest.clearAllMocks()
    })

    it('resolves the same workspace identity without creating directories for passive discovery', async () => {
        const scope = {
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            conversationId: 'conversation-1',
            provider: 'local-shell-sandbox'
        }
        const passive = await resolver.resolve(scope, { createDirectories: false })
        expect(await fsPromises.readdir(tempRoot)).toEqual([])
        const active = await resolver.resolve(scope)
        expect(passive.workspaceBinding).toEqual(active.workspaceBinding)
        expect(passive.workingDirectory).toBe(active.workingDirectory)
        expect((await fsPromises.readdir(tempRoot)).length).toBeGreaterThan(0)
    })

    it('applies provider extensions to both active and passive resolution', async () => {
        const input = { tenantId: 'tenant-1', userId: 'user-1', projectId: 'project-1', provider: 'nsjail' }
        const seenOptions: { createDirectories?: boolean }[] = []
        extensions.register('nsjail', {
            async resolve(received, area, options) {
                expect(received).toEqual(input)
                expect(area.volumeScope.catalog).toBe('projects')
                seenOptions.push(options)
                return {
                    ...area,
                    workingDirectory: '/workspace/projects/project-1'
                }
            }
        })
        const passive = await resolver.resolve(input, { createDirectories: false })
        expect(await fsPromises.readdir(tempRoot)).toEqual([])
        const active = await resolver.resolve(input)
        expect(active.workingDirectory).toBe('/workspace/projects/project-1')
        expect(passive.workingDirectory).toBe(active.workingDirectory)
        expect(active.volumeScope).toEqual(passive.volumeScope)
        expect(seenOptions).toEqual([{ createDirectories: false }, {}])
        expect(await fsPromises.readdir(tempRoot)).toContain('shared')
    })

    it('keeps default mapping for other providers and when an extension declines', async () => {
        const extension = { resolve: jest.fn().mockResolvedValue(null) }
        extensions.register('nsjail', extension)
        const input = { tenantId: 'tenant-1', userId: 'user-1', xpertId: 'xpert-1' }
        expect((await resolver.resolve(input)).workingDirectory).toBe(tempRoot)
        expect(extension.resolve).not.toHaveBeenCalled()
        expect((await resolver.resolve({ ...input, provider: 'nsjail' })).workingDirectory).toBe('/workspace')
        expect(extension.resolve).toHaveBeenCalledTimes(1)
    })

    it('propagates extension authorization errors before creating files', async () => {
        const denied = new Error('Access denied')
        extensions.register('local-shell-sandbox', { resolve: jest.fn().mockRejectedValue(denied) })
        await expect(resolver.resolve({ tenantId: 'tenant-1', userId: 'user-1', projectId: 'project-1' })).rejects.toBe(
            denied
        )
        expect(await fsPromises.readdir(tempRoot)).toEqual([])
    })

    it('rejects duplicate registrations and makes disposal safe across module reloads', async () => {
        const extension = { resolve: jest.fn().mockResolvedValue(null) }
        const dispose = extensions.register('local-shell-sandbox', extension)
        expect(() => extensions.register('local-shell-sandbox', extension)).toThrow()
        dispose()
        const input = { tenantId: 'tenant-1', userId: 'user-1', xpertId: 'xpert-1' }
        await resolver.resolve(input)
        expect(extension.resolve).not.toHaveBeenCalled()
        extensions.register('local-shell-sandbox', extension)
        dispose()
        await resolver.resolve(input)
        expect(extension.resolve).toHaveBeenCalledTimes(1)
    })

    it('shares working files across branched conversations while creating a new session directory', async () => {
        const scope = {
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            provider: 'local-shell-sandbox'
        }
        const source = await resolver.resolve({ ...scope, conversationId: 'source-conversation' })
        const target = await resolver.resolve({ ...scope, conversationId: 'branched-conversation' })
        expect(target.workingDirectory).toBe(source.workingDirectory)
        expect(target.sessionPath.workspacePath).not.toBe(source.sessionPath.workspacePath)
        const file = path.join(source.workingDirectory, 'shared.txt')
        await fsPromises.writeFile(file, 'source writes')
        expect(await fsPromises.readFile(path.join(target.workingDirectory, 'shared.txt'), 'utf8')).toBe(
            'source writes'
        )
        await fsPromises.writeFile(path.join(target.workingDirectory, 'shared.txt'), 'branch writes')
        expect(await fsPromises.readFile(file, 'utf8')).toBe('branch writes')
    })

    it('uses the project root as cwd and keeps Assistant memory in internal metadata', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            conversationId: 'conversation-1',
            provider: 'local-shell-sandbox'
        })

        expect(volumeClient.resolve).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            catalog: 'projects',
            projectId: 'project-1',
            userId: 'user-1'
        })
        expect(workArea.workspaceRoot).toBe(tempRoot)
        expect(workArea.workingDirectory).toBe(tempRoot)
        expect(workArea.defaultPath.relativePath).toBe('')
        expect(workArea.sharedPath?.workspacePath).toBe(path.join(tempRoot, 'shared'))
        expect(workArea.sessionPath?.workspacePath).toBe(path.join(tempRoot, 'sessions/conversation-1'))
        expect(workArea.memoryPath?.workspacePath).toBe(path.join(tempRoot, '.xpert/memory/xperts/xpert-1'))
        expect(workArea.workspaceUrl).toBeUndefined()
        expect(workArea.defaultPath.publicUrl).toBeUndefined()
        await expect(fsPromises.stat(tempRoot)).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'shared'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'agents'))).rejects.toMatchObject({ code: 'ENOENT' })
        await expect(fsPromises.stat(path.join(tempRoot, '.xpert/memory/xperts/xpert-1'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'sessions/conversation-1'))).resolves.toBeTruthy()
    })

    it('uses the shared xpert root for non-project work when configured as shared', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            workspaceDataScope: 'shared',
            conversationId: 'conversation-1'
        })

        expect(volumeClient.resolve).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            userId: 'user-1',
            isolateByUser: false
        })
        expect(workArea.workingDirectory).toBe(tempRoot)
        expect(workArea.defaultPath.relativePath).toBe('')
        expect(workArea.sharedPath?.workspacePath).toBe(path.join(tempRoot, 'shared'))
        expect(workArea.sessionPath?.workspacePath).toBe(path.join(tempRoot, 'sessions/conversation-1'))
        expect(workArea.memoryPath?.workspacePath).toBe(path.join(tempRoot, '.xpert/memory'))
        expect(workArea.workspaceUrl).toBe('http://localhost/volume')
        await expect(fsPromises.stat(tempRoot)).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'shared'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'sessions/conversation-1'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, '.xpert/memory'))).resolves.toBeTruthy()
    })

    it('shares project files between Assistants without sharing their memory namespaces', async () => {
        const input = { tenantId: 'tenant-1', userId: 'user-1', projectId: 'project-1' }
        const first = await resolver.resolve({ ...input, xpertId: 'first' })
        const second = await resolver.resolve({ ...input, xpertId: 'second' })
        expect(first.workingDirectory).toBe(tempRoot)
        expect(second.workingDirectory).toBe(first.workingDirectory)
        expect(second.memoryPath.serverPath).not.toBe(first.memoryPath.serverPath)
        await fsPromises.writeFile(path.join(first.workingDirectory, 'shared-code.js'), 'export const answer = 42')
        expect(await fsPromises.readFile(path.join(second.workingDirectory, 'shared-code.js'), 'utf8')).toBe(
            'export const answer = 42'
        )
    })

    it('uses an exact user-owned xpert root for non-project work when configured as user', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            workspaceDataScope: 'user',
            conversationId: 'conversation-1'
        })

        expect(volumeClient.resolve).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            catalog: 'user-xperts',
            xpertId: 'xpert-1',
            userId: 'user-1'
        })
        expect(workArea.workspaceRoot).toBe(tempRoot)
        expect(workArea.workingDirectory).toBe(tempRoot)
        expect(workArea.memoryPath?.workspacePath).toBe(path.join(tempRoot, '.xpert/memory'))
        expect(workArea.workspaceUrl).toBeUndefined()
    })

    it('keeps project storage authoritative when a sandbox environment is also selected', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            environmentId: 'environment-1',
            conversationId: 'conversation-1'
        })

        expect(volumeClient.resolve).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            catalog: 'projects',
            projectId: 'project-1',
            userId: 'user-1'
        })
        expect(workArea.workingDirectory).toBe(tempRoot)
    })

    it.each(['user', 'shared'] as const)(
        'retains existing %s Assistant files and paths when selecting a runtime',
        async (workspaceDataScope) => {
            const input = {
                tenantId: 'tenant-1',
                userId: 'user-1',
                xpertId: 'xpert-1',
                conversationId: 'conversation-1',
                workspaceDataScope
            }
            const before = await resolver.resolve(input)
            await fsPromises.writeFile(path.join(before.volumePath, 'receipt.json'), '{"parsed":true}')
            const after = await resolver.resolve({ ...input, environmentId: 'environment-1' })
            expect(after.volumeScope).toEqual(before.volumeScope)
            expect(after.sessionPath).toEqual(before.sessionPath)
            expect(after.memoryPath).toEqual(before.memoryPath)
            expect(await fsPromises.readFile(path.join(after.volumePath, 'receipt.json'), 'utf8')).toBe(
                '{"parsed":true}'
            )
            expect(volumeClient.resolve.mock.calls.every(([scope]) => scope.catalog !== 'environment')).toBe(true)
        }
    )

    it('retains environment storage for work without an Assistant or Project', async () => {
        const area = await resolver.resolve({ tenantId: 'tenant-1', userId: 'user-1', environmentId: 'environment-1' })
        expect(area.volumeScope).toEqual({
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'environment',
            environmentId: 'environment-1'
        })
        expect(area.sessionPath).toBeUndefined()
        expect(area.memoryPath).toBeUndefined()
    })

    it('delegates container workspace mapping to the selected mapper strategy', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            conversationId: 'conversation-1',
            provider: 'test-container-runtime'
        })

        expect(workArea.workspaceRoot).toBe('/workspace')
        expect(workArea.workingDirectory).toBe('/workspace')
        expect(workArea.sharedPath?.workspacePath).toBe('/workspace/shared')
        expect(workArea.sessionPath?.workspacePath).toBe('/workspace/sessions/conversation-1')
    })

    it('maps nsjail sandboxes through the shared container workspace contract', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            projectId: 'project-1',
            conversationId: 'conversation-1',
            provider: 'nsjail'
        })

        expect(workArea.workspaceRoot).toBe('/workspace')
        expect(workArea.workingDirectory).toBe('/workspace')
        expect(workArea.workspaceBinding.volumeRoot).toBe(tempRoot)
        expect(workArea.workspaceBinding.bindSource).toBe(tempRoot)
        expect(workArea.sessionPath?.workspacePath).toBe('/workspace/sessions/conversation-1')
    })
})

describe('KnowledgeWorkAreaResolver', () => {
    let tempRoot: string
    let resolver: KnowledgeWorkAreaResolver
    let volumeClient: { resolve: jest.Mock }

    beforeEach(async () => {
        tempRoot = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'knowledge-work-area-'))
        volumeClient = {
            resolve: jest.fn((scope) => new VolumeHandle(scope, tempRoot, tempRoot, 'http://localhost/volume'))
        }
        resolver = new KnowledgeWorkAreaResolver(
            new TestVolumeClient(volumeClient.resolve),
            createWorkspaceMappers() as never
        )
    })

    afterEach(async () => {
        await fsPromises.rm(tempRoot, { recursive: true, force: true })
        jest.clearAllMocks()
    })

    it('uses the knowledgebase shared volume and creates stable knowledge subdirectories', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            knowledgebaseId: 'kb-1',
            documentId: 'doc-1'
        })

        expect(volumeClient.resolve).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            catalog: 'knowledges',
            knowledgeId: 'kb-1',
            userId: 'user-1'
        })
        expect(workArea.workingDirectory).toBe(path.join(tempRoot, 'documents/doc-1'))
        expect(workArea.filesPath.relativePath).toBe('files')
        expect(workArea.userStagingPath.workspacePath).toBe(path.join(tempRoot, 'users/user-1/staging'))
        expect(workArea.documentPath?.workspacePath).toBe(path.join(tempRoot, 'documents/doc-1'))
        expect(workArea.tmpPath.workspacePath).toBe(path.join(tempRoot, 'documents/doc-1/tmp'))
        expect(workArea.statePath.workspacePath).toBe(path.join(tempRoot, '.knowledge'))
        await expect(fsPromises.stat(path.join(tempRoot, 'files'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'users/user-1/staging'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, 'documents/doc-1/tmp'))).resolves.toBeTruthy()
        await expect(fsPromises.stat(path.join(tempRoot, '.knowledge'))).resolves.toBeTruthy()
    })

    it('uses a pipeline run directory and run-scoped tmp when taskId is provided', async () => {
        const workArea = await resolver.resolve({
            tenantId: 'tenant-1',
            userId: 'user-1',
            knowledgebaseId: 'kb-1',
            taskId: 'task-1',
            provider: 'test-container-runtime'
        })

        expect(workArea.workspaceRoot).toBe('/workspace')
        expect(workArea.workingDirectory).toBe('/workspace/pipeline/runs/task-1')
        expect(workArea.pipelineRunPath?.workspacePath).toBe('/workspace/pipeline/runs/task-1')
        expect(workArea.tmpPath.workspacePath).toBe('/workspace/pipeline/runs/task-1/tmp')
        expect(workArea.legacyTmpPath.workspacePath).toBe('/workspace/tmp')
        await expect(fsPromises.stat(path.join(tempRoot, 'pipeline/runs/task-1/tmp'))).resolves.toBeTruthy()
    })

    it('returns files subpaths for new knowledge uploads', () => {
        expect(resolver.getFilesPath('manuals')).toBe('files/manuals')
        expect(resolver.getFilesPath('/manuals\\team')).toBe('files/manuals/team')
        expect(() => resolver.getFilesPath('../tmp')).toThrow('Invalid relative path')
        expect(() => resolver.getFilesPath('manuals/../../.knowledge')).toThrow('Invalid relative path')
    })
})

class TestVolumeClient extends VolumeClient {
    constructor(private readonly resolveMock: jest.Mock<VolumeHandle, [VolumeScope]>) {
        super()
    }

    resolve(scope: VolumeScope): VolumeHandle {
        return this.resolveMock(scope)
    }

    resolveRoot(_tenantId: string): VolumeRootResolution {
        throw new Error('Not used in XpertWorkAreaResolver tests')
    }
}

function createWorkspaceMappers() {
    return {
        mapVolumeToWorkspace(
            provider: string | null | undefined,
            volume: VolumeHandle,
            options?: { serverPath?: string }
        ) {
            const serverPath = options?.serverPath === undefined ? volume.serverRoot : volume.path(options.serverPath)
            if (provider === 'test-container-runtime' || provider === 'nsjail') {
                const relativePath = path.relative(volume.serverRoot, serverPath).replace(/\\/g, '/')
                return {
                    bindSource: volume.hostRoot,
                    containerMountPath: '/workspace',
                    volumeRoot: volume.serverRoot,
                    workspaceRoot: '/workspace',
                    workspacePath:
                        relativePath && relativePath !== '.'
                            ? path.posix.join('/workspace', relativePath)
                            : '/workspace'
                }
            }
            return {
                volumeRoot: volume.serverRoot,
                workspaceRoot: volume.serverRoot,
                workspacePath: serverPath
            }
        }
    }
}
