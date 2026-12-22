import { useState, useEffect, useRef } from 'react'
import type { PluginApplicationScope } from '@xpert-ai/contracts'
import { Button } from '@xpert-ai/shadcn-ui'
import { canEditSettings, type ApplicationOverview } from '../../../../../../../libs/utils/application-directory'
import { api, overview, signalHost, type CardItem } from './gateway'
import { identity } from './model'
import { ApplicationDetail } from './application-detail'
import { Feedback } from './shared'
import type { Labels } from './i18n'

function heightChanged(height: number) {
    signalHost('detail', { height })
}
export function EmbeddedDetail({
    updateFocus,
    labels,
    revision,
    disabled
}: {
    labels: Labels
    revision: number
    disabled: boolean
    updateFocus?: number
}) {
    const [item, setItem] = useState<ApplicationOverview>()
    const [failure, setFailure] = useState(false)
    const [retry, refresh] = useState(0)
    useEffect(() => {
        let live = true
        setFailure(false)
        void overview().then(
            (value) => {
                if (live) setItem(value)
            },
            () => {
                if (live) setFailure(true)
            }
        )
        return () => {
            live = false
        }
    }, [revision, retry])
    return item && !failure ? (
        <ApplicationDetail
            item={item}
            labels={labels}
            disabled={disabled}
            updateFocus={updateFocus}
            onHeight={heightChanged}
            selectScope={(scope) => signalHost('detail', { scope })}
            dispatch={(event) => signalHost('detail', { event })}
        />
    ) : (
        <Feedback
            labels={labels}
            error={failure ? labels.t('failed') : ''}
            busy={!failure}
            retry={() => refresh((n) => n + 1)}
        />
    )
}

export function DiscoverDetail({
    row,
    labels,
    revision,
    back,
    configure,
    changed
}: {
    row: CardItem
    labels: Labels
    revision: number
    back: () => void
    configure: (item: CardItem, settingsOnly: boolean) => void
    changed: () => void
}) {
    const { pluginName, appName } = identity(row)
    const [scope, setScope] = useState<PluginApplicationScope>(row.status?.installationScope ?? row.application.scope)
    const [detail, setDetail] = useState<Awaited<ReturnType<typeof api.overview>>>()
    const [failure, setFailure] = useState(false)
    const [version, refresh] = useState(0)
    const button = useRef<HTMLButtonElement>(null)
    useEffect(() => button.current?.focus(), [])
    useEffect(() => {
        let live = true
        let timer: ReturnType<typeof setTimeout>
        setFailure(false)
        async function read() {
            try {
                const value = await api.overview({ pluginName, appName, installationScope: scope })
                if (!live) return
                if (
                    value.application.pluginName !== pluginName ||
                    value.application.appName !== appName ||
                    value.application.scope !== scope
                )
                    throw new Error()
                setDetail(value)
                if (value.status.status === 'initializing') timer = setTimeout(read, 3000)
            } catch {
                if (live) setFailure(true)
            }
        }
        void read()
        return () => {
            live = false
            clearTimeout(timer)
        }
    }, [pluginName, appName, scope, revision, version])
    return (
        <section className="min-h-0 flex-1 space-y-4 overflow-auto p-5">
            <Button ref={button} size="sm" variant="ghost" onClick={back}>
                ← {labels.t('backToApps')}
            </Button>
            {detail && !failure ? (
                <ApplicationDetail
                    key={scope}
                    item={{
                        ...detail,
                        canEditSettings: canEditSettings(detail.status, detail.hasSettings),
                        canOpen: !!detail.status.xpertId
                    }}
                    labels={labels}
                    selectScope={(next) => {
                        setDetail(undefined)
                        setScope(next)
                    }}
                    dispatch={(event) => {
                        if (event === 'changed') {
                            refresh((n) => n + 1)
                            changed()
                        } else if (event === 'open') {
                            if (detail.status.status === 'ready' && detail.status.xpertId)
                                signalHost('open', { botId: detail.status.xpertId })
                        } else
                            configure(
                                {
                                    ...row,
                                    application: detail.application,
                                    status: { ...detail.status, installationScope: scope }
                                },
                                event === 'settings'
                            )
                    }}
                />
            ) : (
                <Feedback
                    labels={labels}
                    error={failure ? labels.t('failed') : ''}
                    busy={!failure}
                    retry={() => refresh((n) => n + 1)}
                />
            )}
        </section>
    )
}
