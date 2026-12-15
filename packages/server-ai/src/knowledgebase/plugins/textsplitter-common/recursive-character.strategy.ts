import { builtinIcon } from '../../../shared/icons/builtin-icons'
import { validateChunkLimits, validateSeparators } from '../../../knowledge-document/parser-validation'
import { Document } from '@langchain/core/documents'
import { RecursiveCharacterTextSplitterParams } from '@langchain/textsplitters'
import { IconType, KnowledgeStructureEnum } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    ChunkMetadata,
    ITextSplitterStrategy,
    TextSplitterStrategy,
    type TextSplitterExecutionContext
} from '@xpert-ai/plugin-sdk'
import { v4 as uuid } from 'uuid'
import { RecursiveCharacter } from './types'
import { createLanguageTextSplitter } from './language-text-splitter'

@Injectable()
@TextSplitterStrategy(RecursiveCharacter)
export class RecursiveCharacterStrategy implements ITextSplitterStrategy<
    Partial<Omit<RecursiveCharacterTextSplitterParams, 'separators'>> & { separators?: string | string[] }
> {
    readonly structure = KnowledgeStructureEnum.General
    readonly meta = {
        name: RecursiveCharacter,
        supportsLanguageHint: true,
        label: {
            en_US: 'Recursive Character',
            zh_Hans: '递归字符'
        },
        description: {
            en_US: 'Splits a document into chunks by recursively splitting on characters.',
            zh_Hans: '通过递归地在字符上拆分，将文档拆分为块。'
        },
        icon: {
            type: 'svg' as IconType,
            value: builtinIcon('split')
        },
        configSchema: {
            type: 'object',
            properties: {
                chunkSize: {
                    type: 'number',
                    title: {
                        en_US: 'Chunk Size',
                        zh_Hans: '块大小'
                    },
                    description: {
                        en_US: 'The maximum size of each chunk.',
                        zh_Hans: '每个块的最大大小。'
                    },
                    default: 1000
                },
                chunkOverlap: {
                    type: 'number',
                    title: {
                        en_US: 'Chunk Overlap',
                        zh_Hans: '块重叠'
                    },
                    description: {
                        en_US: 'The number of overlapping characters between chunks.',
                        zh_Hans: '块之间重叠的字符数。'
                    },
                    default: 200
                },
                separators: {
                    type: 'string',
                    title: {
                        en_US: 'Separators',
                        zh_Hans: '分隔符'
                    },
                    description: {
                        en_US: 'Comma-separated list of delimiters to use for splitting. Double commas are escaped as commas',
                        zh_Hans: '用于拆分的分隔符列表，以逗号分隔。双逗号转义为逗号'
                    }
                }
            },
            required: []
        }
    }

    async validateConfig(options: {
        chunkSize?: unknown
        chunkOverlap?: unknown
        separators?: unknown
    }): Promise<void> {
        validateChunkLimits(options)
        validateSeparators(options.separators)
    }

    async splitDocuments(
        documents: Document[],
        options: Partial<Omit<RecursiveCharacterTextSplitterParams, 'separators'>> & { separators?: string | string[] },
        context?: TextSplitterExecutionContext
    ): Promise<{ chunks: Document<ChunkMetadata>[] }> {
        const chunks: Document[] = []
        for (const document of documents) {
            const splitter = createLanguageTextSplitter(options, document, context)
            chunks.push(...(await splitter.splitDocuments([document])))
        }
        const chunkDocuments: Document<ChunkMetadata>[] = chunks.map(
            (chunk, index) =>
                new Document<ChunkMetadata>({
                    pageContent: chunk.pageContent,
                    metadata: {
                        ...chunk.metadata,
                        chunkId: uuid(), // Assign a new UUID for each splitted chunk
                        // Carry a stable document-order index into previews and retrieval citations.
                        chunkIndex: index
                    }
                })
        )

        return {
            chunks: chunkDocuments
        }
    }
}
