import { resolveTestAssistantFileAccess, useMiddlewareRuntimeFixture } from './middleware-runtime.test-fixture'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { FileRuntimeCapability, WorkspaceFilesRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { UploadFileCommand } from '@xpert-ai/server-core'
import { CreateWorkspaceFileAssetCommand } from '../../../file-understanding/commands/create-workspace-file-asset.command'
import { GetOwnedStorageFileQuery } from '../../../file-understanding/queries/get-owned-storage-file.query'
import { ResolveAuthorizedFileAssetQuery } from '../../../file-understanding/queries/resolve-authorized-file-asset.query'
import { ResolveAssistantFileAccessCommand } from '../../../xpert/assistant-files/commands/index'

describe('AgentMiddlewareRuntimeService files', () => {
    const fixture = useMiddlewareRuntimeFixture()

    it('uploads workspace files through the volume upload target', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ResolveAssistantFileAccessCommand) return resolveTestAssistantFileAccess(command)
            if (command instanceof UploadFileCommand) {
                return {
                    status: 'success',
                    destinations: [
                        {
                            kind: 'volume',
                            status: 'success',
                            path: 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                            url: 'https://files.example/files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                            metadata: {
                                filePath: 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx',
                                fileUrl:
                                    'https://files.example/files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx'
                            }
                        }
                    ]
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).uploadBuffer({
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            folder: 'files/docx-editor/documents/doc-1/versions',
            fileName: 'v1-abcd1234.docx',
            originalName: 'contract.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            buffer: Buffer.from('docx')
        })

        expect(result?.workspacePath).toBe('files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx')
        const command = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof UploadFileCommand
        )![0] as UploadFileCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                source: expect.objectContaining({
                    kind: 'buffer',
                    originalName: 'contract.docx'
                }),
                targets: [
                    expect.objectContaining({
                        kind: 'volume',
                        catalog: 'xperts',
                        xpertId: 'xpert-1',
                        isolateByUser: false,
                        folder: 'files/docx-editor/documents/doc-1/versions',
                        fileName: 'v1-abcd1234.docx'
                    })
                ]
            })
        )
    })

    it('registers workspace files for file understanding without creating storage files', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof ResolveAssistantFileAccessCommand) return resolveTestAssistantFileAccess(command)
            if (command instanceof CreateWorkspaceFileAssetCommand) {
                return {
                    id: 'file-asset-1',
                    originalName: 'contract.docx',
                    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                    size: 4,
                    workspacePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                    status: 'parsing',
                    parseStatus: 'queued',
                    purpose: 'chat_attachment',
                    parseMode: 'auto',
                    capabilities: ['workspace'],
                    metadata: {
                        workspace: {
                            catalog: 'xperts',
                            scopeId: 'xpert-1',
                            relativePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                            fileUrl: 'https://files.example/files/wechat/contract.docx',
                            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            size: 4
                        }
                    }
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).understandFile({
            tenantId: 'tenant-1',
            userId: 'user-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
            originalName: 'contract.docx',
            mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            size: 4,
            fileUrl: 'https://files.example/files/wechat/contract.docx',
            purpose: 'chat_attachment',
            parseMode: 'auto'
        })

        expect(result).toEqual(
            expect.objectContaining({
                id: 'file-asset-1',
                fileId: 'file-asset-1',
                fileAssetId: 'file-asset-1',
                filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                workspacePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                originalName: 'contract.docx',
                mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                size: 4,
                catalog: 'xperts',
                scopeId: 'xpert-1',
                status: 'parsing',
                parseStatus: 'parsing'
            })
        )
        expect(result).not.toHaveProperty('storageFileId')
        const command = commandBus.execute.mock.calls.find(
            ([command]) => command instanceof CreateWorkspaceFileAssetCommand
        )![0] as CreateWorkspaceFileAssetCommand
        expect(command.input).toEqual(
            expect.objectContaining({
                catalog: 'xperts',
                xpertId: 'xpert-1',
                isolateByUser: false,
                filePath: 'files/wechat/integration-1/uuid-1/msg-1/contract.docx',
                originalName: 'contract.docx'
            })
        )
    })

    it('reads and deletes raw workspace file buffers', async () => {
        const { volumeRoot, service, volumeClient, commandBus } = fixture()
        const relativePath = 'files/docx-editor/documents/doc-1/versions/v1-abcd1234.docx'
        mkdirSync(join(volumeRoot, 'files/docx-editor/documents/doc-1/versions'), { recursive: true })
        writeFileSync(join(volumeRoot, relativePath), Buffer.from([0x50, 0x4b, 0x03, 0x04]))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1',
            catalog: 'xperts',
            scopeId: 'xpert-1',
            isolateByUser: false
        })
        const files = runtime.capabilities!.require(WorkspaceFilesRuntimeCapability)
        const result = await files.readBuffer({
            tenantId: 'tenant-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: relativePath
        })

        expect(result?.buffer).toEqual(Buffer.from([0x50, 0x4b, 0x03, 0x04]))
        expect(volumeClient.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                catalog: 'xperts',
                xpertId: 'xpert-1',
                isolateByUser: false
            })
        )

        await files.deleteFile({
            tenantId: 'tenant-1',
            catalog: 'xperts',
            xpertId: 'xpert-1',
            isolateByUser: false,
            filePath: relativePath
        })

        expect(existsSync(join(volumeRoot, relativePath))).toBe(false)
        expect(commandBus.execute).toHaveBeenNthCalledWith(
            1,
            new ResolveAssistantFileAccessCommand('xpert-1', 'read', 'runtime')
        )
        expect(commandBus.execute).toHaveBeenNthCalledWith(
            2,
            new ResolveAssistantFileAccessCommand('xpert-1', 'delete', 'runtime')
        )
    })

    it('resolves sandbox workspace paths through scoped runtime workspace files', async () => {
        const { volumeRoot, service, volumeClient } = fixture()
        mkdirSync(join(volumeRoot, 'reports'), { recursive: true })
        writeFileSync(join(volumeRoot, 'reports/a.docx'), Buffer.from('docx'))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const result = await runtime.capabilities
            ?.require(WorkspaceFilesRuntimeCapability)
            .readRuntimeBuffer('/workspace/reports/a.docx')

        expect(result?.buffer).toEqual(Buffer.from('docx'))
        expect(result?.filePath).toBe('reports/a.docx')
        expect(result?.workspacePath).toBe('/workspace/reports/a.docx')
        expect(result?.reference).toEqual(
            expect.objectContaining({
                source: 'platform.workspace.files',
                filePath: 'reports/a.docx',
                workspacePath: '/workspace/reports/a.docx',
                catalog: 'projects',
                scopeId: 'project-1',
                projectId: 'project-1'
            })
        )
        expect(volumeClient.resolve).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                catalog: 'projects',
                projectId: 'project-1',
                userId: 'user-1'
            })
        )
    })

    it('uses the xpert scope for relative runtime workspace paths when no project is active', async () => {
        const { volumeRoot, service, commandBus } = fixture()
        writeFileSync(join(volumeRoot, 'summary.txt'), Buffer.from('summary'))

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            xpertId: 'xpert-1'
        })
        const result = await runtime.capabilities
            ?.require(WorkspaceFilesRuntimeCapability)
            .readRuntimeBuffer('summary.txt')

        expect(result?.buffer.toString()).toBe('summary')
        expect(commandBus.execute).toHaveBeenCalledWith(
            new ResolveAssistantFileAccessCommand('xpert-1', 'read', 'runtime')
        )
        expect(result?.reference).toEqual(
            expect.objectContaining({
                catalog: 'xperts',
                scopeId: 'xpert-1',
                xpertId: 'xpert-1',
                isolateByUser: false
            })
        )
    })

    it('rejects unsafe runtime workspace paths before volume access', async () => {
        const { service, volumeClient } = fixture()
        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const files = runtime.capabilities!.require(WorkspaceFilesRuntimeCapability)

        await expect(files.resolveRuntimeReference('../secret.txt')).rejects.toThrow('invalid workspace file path')
        await expect(files.resolveRuntimeReference('/workspace')).rejects.toThrow(
            'workspace file path must point to a file below the workspace root'
        )
        await expect(files.resolveRuntimeReference('/etc/passwd')).rejects.toThrow(
            'absolute workspace file path must be inside the runtime workspace root'
        )
        expect(volumeClient.resolve).not.toHaveBeenCalled()
    })

    it('writes runtime workspace buffers with inferred scope and returns a portable reference', async () => {
        const { commandBus, service } = fixture()
        commandBus.execute.mockImplementation(async (command: unknown) => {
            if (command instanceof UploadFileCommand) {
                return {
                    status: 'success',
                    destinations: [
                        {
                            kind: 'volume',
                            status: 'success',
                            path: 'exports/report.txt',
                            url: 'https://files.example/exports/report.txt',
                            metadata: {
                                fileUrl: 'https://files.example/exports/report.txt'
                            }
                        }
                    ]
                }
            }

            throw new Error(`Unexpected command: ${command?.constructor?.name}`)
        })

        const runtime = service.createScopedApi({
            tenantId: 'tenant-1',
            userId: 'user-1',
            projectId: 'project-1',
            workspaceRoot: '/workspace'
        })
        const result = await runtime.capabilities?.require(WorkspaceFilesRuntimeCapability).writeRuntimeBuffer({
            path: '/workspace/exports/report.txt',
            originalName: 'report.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('report')
        })

        expect(result?.reference).toEqual(
            expect.objectContaining({
                source: 'platform.workspace.files',
                filePath: 'exports/report.txt',
                workspacePath: '/workspace/exports/report.txt',
                catalog: 'projects',
                projectId: 'project-1'
            })
        )
        const command = commandBus.execute.mock.calls[0][0] as UploadFileCommand
        expect(command.input.targets[0]).toEqual(
            expect.objectContaining({
                catalog: 'projects',
                projectId: 'project-1',
                folder: 'exports',
                fileName: 'report.txt'
            })
        )
    })

    it('resolves file asset references through the runtime facade', async () => {
        const { queryBus, service } = fixture()
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ResolveAuthorizedFileAssetQuery) {
                return {
                    asset: {
                        id: 'file-asset-1',
                        storageFileId: 'storage-1',
                        originalName: '合同.pdf',
                        mimeType: 'application/pdf',
                        size: 1024
                    },
                    storageFile: {
                        id: 'storage-1',
                        file: 'files/tenant-1/contract.pdf',
                        fileUrl: 'https://files.example/contract.pdf',
                        originalName: '合同.pdf',
                        mimetype: 'application/pdf',
                        size: 1024
                    }
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const file = await service
            .createScopedApi({ conversationId: 'conversation-1' })
            .capabilities?.require(FileRuntimeCapability)
            .resolveFile({
                fileAssetId: 'file-asset-1',
                storageFileId: 'storage-1',
                url: 'https://attacker.example/forged.pdf'
            })

        expect(file).toEqual(
            expect.objectContaining({
                id: 'file-asset-1',
                fileId: 'file-asset-1',
                fileAssetId: 'file-asset-1',
                storageFileId: 'storage-1',
                name: '合同.pdf',
                mimeType: 'application/pdf',
                url: 'https://files.example/contract.pdf',
                previewUrl: 'https://files.example/contract.pdf'
            })
        )
        expect(queryBus.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: {
                    locator: { fileAssetId: 'file-asset-1', storageFileId: 'storage-1' },
                    authority: { kind: 'conversation', conversationId: 'conversation-1' },
                    operation: 'read'
                }
            })
        )
    })

    it('resolves legacy storage references only through the owner-authorized fallback', async () => {
        const { queryBus, service } = fixture()
        queryBus.execute.mockImplementation(async (query: unknown) => {
            if (query instanceof ResolveAuthorizedFileAssetQuery) {
                throw new ForbiddenException()
            }
            if (query instanceof GetOwnedStorageFileQuery) {
                return {
                    id: 'storage-legacy-1',
                    file: 'files/tenant-1/legacy.pdf',
                    fileUrl: 'https://files.example/legacy.pdf',
                    originalName: 'legacy.pdf',
                    mimetype: 'application/pdf',
                    size: 256
                }
            }

            throw new Error(`Unexpected query: ${query?.constructor?.name}`)
        })

        const file = await service
            .createScopedApi({ conversationId: 'conversation-1' })
            .capabilities?.require(FileRuntimeCapability)
            .resolveFile({
                storageFileId: 'storage-legacy-1',
                url: 'https://attacker.example/forged.pdf'
            })

        expect(file).toEqual(
            expect.objectContaining({
                id: 'storage-legacy-1',
                storageFileId: 'storage-legacy-1',
                name: 'legacy.pdf',
                mimeType: 'application/pdf',
                url: 'https://files.example/legacy.pdf',
                previewUrl: 'https://files.example/legacy.pdf'
            })
        )
        expect(queryBus.execute).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({ storageFileId: 'storage-legacy-1' })
        )
    })
})
