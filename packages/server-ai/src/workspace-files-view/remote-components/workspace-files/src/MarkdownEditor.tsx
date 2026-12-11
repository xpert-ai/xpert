import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import CodeEditor from './CodeEditor'
import { useFilesTranslation } from './i18n'

export default function MarkdownEditor({
    value,
    onChange,
    readOnly = true
}: {
    value: string
    onChange?: (value: string) => void
    readOnly?: boolean
}) {
    const { t } = useFilesTranslation()
    if (!readOnly) return <CodeEditor path={t('workbench.markdown.document')} value={value} onChange={onChange} />
    return (
        <div className="workspace-markdown h-full overflow-auto p-6">
            <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                    a: ({ children }) => <span className="text-primary underline">{children}</span>,
                    img: ({ alt }) => <span className="text-muted-foreground">{alt}</span>
                }}
            >
                {value}
            </ReactMarkdown>
        </div>
    )
}
