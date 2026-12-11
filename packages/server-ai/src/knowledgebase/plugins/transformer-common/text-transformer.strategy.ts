import { builtinIcon } from '../../../shared/icons/builtin-icons'
import { IconType, IKnowledgeDocument } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import { ChunkMetadata, DocumentTransformerStrategy, IDocumentTransformerStrategy } from '@xpert-ai/plugin-sdk'
import { Text, TDefaultTransformerConfig } from './types'

@Injectable()
@DocumentTransformerStrategy(Text)
export class TextTransformerStrategy implements IDocumentTransformerStrategy<TDefaultTransformerConfig> {
    readonly permissions = []
    readonly meta = {
        name: Text,
        label: {
            en_US: 'Text',
            zh_Hans: '文本'
        },
        description: {
            en_US: 'Text transformer.',
            zh_Hans: '文本转换器。'
        },
        icon: {
            type: 'svg' as IconType,
            value: builtinIcon('transform')
        },
        configSchema: {
            type: 'object',
            properties: {},
            required: []
        }
    }

    async validateConfig(): Promise<void> {
        //
    }

    async transformDocuments(
        texts: Partial<IKnowledgeDocument<ChunkMetadata>>[],
        config: TDefaultTransformerConfig
    ): Promise<Partial<IKnowledgeDocument<ChunkMetadata>>[]> {
        // const results = []
        // const textsArray = Array.isArray(texts) ? texts : [texts]
        // textsArray.forEach((text) => {
        //     results.push(
        //         {
        //             chunks: [
        //                 new Document({
        //                     pageContent: text,
        //                     metadata: {}
        //                 })
        //             ],
        //         }
        //     )
        // })
        return texts
    }
}
