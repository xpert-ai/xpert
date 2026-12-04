import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

function publicLink(href?: string) {
    if (!href) return undefined
    try {
        const url = new URL(href)
        return ['https:', 'http:', 'mailto:'].includes(url.protocol) ? url.href : undefined
    } catch {
        // Workspace paths require the host's authorized file cards.
        return undefined
    }
}

const components: Components = {
    a: ({ href, children }) => {
        const url = publicLink(href)
        return url ? (
            <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[var(--viewer-accent)] underline underline-offset-2"
            >
                {children}
            </a>
        ) : (
            <span title={href}>{children}</span>
        )
    },
    img: ({ alt }) => <span>{alt}</span>,
    table: ({ children }) => (
        <div className="max-w-full overflow-x-auto">
            <table className="w-full min-w-[36rem] border-collapse text-left [&_th]:whitespace-nowrap">
                {children}
            </table>
        </div>
    )
}

export function MarkdownContent({ value }: { value: string }) {
    return (
        <div className="markdown-content min-w-0 whitespace-normal font-sans [overflow-wrap:anywhere] [&>*+*]:mt-3 [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_strong]:font-semibold [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:ps-5 [&_ol]:ps-5 [&_li+li]:mt-1 [&_blockquote]:border-s-2 [&_blockquote]:border-[var(--viewer-border)] [&_blockquote]:ps-3 [&_blockquote]:text-[var(--viewer-muted)] [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-[var(--viewer-hover)] [&_pre]:p-3 [&_pre]:whitespace-pre [&_pre]:[overflow-wrap:normal] [&_code]:font-mono [&_code]:text-[0.95em] [&_code]:rounded [&_code]:bg-[var(--viewer-hover)] [&_code]:px-1 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_th]:border [&_td]:border [&_th]:border-[var(--viewer-border)] [&_td]:border-[var(--viewer-border)] [&_th]:px-3 [&_td]:px-3 [&_th]:py-2 [&_td]:py-2 [&_th]:font-semibold [&_th]:bg-[var(--viewer-hover)] [&_td]:align-top [&_hr]:border-[var(--viewer-border)]">
            <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
                {value}
            </Markdown>
        </div>
    )
}
