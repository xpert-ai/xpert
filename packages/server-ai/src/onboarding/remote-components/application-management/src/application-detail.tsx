import { useEffect, useRef, useState } from 'react'
import { Button } from '@xpert-ai/shadcn-ui'
import type { PluginApplicationScope as Scope } from '@xpert-ai/contracts'
import {
    applicationAction,
    canReconfigure,
    type ApplicationOverview
} from '../../../../../../../libs/utils/application-directory'
import { Logo, Choice } from './shared'
import { ApplicationUpdate } from './application-update'
import type { Labels } from './i18n'

function Gallery({ images, title, labels: { t } }: { images: string[]; title: string; labels: Labels }) {
    const [index, select] = useState(0)
    const [failed, setFailed] = useState(false)
    const move = (value: number) => {
        select((value + images.length) % images.length)
        setFailed(false)
    }
    if (!images.length) return null
    return (
        <figure
            className="rounded-2xl border bg-card p-3 shadow-sm sm:p-5"
            aria-label={t('screenshot')}
            onKeyDown={(event) => {
                if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                    event.preventDefault()
                    move(index + (event.key === 'ArrowLeft' ? -1 : 1))
                }
            }}
        >
            {failed ? (
                <div className="flex aspect-video items-center justify-center bg-muted">
                    <Button variant="outline" onClick={() => setFailed(false)}>
                        {t('retry')}
                    </Button>
                </div>
            ) : (
                <img
                    key={index}
                    className="mx-auto max-h-[520px] w-full rounded-xl border object-contain"
                    src={images[index]}
                    referrerPolicy="no-referrer"
                    alt={title + ' · ' + t('screenshot') + ' ' + (index + 1)}
                    onError={() => setFailed(true)}
                />
            )}
            {images.length > 1 && (
                <figcaption className="mt-3 flex flex-wrap items-center justify-center gap-1">
                    <Button variant="ghost" size="sm" onClick={() => move(index - 1)}>
                        {t('previousImage')}
                    </Button>
                    {images.map((_, i) => (
                        <Button
                            key={i}
                            size="sm"
                            variant={i === index ? 'secondary' : 'ghost'}
                            aria-current={i === index}
                            aria-label={t('screenshot') + ' ' + (i + 1)}
                            onClick={() => move(i)}
                        >
                            {i + 1}
                        </Button>
                    ))}
                    <Button variant="ghost" size="sm" onClick={() => move(index + 1)}>
                        {t('nextImage')}
                    </Button>
                </figcaption>
            )}
        </figure>
    )
}
export type DetailEvent = 'open' | 'setup' | 'settings' | 'changed'
export function ApplicationDetail({
    item,
    labels,
    dispatch,
    selectScope,
    onHeight,
    updateFocus,
    disabled
}: {
    item: ApplicationOverview
    labels: Labels
    dispatch: (event: DetailEvent) => void
    selectScope: (value: Scope) => void
    onHeight?: (height: number) => void
    updateFocus?: number
    disabled?: boolean
}) {
    const ref = useRef<HTMLElement>(null)
    const { t, text } = labels
    const { application: app, composition, status } = item
    const title = text(app.displayName) || app.appName
    const p = app.config.presentation
    const images = p?.screenshots?.filter((src) => /^(https:\/\/|data:image\/)/i.test(src)) ?? []
    const scopes = Array.isArray(app.config.scope) ? app.config.scope : [app.config.scope]
    const action = applicationAction(status)
    const allowed = app.scope !== 'tenant' && status.initializationAccess !== 'unsupported'
    const ready = action === 'open'
    const opening = ready && item.canOpen
    const data = app.scope === 'personal' ? t('privateData') : text(p?.dataScope)
    const summary = text(p?.tagline) || text(app.description)
    const description = text(p?.longDescription) || text(app.description)
    useEffect(() => {
        const content = ref.current
        if (!content || !onHeight) return
        const observer = new ResizeObserver(() => onHeight(Math.ceil(content.getBoundingClientRect().height)))
        observer.observe(content)
        return () => observer.disconnect()
    }, [onHeight])
    return (
        <article ref={ref} className="space-y-7 break-words p-1 text-sm text-foreground">
            <header className="flex flex-col justify-between gap-5 lg:flex-row">
                <div className="flex min-w-0 items-start gap-5 sm:items-center">
                    <Logo row={{ application: app, availability: 'available' }} large />
                    <div className="min-w-0 space-y-3">
                        <div className="flex flex-wrap gap-2 text-xs font-medium text-muted-foreground">
                            <span className="rounded-full bg-muted px-3 py-1 text-foreground">{t('appTemplate')}</span>
                            <span className="rounded-full border bg-card px-3 py-1">{t(app.scope)}</span>
                            <span className="rounded-full border bg-card px-3 py-1">
                                {t(status.status === 'failed' ? 'statusFailed' : status.status)}
                            </span>
                        </div>
                        <h1 className="text-3xl font-semibold tracking-tight lg:text-5xl">{title}</h1>
                        {summary && <p className="text-base text-muted-foreground">{summary}</p>}
                        {status.status === 'not_installed' && allowed && (
                            <p className="text-muted-foreground">{t('setupHint')}</p>
                        )}
                    </div>
                </div>
                <div className="space-y-3 lg:max-w-md lg:shrink-0">
                    {scopes.length > 1 && (
                        <div className="w-48 lg:ml-auto">
                            <Choice
                                id="detail-scope"
                                label={t('scope')}
                                placeholder={t('select')}
                                value={app.scope}
                                disabled={disabled}
                                options={scopes.map((id) => ({ id, label: t(id) }))}
                                update={(value) => {
                                    const scope = scopes.find((s) => s === value)
                                    if (scope && scope !== app.scope) selectScope(scope)
                                }}
                            />
                        </div>
                    )}
                    <div className="flex flex-wrap items-start gap-2 lg:justify-end">
                        {item.canEditSettings && allowed && (
                            <Button variant="outline" disabled={disabled} onClick={() => dispatch('settings')}>
                                {t('editOrg')}
                            </Button>
                        )}
                        {ready && allowed && (
                            <Button variant="ghost" disabled={disabled} onClick={() => dispatch('setup')}>
                                {t(canReconfigure(status) ? 'reconfigure' : 'viewSetup')}
                            </Button>
                        )}
                        {(!ready || opening) && (
                            <Button
                                disabled={disabled || action === 'initializing' || (!opening && !allowed)}
                                onClick={() => dispatch(opening ? 'open' : 'setup')}
                            >
                                {t(
                                    opening
                                        ? 'open'
                                        : !allowed
                                          ? 'unavailable'
                                          : action === 'details'
                                            ? 'viewSetup'
                                            : action
                                )}
                            </Button>
                        )}
                    </div>
                    {item.canUpdate && allowed && (
                        <ApplicationUpdate
                            updateFocus={updateFocus}
                            disabled={disabled}
                            item={item}
                            labels={labels}
                            onComplete={() => dispatch('changed')}
                        />
                    )}
                </div>
            </header>
            <div className="grid items-start gap-7 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,28%)]">
                <div className="min-w-0 space-y-6">
                    <Gallery
                        key={JSON.stringify([app.id, app.scope, images.length])}
                        images={images}
                        title={title}
                        labels={labels}
                    />
                    {description && description !== summary && (
                        <p className="whitespace-pre-line leading-7">{description}</p>
                    )}
                    {!!p?.useCases?.length && (
                        <ul className="flex flex-wrap gap-2">
                            {p.useCases.map((use, i) => (
                                <li key={i} className="rounded-full border bg-card px-3 py-1.5 text-xs">
                                    {text(use)}
                                </li>
                            ))}
                        </ul>
                    )}
                    {!!p?.features?.length && (
                        <div className="grid gap-4 sm:grid-cols-2">
                            {p.features.map((feature) => (
                                <section key={feature.key} className="rounded-xl border bg-card p-5">
                                    <h2 className="font-semibold">{text(feature.title)}</h2>
                                    <p className="mt-2 leading-6 text-muted-foreground">{text(feature.description)}</p>
                                </section>
                            ))}
                        </div>
                    )}
                </div>
                <aside className="space-y-4">
                    {!!composition.length && (
                        <>
                            <h2 className="border-b pb-4 text-lg font-semibold">{t('includes')}</h2>
                            <ul className="space-y-3">
                                {composition.map((part) => (
                                    <li key={part.key} className="rounded-xl border bg-card p-4">
                                        <p className="font-semibold">{text(part.title)}</p>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t(part.role === 'primary' ? 'mainAssistant' : (part.role ?? part.kind))}
                                        </p>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {data && (
                        <section className="rounded-xl bg-muted/50 p-4">
                            <h2 className="text-xs font-semibold text-muted-foreground">{t('dataScope')}</h2>
                            <p className="mt-2 leading-6">{data}</p>
                        </section>
                    )}
                    <p className="text-xs text-muted-foreground">
                        {t('developer')} · {p?.developer || 'XpertAI'}
                    </p>
                </aside>
            </div>
        </article>
    )
}
