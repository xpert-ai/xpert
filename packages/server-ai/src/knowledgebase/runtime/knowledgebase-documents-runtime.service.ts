import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { ForbiddenException, forwardRef, Inject, Injectable, Optional } from '@nestjs/common'
import { pluginCallers, requirePluginCallers, ViewOperations } from '@xpert-ai/server-core'
import { In, IsNull } from 'typeorm'
import { KnowledgeDocumentService } from '../../knowledge-document/document.service'
import { projectViewRead } from '../../xpert-project/services/project-view-read-access'
import { CommandBus } from '@nestjs/cqrs'
import {
    KnowledgebaseDocumentsRuntimeCapability,
    type KnowledgebaseDocumentsApi,
    type KnowledgeUploadSessionsApi,
    KnowledgebaseProcessingOptionsInput,
    KnowledgebaseProcessingOptionsResult,
    KnowledgebaseCreateDocumentsInput,
    KnowledgebaseCreateDocumentsResult,
    KnowledgebaseCreateFolderInput,
    KnowledgebaseCreateFolderResult,
    KnowledgebaseDeleteDocumentsInput,
    KnowledgebaseDeleteDocumentsResult,
    KnowledgebaseDocumentStatusInput,
    KnowledgebaseDocumentStatusResult,
    KnowledgebaseImportArchiveInput,
    KnowledgebaseImportArchiveResult,
    KnowledgebaseListDocumentsInput,
    KnowledgebaseListDocumentsResult,
    KnowledgebaseMoveDocumentInput,
    KnowledgebaseMoveDocumentResult,
    KnowledgebaseReadImageInput,
    KnowledgebaseReadTextInput,
    KnowledgebaseReadTextResult,
    KnowledgebaseReadSourceInput,
    KnowledgebaseReadSourceResult,
    KnowledgebaseReadImageResult,
    KnowledgebaseReprocessDocumentsInput,
    KnowledgebaseStartProcessingInput,
    KnowledgebaseUploadFileInput,
    KnowledgebaseUploadedFile
} from '@xpert-ai/plugin-sdk'
import {
    GetKnowledgebaseProcessingOptionsCommand,
    CreateKnowledgebaseFolderCommand,
    CreateKnowledgebaseDocumentsCommand,
    DeleteKnowledgebaseDocumentsCommand,
    GetKnowledgebaseDocumentStatusCommand,
    ImportKnowledgebaseArchiveCommand,
    ListKnowledgebaseDocumentsCommand,
    MoveKnowledgebaseDocumentCommand,
    ReadKnowledgebaseDocumentImageCommand,
    ReadKnowledgebaseDocumentTextCommand,
    ReadKnowledgebaseDocumentSourceCommand,
    ReprocessKnowledgebaseDocumentsCommand,
    StartKnowledgebaseDocumentsProcessingCommand,
    UploadKnowledgebaseDocumentFileCommand
} from '../commands'
import { RuntimeCapabilityProvider } from '../../shared/runtime/runtime-capability-provider.decorator'
import { KnowledgeUploadSessionsService } from './knowledge-upload-sessions.service'

const CapabilityMethod = capabilityMethodFor(KnowledgebaseDocumentsRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(KnowledgebaseDocumentsRuntimeCapability)
export class KnowledgebaseDocumentsRuntimeService implements KnowledgebaseDocumentsApi {
    constructor(
        private readonly commandBus: CommandBus,
        @Inject(KnowledgeUploadSessionsService) readonly uploads: KnowledgeUploadSessionsApi,
        @Optional()
        @Inject(forwardRef(() => KnowledgeDocumentService))
        private readonly documents?: KnowledgeDocumentService
    ) {}

    @CapabilityMethod({ access: 'read' })
    async getProcessingOptions(
        input: KnowledgebaseProcessingOptionsInput
    ): Promise<KnowledgebaseProcessingOptionsResult> {
        return this.commandBus.execute(new GetKnowledgebaseProcessingOptionsCommand(input))
    }

    @CapabilityMethod({ access: 'write', resource: ['write'] })
    async uploadFile(input: KnowledgebaseUploadFileInput): Promise<KnowledgebaseUploadedFile> {
        return this.commandBus.execute(new UploadKnowledgebaseDocumentFileCommand(input))
    }

    @CapabilityMethod({ access: 'read' })
    async listDocuments(input: KnowledgebaseListDocumentsInput): Promise<KnowledgebaseListDocumentsResult> {
        return this.commandBus.execute(new ListKnowledgebaseDocumentsCommand(input))
    }

    @CapabilityMethod({ access: 'write' })
    async createFolder(input: KnowledgebaseCreateFolderInput): Promise<KnowledgebaseCreateFolderResult> {
        return this.commandBus.execute(new CreateKnowledgebaseFolderCommand(input))
    }

    @CapabilityMethod({ access: 'write' })
    async moveDocument(input: KnowledgebaseMoveDocumentInput): Promise<KnowledgebaseMoveDocumentResult> {
        return this.commandBus.execute(new MoveKnowledgebaseDocumentCommand(input))
    }

    @CapabilityMethod({ access: 'write' })
    async importArchive(input: KnowledgebaseImportArchiveInput): Promise<KnowledgebaseImportArchiveResult> {
        return this.commandBus.execute(new ImportKnowledgebaseArchiveCommand(input))
    }

    @CapabilityMethod({ access: 'write', resource: ['write'] })
    async createDocuments(input: KnowledgebaseCreateDocumentsInput): Promise<KnowledgebaseCreateDocumentsResult> {
        return this.commandBus.execute(new CreateKnowledgebaseDocumentsCommand(input))
    }

    @CapabilityMethod({ access: 'write', resource: ['write'] })
    async startProcessing(input: KnowledgebaseStartProcessingInput): Promise<KnowledgebaseDocumentStatusResult> {
        return this.commandBus.execute(new StartKnowledgebaseDocumentsProcessingCommand(input))
    }

    async reprocessDocuments(input: KnowledgebaseReprocessDocumentsInput): Promise<KnowledgebaseDocumentStatusResult> {
        return this.commandBus.execute(new ReprocessKnowledgebaseDocumentsCommand(input))
    }

    @CapabilityMethod({ access: 'read', resource: ['write'] })
    async getDocumentStatus(input: KnowledgebaseDocumentStatusInput): Promise<KnowledgebaseDocumentStatusResult> {
        if (pluginCallers()[0]?.view?.restricted) return this.projectDocumentStatus(input)
        return this.commandBus.execute(new GetKnowledgebaseDocumentStatusCommand(input))
    }

    // The published provider has already resolved these IDs from project-owned links. Do not grant
    // authoring workspace access or return source URLs, parser metadata or other documents.
    private async projectDocumentStatus(
        input: KnowledgebaseDocumentStatusInput
    ): Promise<KnowledgebaseDocumentStatusResult> {
        const chain = requirePluginCallers()
        const { view, tenantId, organizationId, userId } = chain[0]
        const projectId = view?.context.hostState?.publicProjectId
        const grant =
            typeof projectId === 'string' && view?.previewViewKey
                ? projectViewRead(projectId, view.previewViewKey)
                : null
        if (
            !this.documents ||
            !view ||
            chain.length !== 1 ||
            !view.restricted ||
            !grant?.assistantWorkspaceId ||
            !tenantId ||
            !organizationId ||
            grant.tenantId !== tenantId ||
            grant.organizationId !== organizationId ||
            grant.userId !== userId ||
            grant.assistantId !== view.context.hostId ||
            (view.operation !== 'file' && view.operation !== ViewOperations.ReadData) ||
            !input.knowledgebaseId ||
            !input.documentIds.length
        )
            throw new ForbiddenException()

        const file = view.operation === 'file'
        // Resource-backed libraries require their own policy and are never covered by a View preview.
        const knowledgebase = {
            workspaceId: grant.assistantWorkspaceId,
            tenantId,
            organizationId,
            resourceRef: IsNull()
        }
        const { items } = await this.documents.findAll({
            where: {
                tenantId,
                organizationId,
                id: In(input.documentIds),
                knowledgebaseId: input.knowledgebaseId,
                knowledgebase
            },
            select: {
                id: true,
                knowledgebaseId: true,
                version: true,
                name: true,
                folder: true,
                type: true,
                status: true,
                disabled: true,
                mimeType: true,
                size: true,
                chunkNum: true,
                progress: true,
                createdAt: true,
                updatedAt: true,
                contentHash: true,
                sourceHash: true,
                filePath: file
            }
        })
        const documents = items.filter((item) => !item.disabled && (!file || item.mimeType === 'application/pdf'))
        if (documents.length !== new Set(input.documentIds).size) throw new ForbiddenException()
        return {
            documents: documents.map((item) => ({
                id: item.id,
                knowledgebaseId: item.knowledgebaseId,
                version: item.version,
                name: item.name,
                folderPath: item.folder,
                type: item.type,
                status: item.status,
                mimeType: item.mimeType,
                size: item.size,
                chunkNum: item.chunkNum,
                progress: item.progress,
                createdAt: item.createdAt?.toISOString(),
                updatedAt: item.updatedAt?.toISOString(),
                contentHash: item.contentHash,
                sourceHash: item.sourceHash,
                ...(file && { filePath: item.filePath })
            }))
        }
    }

    @CapabilityMethod({ access: 'write', resource: ['write'] })
    async deleteDocuments(input: KnowledgebaseDeleteDocumentsInput): Promise<KnowledgebaseDeleteDocumentsResult> {
        return this.commandBus.execute(new DeleteKnowledgebaseDocumentsCommand(input))
    }

    @CapabilityMethod({ access: 'read' })
    async readText(input: KnowledgebaseReadTextInput): Promise<KnowledgebaseReadTextResult> {
        return this.commandBus.execute(new ReadKnowledgebaseDocumentTextCommand(input))
    }

    @CapabilityMethod({ access: 'read' })
    async readSource(input: KnowledgebaseReadSourceInput): Promise<KnowledgebaseReadSourceResult> {
        return this.commandBus.execute(new ReadKnowledgebaseDocumentSourceCommand(input))
    }

    @CapabilityMethod({ access: 'read' })
    async readImage(input: KnowledgebaseReadImageInput): Promise<KnowledgebaseReadImageResult> {
        return this.commandBus.execute(new ReadKnowledgebaseDocumentImageCommand(input))
    }
}
