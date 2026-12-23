import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { Inject, Injectable } from '@nestjs/common'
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
        @Inject(KnowledgeUploadSessionsService) readonly uploads: KnowledgeUploadSessionsApi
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
        return this.commandBus.execute(new GetKnowledgebaseDocumentStatusCommand(input))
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
