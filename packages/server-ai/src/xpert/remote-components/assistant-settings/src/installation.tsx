import { useEffect, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { z } from 'zod'
import { useText } from './i18n'

const progress = z.object({
    status: z.enum(['running', 'succeeded', 'interrupted', 'failed']),
    stage: z.string(),
    retryable: z.boolean(),
    assistantId: z.string().uuid().nullish()
})

/** Poll the existing installation while it runs. Retrying a failed status read only refreshes the receipt. */
export function Installation({ id, open }: { id: string; open: (id: string) => void }) {
    const { t } = useText()
    const [current, set] = useState<z.output<typeof progress>>()
    const [error, failed] = useState(false)
    const [attempt, retry] = useState(0)
    useEffect(() => {
        let active = true
        let timer: number | undefined
        async function refresh() {
            try {
                const status = progress.parse(
                    await request('invokeClientCommand', {
                        commandKey: 'assistant_settings_target',
                        payload: { receipt: id }
                    })
                )
                if (!active) return
                set(status)
                if (status.status === 'running') timer = window.setTimeout(refresh, 2500)
            } catch {
                if (active) {
                    set(undefined)
                    failed(true)
                }
            }
        }
        failed(false)
        void refresh()
        return () => {
            active = false
            window.clearTimeout(timer)
        }
    }, [id, attempt])
    const target = current?.assistantId
    return (
        <section className="flex flex-col gap-4 p-6">
            <h2>{t('creation')}</h2>
            <code>{id}</code>
            {error && (
                <>
                    <p role="alert">{t('unknownOutcome')}</p>
                    <Button onClick={() => retry((n) => n + 1)}>{t('retry')}</Button>
                </>
            )}
            {current && (
                <p role="status">
                    {t(`installation${current.status}`)} · {current.stage}
                </p>
            )}
            {current?.retryable && <p>{t('installationRetry')}</p>}
            {target && <Button onClick={() => open(target)}>{t('targetSettings')}</Button>}
        </section>
    )
}
