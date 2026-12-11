import { Textarea } from '@xpert-ai/shadcn-ui'

export default function CodeEditor({
    value,
    onChange,
    path,
    onSave,
    readOnly = false
}: {
    value: string
    onChange?: (value: string) => void
    path: string
    onSave?: () => void
    readOnly?: boolean
}) {
    if (readOnly)
        return (
            <pre aria-label={path} tabIndex={0} className="h-full overflow-auto p-5 font-mono text-sm leading-6">
                {value}
            </pre>
        )
    return (
        <Textarea
            aria-label={path}
            value={value}
            onChange={(event) => onChange?.(event.target.value)}
            spellCheck={false}
            className="h-full resize-none rounded-none border-0 p-5 font-mono text-sm leading-6 shadow-none"
            onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
                    event.preventDefault()
                    onSave?.()
                }
            }}
        />
    )
}
