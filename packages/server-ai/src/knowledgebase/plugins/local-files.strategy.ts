import { builtinIcon } from '../../shared/icons/builtin-icons'
import { Document } from '@langchain/core/documents'
import {
    classificateDocumentCategory,
    DocumentSourceProviderCategoryEnum,
    I18nObject,
    IDocumentSourceProvider,
    IStorageFile,
    STATE_VARIABLE_HUMAN,
    TChatRequestHuman
} from '@xpert-ai/contracts'
import { BadRequestException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DocumentSourceStrategy, IDocumentSourceStrategy } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { GetOwnedStorageFileQuery } from '../../file-understanding/queries/get-owned-storage-file.query'

interface LocalFileConfig {
    fileExtensions: string[]
    [STATE_VARIABLE_HUMAN]: TChatRequestHuman
}

type LocalFileReference = NonNullable<TChatRequestHuman['files']>[number]

@DocumentSourceStrategy('local-file')
@Injectable()
export class LocalFileStrategy implements IDocumentSourceStrategy<LocalFileConfig> {
    readonly permissions = []
    readonly meta: IDocumentSourceProvider = {
        name: 'local-file',
        category: DocumentSourceProviderCategoryEnum.LocalFile,
        label: {
            en_US: 'Local File',
            zh_Hans: '本地文件'
        } as I18nObject,
        configSchema: {
            type: 'object',
            properties: {
                fileExtensions: {
                    type: 'array',
                    title: {
                        en_US: `File Extensions`,
                        zh_Hans: '文件扩展名'
                    } as I18nObject,
                    description: {
                        en_US: `Specify the file extensions to be loaded from local files.`,
                        zh_Hans: '指定要从本地文件加载的文件扩展名。'
                    },
                    enum: [
                        'txt',
                        'markdown',
                        'mdx',
                        'pdf',
                        'html',
                        'xlsx',
                        'properties',
                        'docx',
                        'csv',
                        'pptx',
                        'xml',
                        'epub',
                        'pptx',
                        'md',
                        'json',
                        'yaml',
                        'yml',
                        'png',
                        'jpg',
                        'jpeg',
                        'gif'
                    ]
                }
            },
            required: []
        },
        icon: {
            type: 'svg',
            value: builtinIcon('upload')
        }
    }

    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {}

    async validateConfig(config: LocalFileConfig): Promise<void> {
        //
    }

    async test(config: LocalFileConfig) {
        //
    }

    async loadDocuments(config: LocalFileConfig): Promise<Document[]> {
        const human = config[STATE_VARIABLE_HUMAN]
        if (human?.files) {
            const storageFileIds = human.files.map(resolveLegacyStorageFileId)
            const storageFiles = await Promise.all(
                storageFileIds.map((storageFileId) =>
                    this.queryBus.execute<GetOwnedStorageFileQuery, IStorageFile>(
                        new GetOwnedStorageFileQuery(storageFileId)
                    )
                )
            )
            // const fileProvider = new FileStorage().getProvider()
            return storageFiles.map((file) => {
                return new Document({
                    pageContent: '',
                    metadata: {
                        source: 'file-system',
                        filePath: file.file,
                        fileUrl: file.fileUrl,
                        size: file.size,
                        originalName: file.originalName,
                        mimeType: file.mimetype,
                        category: classificateDocumentCategory({
                            type: file.originalName.split('.').pop().toLowerCase()
                        })
                    }
                })
            })
        }

        return []
    }
}

function resolveLegacyStorageFileId(file: LocalFileReference): string {
    if ('storageFileId' in file && typeof file.storageFileId === 'string' && file.storageFileId.trim()) {
        return file.storageFileId.trim()
    }
    if ('id' in file && typeof file.id === 'string' && file.id.trim()) {
        return file.id.trim()
    }
    throw new BadRequestException(
        t('server-ai:Error.LocalFileStorageIdRequired', {
            defaultValue: 'A StorageFile id is required for the local-file source'
        })
    )
}
