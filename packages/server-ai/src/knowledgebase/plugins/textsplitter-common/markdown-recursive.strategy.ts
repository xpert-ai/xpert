import { builtinIcon } from '../../../shared/icons/builtin-icons'
import {
    invalidKnowledgeParserConfig,
    validateChunkLimits,
    validateSeparators
} from '../../../knowledge-document/parser-validation'
import { IconType, KnowledgeStructureEnum } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    ChunkMetadata,
    ITextSplitterStrategy,
    TextSplitterStrategy,
    type TextSplitterExecutionContext
} from '@xpert-ai/plugin-sdk'
import { Document } from '@langchain/core/documents'
import { v4 as uuid } from 'uuid'
import { MarkdownRecursiveTextSplitter, MarkdownRecursiveTextSplitterOptions } from './MarkdownRecursiveTextSplitter'
import { MarkdownRecursive } from './types'

@Injectable()
@TextSplitterStrategy(MarkdownRecursive)
export class MarkdownRecursiveStrategy implements ITextSplitterStrategy<
    Partial<Omit<MarkdownRecursiveTextSplitterOptions, 'headersToSplitOn'> & { headersToSplitOn: number }>
> {
    readonly structure = KnowledgeStructureEnum.General
    readonly meta = {
        name: MarkdownRecursive,
        supportsLanguageHint: true,
        label: {
            en_US: 'Markdown Recursive',
            zh_Hans: 'Markdown 递归'
        },
        description: {
            en_US: 'Splits a markdown document into chunks by recursively splitting on headers.',
            zh_Hans: '通过递归地在标题上拆分，将 Markdown 文档拆分为块。'
        },
        icon: {
            type: 'svg' as IconType,
            value: builtinIcon('splitMarkdown')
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
                addHeadersToChunk: {
                    type: 'boolean',
                    title: {
                        en_US: 'Add Headers to Chunk',
                        zh_Hans: '添加标题到块'
                    },
                    description: {
                        en_US: 'Whether to add the headers to the chunk content.',
                        zh_Hans: '是否将标题添加到块内容中。'
                    },
                    default: true
                },
                headerToSplitOn: {
                    type: 'number',
                    title: {
                        en_US: 'Header to Split On',
                        zh_Hans: '要拆分的标题'
                    },
                    description: {
                        en_US: 'The maximum header level to split on. For example, if set to 3, will split on #, ##, and ### headers.',
                        zh_Hans: '要拆分的最大标题级别。例如，如果设置为 3，则将在 #、## 和 ### 标题上拆分。'
                    },
                    default: 3,
                    minimum: 1,
                    maximum: 6
                },
                stripHeader: {
                    type: 'boolean',
                    title: {
                        en_US: 'Strip Header',
                        zh_Hans: '删除标题'
                    },
                    description: {
                        en_US: 'Whether to remove the header line in the chunk.',
                        zh_Hans: '是否删除块中的标题行。'
                    },
                    default: false
                }
            },
            required: []
        }
    }

    async validateConfig(options: {
        chunkSize?: unknown
        chunkOverlap?: unknown
        separators?: unknown
        headerToSplitOn?: unknown
    }): Promise<void> {
        validateChunkLimits(options)
        validateSeparators(options.separators)
        if (
            options.headerToSplitOn !== undefined &&
            (typeof options.headerToSplitOn !== 'number' ||
                !Number.isInteger(options.headerToSplitOn) ||
                options.headerToSplitOn < 1 ||
                options.headerToSplitOn > 6)
        ) {
            throw invalidKnowledgeParserConfig('headerToSplitOn (1–6)')
        }
    }

    async splitDocuments(
        documents: Document[],
        options: Partial<Omit<MarkdownRecursiveTextSplitterOptions, 'headersToSplitOn'> & { headerToSplitOn: number }>,
        context?: TextSplitterExecutionContext
    ) {
        const splitter = new MarkdownRecursiveTextSplitter(
            {
                ...options,
                headersToSplitOn:
                    options.headerToSplitOn && [...Array(options.headerToSplitOn).keys()].map((x) => x + 1)
            },
            context
        )
        const chunks = await splitter.transformDocuments(documents)
        return {
            chunks: chunks.map(
                (chunk, index) =>
                    new Document<ChunkMetadata>({
                        pageContent: chunk.pageContent,
                        metadata: {
                            ...chunk.metadata,
                            chunkId: chunk.metadata?.chunkId ?? uuid(),
                            // Carry a stable document-order index into previews and retrieval citations.
                            chunkIndex: index
                        }
                    })
            )
        }
    }
}
