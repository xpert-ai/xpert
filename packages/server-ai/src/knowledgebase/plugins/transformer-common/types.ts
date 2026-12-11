import { builtinIcon } from '../../../shared/icons/builtin-icons'
import { ChunkMetadata, TDocumentTransformerConfig } from '@xpert-ai/plugin-sdk'

export const Default = 'default'
export const Text = 'text'
export const PdfVisual = 'pdf-visual'

export const icon = builtinIcon('transform')

export type TDefaultTransformerMetadata = ChunkMetadata & {
    parser: 'default'
}

export type TDefaultTransformerConfig = TDocumentTransformerConfig & {
    replaceWhitespace?: boolean
    removeSensitive?: boolean
}
