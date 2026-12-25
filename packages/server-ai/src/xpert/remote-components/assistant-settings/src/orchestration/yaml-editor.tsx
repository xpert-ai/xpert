import { useEffect, useState } from 'react'
import { Button, Textarea } from '@xpert-ai/shadcn-ui'
import { z } from 'zod'
import { load, action } from '../model'
import { useText } from '../i18n'
const source = z.object({ dslYaml: z.string(), revision: z.string() })
const report = z.object({
    valid: z.boolean(),
    applied: z.boolean().optional(),
    changes: z.array(z.string()),
    diagnostics: z.array(z.string())
})

/**
 * Edit the same draft revision as the canvas. Notify the parent of unsaved text and reload after a successful apply.
 */
export function YamlEditor({
    revision,
    onDirty,
    saved
}: {
    revision: string
    onDirty: (value: boolean) => void
    saved: () => Promise<void>
}) {
    const { t } = useText()
    const [text, write] = useState('')
    const [original, setOriginal] = useState<string>()
    const [comparison, compare] = useState<string>()
    const [error, fail] = useState('')
    const [busy, working] = useState(false)
    const [result, show] = useState<z.output<typeof report>>()
    useEffect(() => {
        let active = true
        load('dsl', source)
            .then((s) => {
                if (!active) return
                if (s.revision !== revision) {
                    fail(t('draftConflict'))
                    return
                }
                setOriginal(s.dslYaml)
                write(s.dslYaml)
            })
            .catch(() => {
                if (active) fail(t('unknownOutcome'))
            })
        return () => {
            active = false
        }
    }, [revision])
    async function submit(apply: boolean) {
        working(true)
        fail('')
        try {
            const r = report.parse(await action('editDsl', { revision, dslYaml: text, apply }))
            show(r)
            if (r.applied) await saved()
        } catch (error) {
            fail(error instanceof Error && error.message === 'conflict' ? t('draftConflict') : t('unknownOutcome'))
        } finally {
            working(false)
        }
    }
    return (
        <section className="flex h-full min-h-0 flex-col gap-3 bg-background px-4 pt-32 pb-24">
            <div className="flex flex-wrap items-center gap-2">
                <strong className="mr-auto">YAML DSL</strong>
                <Button
                    variant="outline"
                    onClick={() =>
                        comparison === undefined
                            ? void load('dsl', source)
                                  .then((s) => compare(s.dslYaml))
                                  .catch(() => fail(t('unknownOutcome')))
                            : compare(undefined)
                    }
                >
                    {t('compare')}
                </Button>
                <Button variant="outline" disabled={busy || !text} onClick={() => submit(false)}>
                    {t('validateYaml')}
                </Button>
                <Button data-save-editor disabled={busy || !text || original === text} onClick={() => submit(true)}>
                    {t('saveDraft')}
                </Button>
            </div>
            <div className="flex min-h-0 flex-1 gap-3">
                {comparison !== undefined && (
                    <Textarea
                        aria-label={t('savedVersion')}
                        className="min-w-0 flex-1 resize-none rounded-xl bg-muted p-4 font-mono text-xs leading-5"
                        readOnly
                        value={comparison}
                        wrap="off"
                    />
                )}
                <Textarea
                    aria-label={t('yamlSource')}
                    spellCheck={false}
                    wrap="off"
                    readOnly={busy || original === undefined}
                    className="min-w-0 flex-1 resize-none rounded-xl border bg-card p-4 font-mono text-xs leading-5 focus:outline-primary"
                    value={text}
                    onChange={(e) => {
                        write(e.target.value)
                        onDirty(e.target.value !== original)
                        show(undefined)
                        fail('')
                    }}
                />
            </div>
            {error && (
                <p role="alert" className="text-destructive">
                    {error}
                </p>
            )}
            {result && (
                <div role="status" className="max-h-28 overflow-auto break-words">
                    {result.valid ? (
                        <span>
                            {t('validDsl')} ·{' '}
                            {result.changes.length
                                ? t('changesDsl') + ' ' + result.changes.join(', ')
                                : t('noDslChanges')}
                        </span>
                    ) : (
                        <span className="text-destructive">{result.diagnostics.join(' · ')}</span>
                    )}
                </div>
            )}
        </section>
    )
}
