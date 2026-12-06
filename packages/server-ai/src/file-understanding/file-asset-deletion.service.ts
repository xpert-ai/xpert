import { ForbiddenException, Injectable } from '@nestjs/common'
import { t } from 'i18next'
import { XpertProjectAccessService } from '../xpert-project/services/project-access.service'
import { InjectRepository } from '@nestjs/typeorm'
import { FileStorage, StorageFileService } from '@xpert-ai/server-core'
import fsPromises from 'node:fs/promises'
import path from 'node:path'
import { Repository } from 'typeorm'
import { readPageImageStorageKey } from './domain/page-image-artifact'
import { ConversationFileLink, FileArtifact, FileAsset, FileChunk, FileCitationAnchor, FileEmbedding } from './entities'
import { FileUnderstandingVectorService } from './file-understanding-vector.service'
import { FileAssetAccessService } from './file-asset-access.service'
import { FileAssetMutationLocks, type FileAssetMutationLease } from './file-asset-mutation-locks'
import { normalizeRelativePath } from '../shared/file-upload-targets/utils'

@Injectable()
export class FileAssetDeletionService {
    constructor(
        @InjectRepository(FileAsset)
        private readonly fileAssetRepository: Repository<FileAsset>,
        @InjectRepository(FileArtifact)
        private readonly fileArtifactRepository: Repository<FileArtifact>,
        @InjectRepository(FileChunk)
        private readonly fileChunkRepository: Repository<FileChunk>,
        @InjectRepository(FileCitationAnchor)
        private readonly fileCitationAnchorRepository: Repository<FileCitationAnchor>,
        @InjectRepository(FileEmbedding)
        private readonly fileEmbeddingRepository: Repository<FileEmbedding>,
        @InjectRepository(ConversationFileLink)
        private readonly conversationFileLinkRepository: Repository<ConversationFileLink>,
        private readonly storageFileService: StorageFileService,
        private readonly fileVectorService: FileUnderstandingVectorService,
        private readonly fileAssetAccessService: FileAssetAccessService,
        private readonly projectAccessService: XpertProjectAccessService,
        private readonly mutations: FileAssetMutationLocks
    ) {}

    async delete(fileAssetId: string): Promise<void> {
        const { asset } = await this.fileAssetAccessService.resolve({
            locator: { fileAssetId },
            authority: { kind: 'current-owner' },
            operation: 'delete'
        })
        await this.mutations.run(fileAssetId, (lease) => this.cleanup(asset, lease))
    }

    /** Dedicated project lifecycle entry; never trusts the supplied project ID as authority. */
    async purgeProjectFile(fileAssetId: string, projectId: string): Promise<void> {
        const { project } = await this.projectAccessService.assertCanPurge(projectId)
        const { asset } = await this.fileAssetAccessService.resolve({
            locator: { fileAssetId },
            authority: { kind: 'current-owner' },
            operation: 'read'
        })
        if (asset.projectId !== project.id || asset.tenantId !== project.tenantId) {
            throw new ForbiddenException(
                t('server-ai:Error.ProjectPurgeFileMismatch', {
                    defaultValue: 'File does not belong to the Project being permanently deleted.'
                })
            )
        }
        await this.mutations.run(fileAssetId, (lease) => this.cleanup(asset, lease, 'purge'))
    }

    private async cleanup(
        asset: FileAsset,
        lease: FileAssetMutationLease,
        mode: 'ordinary' | 'purge' = 'ordinary'
    ): Promise<void> {
        const fileAssetId = asset.id
        const pageImageStorageKeys = await this.listPageImageStorageKeys(fileAssetId)
        const storageProvider =
            mode === 'purge' && asset.storageFileId
                ? (await this.storageFileService.findOne(asset.storageFileId))?.storageProvider
                : await this.resolveStorageProvider(asset)

        await lease.assertActive()
        // Keep keys and vector IDs until external deletion succeeds, so a retry can find the remaining objects.
        if (mode === 'purge') {
            await this.deletePageImageStorageKeys(storageProvider, pageImageStorageKeys, mode)
            await this.deleteDerivedRootIfLocal(storageProvider, asset)
        }
        await this.fileVectorService.deleteFileVectors(fileAssetId, asset, mode === 'purge' ? 'throw' : 'warn')
        await lease.assertActive()
        await this.fileCitationAnchorRepository.delete({ fileAssetId: fileAssetId })
        await this.fileEmbeddingRepository.delete({ fileAssetId: fileAssetId })
        await this.fileChunkRepository.delete({ fileAssetId: fileAssetId })
        await this.fileArtifactRepository.delete({ fileAssetId: fileAssetId })
        await this.conversationFileLinkRepository.delete({ fileAssetId: fileAssetId })
        await this.fileAssetRepository.delete({ id: fileAssetId })

        if (mode === 'ordinary') {
            await this.deletePageImageStorageKeys(storageProvider, pageImageStorageKeys, mode)
            await this.deleteDerivedRootIfLocal(storageProvider, asset).catch(() => undefined)
        }
    }

    private async listPageImageStorageKeys(fileAssetId: string) {
        const artifacts = await this.fileArtifactRepository.find({
            where: {
                fileAssetId,
                kind: 'page_image'
            },
            select: {
                metadata: true
            }
        })
        return artifacts
            .map((artifact) => readPageImageStorageKey(artifact.metadata))
            .filter((value): value is string => Boolean(value))
    }

    private async resolveStorageProvider(asset: FileAsset | null) {
        if (!asset?.storageFileId) {
            return undefined
        }
        return await this.storageFileService
            .findOne(asset.storageFileId)
            .then((storageFile) => storageFile?.storageProvider)
            .catch(() => undefined)
    }

    private async deletePageImageStorageKeys(
        storageProvider: string | undefined,
        storageKeys: string[],
        mode: 'ordinary' | 'purge'
    ) {
        if (!storageKeys.length) {
            return
        }
        const provider = new FileStorage().getProvider(storageProvider)
        for (const key of storageKeys) {
            try {
                await provider.deleteFile(key)
            } catch (error) {
                if (mode === 'purge' && !(error instanceof Error && 'code' in error && error.code === 'ENOENT'))
                    throw error
            }
        }
    }

    private async deleteDerivedRootIfLocal(storageProvider: string | undefined, asset: FileAsset | null) {
        if (!asset?.tenantId) {
            return
        }
        const provider = new FileStorage().getProvider(storageProvider)
        const derivedRoot = normalizeRelativePath('contexts', asset.tenantId, 'file-understanding', asset.id)
        const fullPath = provider.path(derivedRoot)
        if (!fullPath || !path.isAbsolute(fullPath)) {
            return
        }
        await fsPromises.rm(fullPath, { recursive: true, force: true })
    }
}
