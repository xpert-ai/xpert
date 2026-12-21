import { useEffect, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { Download } from '@/icons/hugeicons'
import { z } from 'zod'
import { request } from './bridge'
import type { Texts } from './i18n'
import { useViewVisible } from './view-visibility'

const fileSchema = z.object({ title: z.string(), description: z.string().optional(), targetId: z.string().min(1) })
const pageSchema = z.object({ pipelineFiles: z.array(fileSchema).default([]) })
type OutputFile = z.infer<typeof fileSchema>

// Download the host-authorized bytes only. Never navigate to a URL provided by an extension.
export async function downloadOutput(targetId: string, signal: AbortSignal) {
    const value = await request('requestFileAccess', { fileKey: 'pipeline-output', purpose: 'download', targetId })
    signal.throwIfAborted()
    const grant = z
        .object({ url: z.string(), fileName: z.string().min(1), size: z.number().int().nonnegative().optional() })
        .parse(value)
    const comma = grant.url.indexOf(',')
    if (
        !/^data:[\w.+-]+\/[\w.+-]+(?:;charset=[\w-]+)?;base64$/i.test(grant.url.slice(0, comma)) ||
        /[\\/\x00-\x1f]/.test(grant.fileName)
    )
        throw Error('invalid_download')
    const binary = atob(grant.url.slice(comma + 1))
    if (grant.size !== undefined && grant.size !== binary.length) throw Error('file_size_mismatch')
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    const link = document.createElement('a')
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
    link.href = url
    link.download = grant.fileName
    try {
        document.body.append(link)
        link.click()
    } finally {
        link.remove()
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    }
}

export function PipelineOutputFiles({ taskId, executionId, t }: { taskId: string; executionId: string; t: Texts }) {
    const visible = useViewVisible()
    const [files, setFiles] = useState<OutputFile[] | null>(null)
    const [error, setError] = useState(false)
    const [pending, setPending] = useState('')
    const [revision, reload] = useState(0)
    const active = useRef<AbortController | null>(null)
    useEffect(() => {
        if (!visible) return
        const controller = new AbortController()
        active.current = controller
        setError(false)
        setPending('')
        setFiles(null)
        void request('requestData', {
            query: { parameters: { contractVersion: 2, resource: 'execution-artifacts', taskId, executionId } }
        })
            .then((value) => {
                if (!controller.signal.aborted) setFiles(pageSchema.parse(value).pipelineFiles)
            })
            .catch(() => {
                if (!controller.signal.aborted) setError(true)
            })
        return () => {
            controller.abort()
            active.current = null
        }
    }, [taskId, executionId, visible, revision])
    async function download(file: OutputFile) {
        const signal = active.current?.signal
        if (!signal || pending) return
        setPending(file.targetId)
        setError(false)
        try {
            await downloadOutput(file.targetId, signal)
        } catch {
            if (!signal.aborted) setError(true)
        } finally {
            if (!signal.aborted) setPending('')
        }
    }
    if (files?.length === 0) return null
    function render(file: OutputFile, primary: boolean) {
        return (
            <div key={file.targetId} className="flex items-center justify-between gap-3 p-2">
                <div className="min-w-0">
                    <p className="break-all font-medium">{file.title}</p>
                    {file.description && (
                        <p className="break-words text-xs text-muted-foreground">{file.description}</p>
                    )}
                </div>
                <Button
                    className="shrink-0"
                    size="sm"
                    variant={primary ? 'default' : 'outline'}
                    disabled={!!pending}
                    aria-label={t.downloadFile + ' ' + file.title}
                    onClick={() => void download(file)}
                >
                    <Download className="size-4" aria-hidden="true" />
                    {pending === file.targetId ? t.downloading : t.downloadFile}
                </Button>
            </div>
        )
    }
    return (
        <section className="mb-3 rounded-lg border bg-card text-card-foreground" aria-label={t.outputs}>
            {!files && !error && (
                <p className="p-2 text-muted-foreground" role="status">
                    {t.loadingOutputs}
                </p>
            )}
            {error && (
                <div className="flex items-center justify-between gap-2 p-2" role="alert">
                    <p className="text-destructive">{t.fileError}</p>
                    <Button size="sm" variant="outline" onClick={() => reload((v) => v + 1)}>
                        {t.reloadFiles}
                    </Button>
                </div>
            )}
            {files && render(files[0], true)}
            {files && files.length > 1 && (
                <details className="border-t">
                    <summary className="cursor-pointer p-2 text-muted-foreground">
                        {t.otherFiles} ({files.length - 1})
                    </summary>
                    <div className="divide-y">{files.slice(1).map((f) => render(f, false))}</div>
                </details>
            )}
        </section>
    )
}
