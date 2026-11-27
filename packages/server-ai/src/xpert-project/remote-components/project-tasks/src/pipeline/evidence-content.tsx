import type { ProjectPipelineJsonValue } from '@xpert-ai/contracts'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { PipelineTexts } from './i18n'

export function EvidenceContent({ value, t }: { value: ProjectPipelineJsonValue; t: PipelineTexts }) {
    return (
        <section
            aria-label={t.evidenceContent}
            className="max-h-80 overflow-auto rounded-md border bg-background p-3 text-sm text-foreground [overflow-wrap:anywhere]"
        >
            <EvidenceValue value={value} t={t} />
        </section>
    )
}

function EvidenceValue({ value, t, field }: { value: ProjectPipelineJsonValue; t: PipelineTexts; field?: string }) {
    if (Array.isArray(value) && value.length) {
        return (
            <ol className="list-decimal space-y-1.5 ps-5">
                {value.map((item, index) => (
                    <li key={index}>
                        <EvidenceValue value={item} t={t} />
                    </li>
                ))}
            </ol>
        )
    }
    if (value !== null && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length) {
        const priority = (key: string) => (key === 'summary' ? 0 : key === 'markdown' ? 1 : 2)
        const entries = Object.entries(value).sort(([left], [right]) => priority(left) - priority(right))
        return (
            <dl className="space-y-2">
                {entries.map(([key, item]) => (
                    <div key={key}>
                        <dt className="font-medium">
                            {key === 'summary' ? t.evidenceSummary : key === 'markdown' ? t.evidenceMarkdown : key}
                        </dt>
                        <dd className="mt-0.5 border-s ps-3">
                            <EvidenceValue field={key} value={item} t={t} />
                        </dd>
                    </div>
                ))}
            </dl>
        )
    }
    if (typeof value === 'string' && value.trim() && (field === 'summary' || field === 'markdown')) {
        return (
            <div className="space-y-2 [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_ol]:list-decimal [&_ul]:list-disc [&_ol]:ps-5 [&_ul]:ps-5 [&_blockquote]:border-s-2 [&_blockquote]:ps-3 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-muted [&_pre]:p-2 [&_th]:border [&_td]:border [&_th]:px-2 [&_td]:px-2">
                <Markdown
                    remarkPlugins={[remarkGfm]}
                    skipHtml
                    components={{
                        a: ({ href, children }) =>
                            href ? (
                                <a href={href} target="_blank" rel="noreferrer" className="text-primary underline">
                                    {children}
                                </a>
                            ) : (
                                <>{children}</>
                            ),
                        img: ({ alt }) => <>{alt}</>,
                        table: ({ children }) => (
                            <div className="overflow-auto">
                                <table>{children}</table>
                            </div>
                        )
                    }}
                >
                    {value}
                </Markdown>
            </div>
        )
    }
    return (
        <span className="whitespace-pre-wrap">
            {typeof value === 'string' && value.length ? value : JSON.stringify(value)}
        </span>
    )
}
