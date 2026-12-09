import type { FileKind } from './file-types'

export type FilePreviewContent = {
    fileName: string
    blob?: Blob
    kind: FileKind
    url: string
    text: string
}

/** File access is supplied by the caller; preview components know no SDK or host. */
export type PreviewFile = { blob: Blob; fileName: string }
export type FilePreviewLoader = (signal: AbortSignal) => Promise<PreviewFile>
export type FilePreviewSource = {
    load: FilePreviewLoader
    /** May download an original that differs from the preview, such as DOCX/PDF. */
    download: (signal: AbortSignal) => Promise<void>
}
