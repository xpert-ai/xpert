import { ForbiddenException } from '@nestjs/common'
import type { CommandBus, QueryBus } from '@nestjs/cqrs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { FileAsset } from './entities'
import { FileWorkspaceProjectionService } from './file-workspace-projection.service'
import { ResolveAuthorizedFileAssetQuery, ResolveAttachmentWorkspacePathQuery } from './queries/index'
import { ResolveAttachmentWorkspacePathHandler } from './queries/handlers/resolve-attachment-workspace-path.handler'
import { ResolveAuthorizedFileAssetHandler } from './queries/handlers/resolve-authorized-file-asset.handler'
import { GetFilePreviewQuery } from './queries/get-file-preview.query'
import { VolumeClient, VolumeHandle, type VolumeScope } from '../shared/volume'
import { XpertWorkAreaResolver, type XpertRuntimeWorkArea } from '../shared/volume/work-area'
import { XpertWorkAreaExtensionRegistry } from '../shared/volume/work-area-extension.registry'
import { createHumanMessage } from '../shared/agent/message'
import { withExecutionContext } from '../shared/agent/execution-context'

class TestVolumeClient extends VolumeClient {
    constructor(private readonly root: string) {
        super()
    }
    resolve(scope: VolumeScope) {
        const root = path.join(
            this.root,
            scope.tenantId,
            scope.catalog,
            scope.projectId ?? scope.xpertId ?? scope.environmentId ?? 'user',
            scope.catalog === 'user-xperts' ? (scope.userId ?? 'missing') : ''
        )
        return new VolumeHandle(scope, root, root, '')
    }
    resolveRoot() {
        return { serverRoot: this.root, hostRoot: this.root }
    }
}

describe('verified attachment prompt paths', () => {
    let root: string
    let volumes: TestVolumeClient
    let area: XpertRuntimeWorkArea
    let resolver: XpertWorkAreaResolver
    let asset: FileAsset
    let projection: FileWorkspaceProjectionService
    let handler: ResolveAuthorizedFileAssetHandler
    let paths: ResolveAttachmentWorkspacePathHandler
    let access: { resolve: jest.Mock }
    let repository: { save: jest.Mock }
    const authority = { kind: 'conversation' as const, threadId: 'thread' }

    beforeEach(async () => {
        root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'attachment-prompt-')))
        volumes = new TestVolumeClient(root)
        resolver = new XpertWorkAreaResolver(
            volumes,
            {
                mapVolumeToWorkspace: (_provider: string, volume: VolumeHandle) => ({
                    volumeRoot: volume.serverRoot,
                    workspaceRoot: '/runtime/data',
                    workspacePath: '/runtime/data'
                })
            } as never,
            new XpertWorkAreaExtensionRegistry()
        )
        area = await resolver.resolve(
            { tenantId: 'tenant', userId: 'user', projectId: 'project' },
            { createDirectories: false }
        )
        asset = Object.assign(new FileAsset(), {
            id: 'asset',
            tenantId: 'tenant',
            userId: 'user',
            projectId: 'project',
            originalName: 'reference.html',
            mimeType: 'text/html',
            status: 'ready',
            workspacePath: '/runtime/data/files/reference.html',
            metadata: { workspace: { catalog: 'projects', scopeId: 'project', relativePath: 'files/reference.html' } }
        })
        await area.volume.writeFile('files/reference.html', '<!DOCTYPE html><title>Hotel</title>')
        access = {
            resolve: jest.fn(async () => ({
                asset,
                conversation: {
                    id: 'conversation',
                    tenantId: 'tenant',
                    createdById: 'user',
                    projectId: 'project',
                    xpertId: 'assistant'
                }
            }))
        }
        repository = { save: jest.fn(async (value) => value) }
        projection = Reflect.construct(FileWorkspaceProjectionService, [
            repository,
            { find: jest.fn().mockResolvedValue([]) },
            access,
            { assertCanEdit: jest.fn() },
            volumes,
            resolver
        ])
        handler = Reflect.construct(ResolveAuthorizedFileAssetHandler, [access])
        paths = new ResolveAttachmentWorkspacePathHandler(projection)
    })
    afterEach(async () => {
        await fs.rm(root, { recursive: true, force: true })
    })

    const resolve = async () => {
        const file = await handler.execute(
            new ResolveAuthorizedFileAssetQuery({
                locator: { fileAssetId: 'asset' },
                authority,
                operation: 'read'
            })
        )
        return paths.execute(new ResolveAttachmentWorkspacePathQuery(file, area))
    }

    it('uses the active WorkArea for a mounted runtime and preserves the stored locator', async () => {
        const before = JSON.stringify(asset)
        expect(await resolve()).toBe('files/reference.html')
        expect(JSON.stringify(asset)).toBe(before)
        expect(repository.save).not.toHaveBeenCalled()
        expect(access.resolve).toHaveBeenCalledWith({ locator: { fileAssetId: 'asset' }, authority, operation: 'read' })
    })

    it.each([
        ['xperts', 'assistant'],
        ['projects', 'different-project'],
        ['environment', 'runtime'],
        ['projects', undefined]
    ])('does not expose a %s/%s projection as a current same-named file', async (catalog, scopeId) => {
        asset.metadata = { workspace: { catalog, scopeId, relativePath: 'files/reference.html' } }
        expect(await resolve()).toBeUndefined()
    })

    it('does not turn failed cross-scope projection into a readable current attachment', async () => {
        asset.projectId = undefined
        asset.xpertId = 'assistant'
        asset.metadata = {
            workspace: {
                catalog: 'xperts',
                scopeId: 'assistant',
                isolateByUser: false,
                relativePath: 'files/reference.html'
            }
        }
        expect(await projection.projectFileAsset({ fileAssetId: asset.id, threadId: 'thread' })).toBe(asset)
        expect(await resolve()).toBeUndefined()
        expect(repository.save).not.toHaveBeenCalled()
        expect(await fs.readFile(area.volume.path('files/reference.html'), 'utf8')).toContain('Hotel')
    })

    it.each(['', './files/reference.html', '../files/reference.html', '/unrelated/reference.html', 'missing.html'])(
        'falls through an unusable relativePath or normalizes a harmless prefix: %s',
        async (relativePath) => {
            asset.metadata = { workspace: { catalog: 'projects', scopeId: 'project', relativePath } }
            expect(await resolve()).toBe('files/reference.html')
        }
    )

    it('also falls through invalid projection workspacePath to the canonical asset path', async () => {
        asset.metadata = {
            workspace: { catalog: 'projects', scopeId: 'project', relativePath: '', workspacePath: '/elsewhere/file' }
        }
        expect(await resolve()).toBe('files/reference.html')
    })

    it('maps a legacy host absolute path even when its root is below the sandbox root', async () => {
        area = { ...area, workspaceRoot: root, workingDirectory: root }
        asset.workspacePath = area.volume.path('files/reference.html')
        asset.metadata = {}
        expect(await resolve()).toBe('files/reference.html')
    })

    it('rejects ambiguous overlapping roots when both interpretations identify different files', async () => {
        area = { ...area, workspaceRoot: root, workingDirectory: root }
        asset.workspacePath = area.volume.path('files/reference.html')
        asset.metadata = {}
        await area.volume.writeFile(path.relative(root, asset.workspacePath), 'different file')
        expect(await resolve()).toBeUndefined()
    })

    it('uses validated projection metadata to disambiguate overlapping roots', async () => {
        area = { ...area, workspaceRoot: root, workingDirectory: root }
        asset.workspacePath = area.volume.path('files/reference.html')
        await area.volume.writeFile(path.relative(root, asset.workspacePath), 'different file')
        expect(await resolve()).toBe('files/reference.html')
    })

    it('supports native paths and a nested working directory', async () => {
        area = { ...area, workspaceRoot: area.volume.serverRoot, workingDirectory: area.volume.path('files') }
        asset.workspacePath = area.volume.path('files/reference.html')
        expect(await resolve()).toBe('reference.html')
    })

    it('omits files outside the active cwd instead of emitting parent traversal', async () => {
        area = { ...area, workingDirectory: '/runtime/data/other' }
        expect(await resolve()).toBeUndefined()
    })

    it('does not publish a legacy path from another canonical volume', async () => {
        asset.metadata = {}
        asset.projectId = 'other'
        expect(await resolve()).toBeUndefined()
    })

    it('keeps tenant and personal volume identities separate', async () => {
        asset.tenantId = 'other'
        expect(await resolve()).toBeUndefined()
        asset.tenantId = 'tenant'
        area = await resolver.resolve(
            { tenantId: 'tenant', userId: 'user-b', xpertId: 'assistant', workspaceDataScope: 'user' },
            { createDirectories: false }
        )
        await area.volume.writeFile('files/reference.html', 'other user')
        asset.metadata = {
            workspace: { catalog: 'user-xperts', scopeId: 'assistant', relativePath: 'files/reference.html' }
        }
        expect(await resolve()).toBeUndefined()
    })

    it('rejects missing files and symlinks escaping the volume', async () => {
        await fs.unlink(area.volume.path('files/reference.html'))
        expect(await resolve()).toBeUndefined()
        await fs.writeFile(path.join(root, 'outside.html'), 'outside')
        await fs.symlink(path.join(root, 'outside.html'), area.volume.path('files/reference.html'))
        expect(await resolve()).toBeUndefined()
    })

    it('propagates file authorization denial before resolving a path', async () => {
        access.resolve.mockRejectedValue(new ForbiddenException())
        const find = jest.spyOn(projection, 'resolvePromptPath')
        await expect(resolve()).rejects.toThrow(ForbiddenException)
        expect(find).not.toHaveBeenCalled()
    })

    it('keeps the generic authorization query independent of workspace and prompt resolution', async () => {
        const find = jest.spyOn(projection, 'resolvePromptPath')
        const query = new ResolveAuthorizedFileAssetQuery({
            locator: { fileAssetId: asset.id },
            authority,
            operation: 'read'
        })
        const result = await handler.execute(query)
        expect(result).toBe(await access.resolve.mock.results[0].value)
        expect(result).not.toHaveProperty('workspacePromptPath')
        expect(query).not.toHaveProperty('workArea')
        expect(find).not.toHaveBeenCalled()
    })

    it('omits tool paths outside an execution WorkArea without changing file authorization', async () => {
        const queryBus = {
            execute: jest.fn(async (query: unknown) => {
                if (query instanceof ResolveAuthorizedFileAssetQuery) return handler.execute(query)
                if (query instanceof GetFilePreviewQuery)
                    return { file: { summary: 'Hotel', workspacePath: asset.workspacePath } }
                throw new Error('Path resolution must not run outside a WorkArea')
            })
        }
        const message = await createHumanMessage(
            { execute: jest.fn() } as unknown as CommandBus,
            queryBus as unknown as QueryBus,
            { human: { input: 'Read', files: [{ fileAssetId: asset.id }] } }
        )
        expect(access.resolve).toHaveBeenCalledTimes(1)
        expect(JSON.stringify(message.content)).not.toContain('workspacePath:')
    })

    it.each([true, false])(
        'uses the execution WorkArea and never substitutes unverified preview paths (current projection: %s)',
        async (current) => {
            if (!current)
                asset.metadata = {
                    workspace: { catalog: 'projects', scopeId: 'other', relativePath: 'files/reference.html' }
                }
            const queryBus = {
                execute: jest.fn(async (query: unknown) => {
                    if (query instanceof ResolveAuthorizedFileAssetQuery) {
                        return handler.execute(query)
                    }
                    if (query instanceof ResolveAttachmentWorkspacePathQuery) {
                        expect(query.workArea).toBe(area)
                        expect(query.file.asset).toBe(asset)
                        return paths.execute(query)
                    }
                    if (query instanceof GetFilePreviewQuery)
                        return { file: { summary: 'Hotel', workspacePath: '/forged/preview.html' } }
                    return null
                })
            }
            const message = await withExecutionContext({ workArea: area }, () =>
                createHumanMessage({ execute: jest.fn() } as unknown as CommandBus, queryBus as unknown as QueryBus, {
                    human: { input: 'Read the attachment', files: [{ fileAssetId: asset.id }] }
                })
            )
            const card = JSON.stringify(message.content)
            if (current) expect(card).toContain('workspacePath: files/reference.html')
            else expect(card).not.toContain('workspacePath:')
            expect(card).not.toContain('/forged/')
            expect(card).not.toContain('/runtime/data')
        }
    )
})
