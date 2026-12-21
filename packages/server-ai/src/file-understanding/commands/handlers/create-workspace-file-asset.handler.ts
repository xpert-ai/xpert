import { BadRequestException, ForbiddenException, Inject } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { needsFileContentTypeCheck, normalizeFileMimeType, RequestContext } from '@xpert-ai/server-core'
import type { WorkspaceFileCatalog, WorkspaceUnderstandFileInput } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import mime from 'mime-types'
import path from 'node:path'
import { Repository } from 'typeorm'
import { ConversationFileLink, FileAsset } from '../../entities'
import type { FileAssetPurpose, FileParseMode } from '../../domain/types'
import {
    isWorkspaceFileCatalog,
    resolveWorkspaceFileCatalog,
    resolveWorkspaceVolumeScope,
    type WorkspaceVolumeScopeResolution
} from '../../domain/workspace-file'
import { VOLUME_CLIENT, VolumeClient, VolumeHandle } from '../../../shared/volume'
import { CreateWorkspaceFileAssetCommand } from '../create-workspace-file-asset.command'
import { EnqueueFileParseCommand } from '../enqueue-file-parse.command'
import { FileAssetAccessService } from '../../file-asset-access.service'

@CommandHandler(CreateWorkspaceFileAssetCommand)
export class CreateWorkspaceFileAssetHandler implements ICommandHandler<CreateWorkspaceFileAssetCommand> {
    constructor(
        @InjectRepository(FileAsset)
        private readonly fileAssetRepository: Repository<FileAsset>,
        @InjectRepository(ConversationFileLink)
        private readonly conversationFileLinkRepository: Repository<ConversationFileLink>,
        @Inject(VOLUME_CLIENT)
        private readonly volumeClient: VolumeClient,
        private readonly commandBus: CommandBus,
        private readonly fileAssetAccessService: FileAssetAccessService
    ) {}

    async execute(command: CreateWorkspaceFileAssetCommand) {
        const actorTenantId = RequestContext.currentTenantId()
        const actorUserId = RequestContext.currentUserId()
        if (
            !actorTenantId ||
            !actorUserId ||
            (command.input.tenantId && command.input.tenantId !== actorTenantId) ||
            (command.input.userId && command.input.userId !== actorUserId)
        ) {
            throw new ForbiddenException()
        }
        const conversation =
            command.input.conversationId || command.input.threadId
                ? await this.fileAssetAccessService.assertConversationAccess(
                      {
                          kind: 'conversation',
                          conversationId: command.input.conversationId,
                          threadId: command.input.threadId
                      },
                      'attach'
                  )
                : null
        if (conversation) {
            await this.fileAssetAccessService.assertConversationInputScope(conversation, command.input)
            await this.fileAssetAccessService.assertCanCreateConversationAsset(conversation, 'understand')
        } else if (command.input.catalog !== 'workspaces') {
            await this.fileAssetAccessService.assertUnderstandingScope({
                projectId: command.input.projectId,
                xpertId: command.input.xpertId
            })
        }
        const input: WorkspaceUnderstandFileInput = {
            ...command.input,
            tenantId: actorTenantId,
            userId: actorUserId,
            conversationId: conversation?.id ?? command.input.conversationId,
            threadId: conversation?.threadId ?? command.input.threadId,
            projectId:
                command.input.catalog === 'workspaces'
                    ? undefined
                    : (conversation?.projectId ?? command.input.projectId),
            xpertId:
                command.input.catalog === 'workspaces' ? undefined : (conversation?.xpertId ?? command.input.xpertId)
        }
        if (input.catalog === 'workspaces') {
            const scope = await this.fileAssetAccessService.assertSharedWorkspace(command.input)
            input.workspaceId = scope.workspaceId
            input.organizationId = scope.organizationId
            input.scopeId = scope.workspaceId
        }
        const filePath = normalizeWorkspaceFilePath(input.filePath)
        const originalName = normalizeOptionalString(input.originalName) ?? path.posix.basename(filePath)
        const detectedMimeType = mime.lookup(originalName)
        let mimeType =
            normalizeOptionalString(input.mimeType) ?? (detectedMimeType ? String(detectedMimeType) : undefined)
        const { volumeScope, catalog, scopeId } = this.resolveVolumeScope(input)
        const volume = await this.volumeClient.resolve(volumeScope).ensureRoot()
        const openedFile = await VolumeHandle.openFileSnapshot(volume.serverRoot, filePath, {
            boundaryRoot: volume.serverRoot
        }).catch(() => null)
        if (!openedFile) {
            throw workspaceFileNotFound(filePath)
        }
        const stat = openedFile.fileStat
        try {
            if (!stat.isFile()) {
                throw workspaceFileNotFound(filePath)
            }
            if (needsFileContentTypeCheck(mimeType)) {
                mimeType = normalizeFileMimeType(await openedFile.fileHandle.readFile(), mimeType)
            }
        } finally {
            await openedFile.fileHandle.close()
        }

        const size = typeof input.size === 'number' && Number.isFinite(input.size) ? input.size : stat.size
        const purpose = resolvePurpose(input.purpose)
        const parseMode = resolveParseMode(input.parseMode)
        const tenantId = actorTenantId
        const organizationId =
            catalog === 'workspaces'
                ? volumeScope.organizationId
                : (conversation?.organizationId ?? RequestContext.getOrganizationId())
        const userId = actorUserId
        const fileUrl =
            catalog === 'workspaces'
                ? undefined
                : (normalizeOptionalString(input.fileUrl) ??
                  normalizeOptionalString(input.url) ??
                  volume.publicUrl(filePath))
        const workspacePath = filePath
        const metadata = buildWorkspaceFileAssetMetadata(input, {
            catalog,
            scopeId,
            isolateByUser: volumeScope.catalog === 'xperts' ? (volumeScope.isolateByUser ?? false) : undefined,
            filePath,
            workspacePath,
            fileUrl,
            mimeType,
            size
        })

        const fileAsset = await this.fileAssetRepository.save(
            this.fileAssetRepository.create({
                tenantId,
                organizationId,
                userId,
                conversationId: normalizeOptionalString(input.conversationId),
                threadId: normalizeOptionalString(input.threadId),
                projectId: normalizeOptionalString(input.projectId),
                xpertId: normalizeOptionalString(input.xpertId),
                originalName,
                fileName: filePath,
                mimeType,
                size,
                purpose,
                parseMode,
                status: 'uploaded',
                capabilities: ['preview', 'workspace'],
                workspacePath,
                metadata
            })
        )

        if (fileAsset.conversationId) {
            await this.conversationFileLinkRepository.save(
                this.conversationFileLinkRepository.create({
                    tenantId,
                    organizationId,
                    conversationId: fileAsset.conversationId,
                    fileAssetId: fileAsset.id,
                    threadId: fileAsset.threadId,
                    metadata
                })
            )
        }

        if (parseMode === 'none') {
            fileAsset.status = 'ready'
            return await this.fileAssetRepository.save(fileAsset)
        }

        return await this.commandBus.execute<EnqueueFileParseCommand, FileAsset>(
            new EnqueueFileParseCommand(fileAsset.id, {
                runInline: shouldRunParseInline(input, parseMode, size)
            })
        )
    }

    private resolveVolumeScope(input: WorkspaceUnderstandFileInput): WorkspaceVolumeScopeResolution {
        const tenantId = normalizeOptionalString(input.tenantId) ?? RequestContext.currentTenantId()
        if (!tenantId) {
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFileTenantRequired', {
                    defaultValue: 'Tenant context is required for workspace file understanding'
                })
            )
        }
        const userId = normalizeOptionalString(input.userId) ?? RequestContext.currentUserId()
        const catalog = normalizeOptionalString(input.catalog)
        if (catalog && !isWorkspaceFileCatalog(catalog)) {
            throw new BadRequestException(
                t('server-ai:Error.WorkspaceFileCatalogUnsupported', {
                    catalog,
                    defaultValue: 'Unsupported workspace file catalog: {{catalog}}'
                })
            )
        }

        const resolved = resolveWorkspaceVolumeScope(input, { tenantId, userId, defaultCatalog: 'users' })
        if (!resolved) {
            throw new BadRequestException(resolveWorkspaceVolumeScopeError(input, 'users'))
        }
        return resolved
    }
}

function buildWorkspaceFileAssetMetadata(
    input: WorkspaceUnderstandFileInput,
    workspace: {
        catalog: WorkspaceFileCatalog
        scopeId?: string
        isolateByUser?: boolean
        filePath: string
        workspacePath: string
        fileUrl?: string
        mimeType?: string
        size?: number
    }
) {
    return compactRecord({
        ...(input.metadata ?? {}),
        workspace: compactRecord({
            source: 'platform.workspace.files',
            catalog: workspace.catalog,
            scopeId: workspace.scopeId,
            isolateByUser: workspace.isolateByUser,
            relativePath: workspace.filePath,
            workspacePath: workspace.workspacePath,
            fileUrl: workspace.fileUrl,
            mimeType: workspace.mimeType,
            size: workspace.size,
            projectedAt: new Date().toISOString()
        })
    })
}

function resolvePurpose(value: unknown): FileAssetPurpose {
    return value === 'workspace' || value === 'knowledge' || value === 'chat_attachment' ? value : 'chat_attachment'
}

function resolveParseMode(value: unknown): FileParseMode {
    return value === 'fast' || value === 'deep' || value === 'none' || value === 'auto' ? value : 'auto'
}

function shouldRunParseInline(input: WorkspaceUnderstandFileInput, parseMode: FileParseMode, size: number) {
    if (typeof input.runInline === 'boolean') {
        return input.runInline
    }
    if (parseMode === 'fast') {
        return true
    }
    if (parseMode === 'deep') {
        return false
    }
    return size <= 2_000_000
}

function normalizeWorkspaceFilePath(value: unknown) {
    const raw = normalizeOptionalString(value)
    if (!raw) {
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFilePathRequired', {
                defaultValue: 'File path is required for workspace file understanding'
            })
        )
    }
    const normalized = path.posix.normalize(raw.replace(/\\/g, '/')).replace(/^\/+/, '')
    if (!normalized || normalized === '.' || normalized.startsWith('../') || normalized === '..') {
        throw new BadRequestException(
            t('server-ai:Error.WorkspaceFilePathInvalid', { defaultValue: 'Invalid workspace file path' })
        )
    }
    return normalized
}

function normalizeOptionalString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function resolveWorkspaceVolumeScopeError(input: WorkspaceUnderstandFileInput, defaultCatalog?: WorkspaceFileCatalog) {
    const catalog = resolveWorkspaceFileCatalog(input, { defaultCatalog })
    switch (catalog) {
        case 'projects':
            return t('server-ai:Error.WorkspaceFileProjectRequired', {
                defaultValue: 'projectId is required for Project workspace file understanding'
            })
        case 'xperts':
            return t('server-ai:Error.WorkspaceFileXpertRequired', {
                defaultValue: 'xpertId is required for Xpert workspace file understanding'
            })
        case 'user-xperts':
            return t('server-ai:Error.WorkspaceFileUserXpertRequired', {
                defaultValue: 'userId and xpertId are required for user-isolated Xpert workspace file understanding'
            })
        case 'users':
            return t('server-ai:Error.WorkspaceFileUserRequired', {
                defaultValue: 'userId is required for user workspace file understanding'
            })
        case 'knowledges':
            return t('server-ai:Error.WorkspaceFileKnowledgeRequired', {
                defaultValue: 'knowledgeId is required for knowledge workspace file understanding'
            })
        case 'skills':
            return t('server-ai:Error.WorkspaceFileSkillRootRequired', {
                defaultValue: 'rootId is required for skill workspace file understanding'
            })
        default:
            return t('server-ai:Error.WorkspaceFileScopeRequired', {
                defaultValue: 'Workspace file understanding scope is required'
            })
    }
}

function workspaceFileNotFound(filePath: string) {
    return new BadRequestException(
        t('server-ai:Error.WorkspaceFileNotFound', {
            filePath,
            defaultValue: 'Workspace file "{{filePath}}" was not found'
        })
    )
}

function compactRecord<T extends Record<string, unknown>>(record: T): T {
    return Object.fromEntries(Object.entries(record).filter(([, value]) => value !== undefined && value !== null)) as T
}
