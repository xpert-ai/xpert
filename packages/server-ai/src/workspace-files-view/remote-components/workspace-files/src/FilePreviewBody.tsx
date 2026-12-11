import './file-preview.css'
import type { FilePreviewContent } from './preview-types'
import { ImagePreview } from './ImagePreview'
import CodeEditor from './CodeEditor'
import MarkdownEditor from './MarkdownEditor'
import { useFilesTranslation } from './i18n'

// Rendering keeps ChatKit's format routing; storage and authorization live in the bridge adapter.
export function FilePreviewBody({
    content,
    title,
    source = false
}: {
    content: FilePreviewContent
    title: string
    source?: boolean
}) {
    const { t } = useFilesTranslation()
    switch (content.kind) {
        case 'markdown':
            if (!source) return <MarkdownEditor value={content.text} readOnly />
            return <CodeEditor path={content.fileName} value={content.text} readOnly />
        case 'html':
            if (!source)
                return (
                    <iframe
                        title={title}
                        srcDoc={content.text}
                        sandbox=""
                        referrerPolicy="no-referrer"
                        className="h-full w-full border-0 bg-white"
                    />
                )
            return <CodeEditor path={content.fileName} value={content.text} readOnly />
        case 'text':
            return <CodeEditor path={content.fileName} value={content.text} readOnly />
        case 'image':
            return <ImagePreview src={content.url} title={title} />
        case 'pdf':
            return <iframe title={title} src={content.url} sandbox="" className="h-full w-full border-0" />
        case 'audio':
            return (
                <div className="flex h-full items-center justify-center p-6">
                    <audio controls src={content.url} />
                </div>
            )
        case 'video':
            return <video controls src={content.url} className="h-full w-full" />
        default:
            return <p className="p-6 text-muted-foreground">{t('workbench.files.unsupported')}</p>
    }
}
