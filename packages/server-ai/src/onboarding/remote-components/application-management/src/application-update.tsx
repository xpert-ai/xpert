import { useEffect, useRef, useState } from 'react'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { Button } from '@xpert-ai/shadcn-ui'
import { action } from './gateway'
import type { Labels } from './i18n'
import type { ApplicationOverview } from '../../../../../../../libs/utils/application-directory'
import { watchRelease, type ReleaseState } from './application-release'

export function ApplicationUpdate({
    item,
    updateFocus,
    disabled,
    labels: { t, text },
    onBusy,
    onComplete
}: {
    item: ApplicationOverview
    updateFocus?: number
    disabled?: boolean
    labels: Labels
    onBusy?: (sending: boolean) => void
    onComplete: () => void
}) {
    const { pluginName, appName, scope: installationScope } = item.application
    const completed = useRef(onComplete)
    completed.current = onComplete
    const control = useRef<ReturnType<typeof watchRelease>>()
    const [{ receipt, loading, sending, error }, setState] = useState<ReleaseState>({ loading: true, sending: false })
    useEffect(() => {
        const watcher = watchRelease(
            { pluginName, appName, installationScope },
            action,
            createSecureUuid,
            setState,
            () => completed.current()
        )
        control.current = watcher
        return watcher.dispose
    }, [pluginName, appName, installationScope])
    const button = useRef<HTMLButtonElement>(null)
    const lastFocus = useRef(0)
    useEffect(() => {
        if (!updateFocus || lastFocus.current === updateFocus || disabled || loading || sending) return
        lastFocus.current = updateFocus
        button.current?.focus()
        button.current?.scrollIntoView({ block: 'center' })
    }, [updateFocus, disabled, loading, sending])
    useEffect(() => {
        onBusy?.(sending)
    }, [sending, onBusy])
    const running = sending || receipt?.status === 'running'
    return (
        <section className="space-y-2 text-sm lg:text-right">
            <Button
                ref={button}
                variant="outline"
                title={t('updateHint')}
                disabled={disabled || loading || sending}
                onClick={() => void (error ? control.current?.refresh() : control.current?.update())}
            >
                {t(error ? 'reload' : receipt && receipt.status !== 'completed' ? 'resumeUpdate' : 'update')}
            </Button>
            {receipt && (
                <details open={running || receipt.status === 'failed'} className="text-muted-foreground">
                    <summary className="cursor-pointer">
                        <span aria-live="polite">
                            {t(running ? 'running' : receipt.status === 'completed' ? 'completed' : 'updateFailed')} ·{' '}
                            {receipt.completed} / {receipt.total}
                        </span>
                    </summary>
                    <p className="my-2">{t('updateHint')}</p>
                    {running && (
                        <progress
                            className="w-full"
                            aria-label={t('running')}
                            value={receipt.completed}
                            max={receipt.total || 1}
                        />
                    )}
                    <ul>
                        {receipt.entries.map((entry) => (
                            <li key={entry.key}>
                                {entry.key === '@main'
                                    ? t('mainAssistant')
                                    : text(item.composition.find((c) => c.key === entry.key)?.title) || entry.key}{' '}
                                · {t(entry.stage === 'pending' ? 'waiting' : entry.stage)}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {(error || receipt?.errorCode) && (
                <p role="alert" className="text-destructive">
                    {t(error ? 'failAction' : 'updateFailed')}
                </p>
            )}
        </section>
    )
}
