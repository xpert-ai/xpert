import { TeamAccess, installedOrganization } from './team-access'
import {
    isListed,
    directoryStates,
    applicationAction,
    canReconfigure,
    type ApplicationState
} from '../../../../../../../libs/utils/application-directory'
import { EmbeddedDetail, DiscoverDetail } from './detail-views'
import { createRoot } from 'react-dom/client'
import { useEffect, useState, useRef, useCallback } from 'react'
import { connect, resize } from '@xpert-ai/plugin-sdk/remote-component'
import {
    applyRemoteComponentTheme,
    Button,
    Input,
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Tabs,
    TabsList,
    TabsTrigger
} from '@xpert-ai/shadcn-ui'
import {
    ArrowRight,
    CircleCheck,
    CircleDot,
    CircleX,
    Clock,
    Layers,
    LoaderCircle,
    Package,
    PackagePlus,
    RefreshCw,
    Search,
    Settings2,
    TriangleAlert,
    Users
} from '@/icons/hugeicons'
import { labels } from './i18n'
import { Logo, Done, Feedback, Members } from './shared'
import { catalog, api, action, command, signalHost, type CardItem, type Catalog, isConflict } from './gateway'
import { categoryKeys, identity, matches, ready, state } from './model'
import { PreviewCard } from './preview-card'
import { SetupDialog, type ToolChoice } from './setup-dialog'

type ViewProps = {
    team?: boolean
    overview?: boolean
    updateFocus?: number
    disabled?: boolean
    setup: boolean
    system: boolean
    single?: CardItem
    settingsOnly: boolean
    canRestart: boolean
    toolChoice?: ToolChoice
    integrationSettings: boolean
    locale: string
    search: string
    revision: number
    detailRevision: number
    selectionId?: string
}

type StatusFilter = ApplicationState | 'all'

function StatusIcon({ value }: { value: StatusFilter }) {
    const className =
        value === 'ready'
            ? 'text-success'
            : value === 'failed'
              ? 'text-destructive'
              : value === 'degraded' || value === 'configuring' || value === 'initializing'
                ? 'text-warning'
                : value === 'installable'
                  ? 'text-primary'
                  : 'text-muted-foreground'

    switch (value) {
        case 'installable':
            return <PackagePlus className={className} aria-hidden="true" />
        case 'not_installed':
            return <Package className={className} aria-hidden="true" />
        case 'configuring':
            return <Clock className={className} aria-hidden="true" />
        case 'initializing':
            return <LoaderCircle className={className} aria-hidden="true" />
        case 'ready':
            return <CircleCheck className={className} aria-hidden="true" />
        case 'degraded':
            return <TriangleAlert className={className} aria-hidden="true" />
        case 'failed':
            return <CircleX className={className} aria-hidden="true" />
        case 'all':
        default:
            return <Layers className={className} aria-hidden="true" />
    }
}

function Directory({
    setup,
    system,
    canRestart,
    toolChoice,
    integrationSettings,
    locale,
    search,
    revision,
    detailRevision,
    selectionId
}: ViewProps) {
    const strings = labels(locale),
        { t, text } = strings
    const [result, setResult] = useState<Catalog>()
    const [error, setError] = useState('')
    const [working, setWorking] = useState(false)
    const [loading, setLoading] = useState(true)
    const [configuring, configure] = useState(false)
    const [row, setRow] = useState<CardItem>()
    const [selected, select] = useState<CardItem>()
    const [settingsOnly, settings] = useState(false)
    const [detailVersion, refresh] = useState(0)
    const [status, filterStatus] = useState<ApplicationState>()
    const trigger = useRef<HTMLButtonElement | null>(null)
    const [filter, setFilter] = useState('all')
    const [query, setQuery] = useState('')
    const requestId = useRef(0)
    const restored = useRef(false)
    const load = useCallback(async () => {
        const id = ++requestId.current
        setLoading(true)
        setError('')
        try {
            const value = await catalog()
            if (id !== requestId.current) return
            if (setup && !system && !value.summary?.progress) throw new Error()
            setResult(value)
            if (!setup) signalHost('count', { total: value.items.filter((item) => isListed(item.status)).length })
            const current = value.summary?.progress.currentApplication
            if (!restored.current && selectionId) {
                setRow(value.items.find((item) => item.application.id === selectionId))
            } else if (!restored.current && setup && current && value.summary?.progress.status === 'in_progress') {
                const match = value.items.find(
                    (r) => r.application.pluginName === current.pluginName && r.application.appName === current.appName
                )
                if (match && !ready(match)) setRow(match)
            }
            restored.current = true
        } catch {
            if (id === requestId.current) setError('failed')
        } finally {
            if (id === requestId.current) setLoading(false)
        }
    }, [setup, system, selectionId])
    useEffect(() => {
        void load()
        return () => {
            requestId.current++
        }
    }, [load, revision])
    const list = (result?.items ?? []).filter((item) => setup || isListed(item.status))
    const satisfied = list.filter(ready)
    const progress = result?.summary?.progress
    const term = (setup ? query : search).trim().toLowerCase()
    const filtered = list.filter(
        (item) =>
            (!setup || filter === 'all' || ready(item) === (filter === 'ready')) &&
            matches(item, setup ? 'all' : filter, term, text, setup ? undefined : status)
    )
    async function run(work: () => Promise<void>) {
        if (working) return
        setWorking(true)
        setError('')
        try {
            await work()
        } catch (err) {
            setError(isConflict(err) ? 'conflict' : 'failAction')
        } finally {
            setWorking(false)
        }
    }
    function choose(item: CardItem) {
        if (!system && installedOrganization(item)) return setRow(item)
        void run(async () => {
            if (progress && progress.status !== 'completed') {
                const saved = await api.progress({
                    revision: progress.revision,
                    selectedApplications: progress.selectedApplications,
                    currentApplication: identity(item)
                })
                setResult((prev) => (prev?.summary ? { ...prev, summary: { ...prev.summary, progress: saved } } : prev))
            }
            setRow(item)
        })
    }
    function finish(later: boolean) {
        if (system) {
            void run(async () => {
                await command('finished')
            })
            return
        }
        if (!progress) return
        void run(async () => {
            if (later && progress.status !== 'completed') await action('defer', {})
            else if (progress.status !== 'completed') {
                const saved = await api.progress({
                    revision: progress.revision,
                    selectedApplications: satisfied.map(identity),
                    currentApplication: null
                })
                await action('complete', { revision: saved.revision })
            }
            signalHost('finished')
        })
    }
    const locked = loading || working || !!error
    const categories = categoryKeys.filter((key) => list.some((item) => matches(item, key)))
    const discover = !setup

    useEffect(() => {
        if (!discover) return
        const root = document.getElementById('root')
        if (!root) return
        const reportHeight = () => resize(root.scrollHeight)
        reportHeight()
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reportHeight)
        observer?.observe(root)
        const timer = window.setTimeout(reportHeight, 60)
        return () => {
            observer?.disconnect()
            window.clearTimeout(timer)
        }
    }, [
        discover,
        loading,
        error,
        result,
        filtered.length,
        selected,
        row,
        configuring,
        detailVersion,
        status,
        filter,
        search
    ])

    return (
        <main className={discover ? 'flex min-w-0 flex-col text-sm' : 'flex h-full min-w-0 flex-col text-sm'}>
            {setup && !system && (
                <header className="shrink-0 border-b">
                    <div className="mx-auto flex max-w-6xl items-center gap-3 px-5 py-4 sm:px-8">
                        <Users className="size-4" />
                        <span className="truncate font-medium">{result?.summary?.organization}</span>
                        <span className="shrink-0 border-l pl-3 text-muted-foreground">{t('setup')}</span>
                        <Button
                            className="ml-auto"
                            size="icon-sm"
                            variant="ghost"
                            aria-label={t('reload')}
                            disabled={loading || working}
                            onClick={() => void load()}
                        >
                            <RefreshCw className={loading ? 'animate-spin' : ''} />
                        </Button>
                    </div>
                </header>
            )}
            {selected && (
                <DiscoverDetail
                    row={selected}
                    labels={strings}
                    revision={detailVersion + revision}
                    changed={() => {
                        signalHost('changed')
                        void load()
                    }}
                    back={() => {
                        select(undefined)
                        requestAnimationFrame(() => trigger.current?.focus())
                    }}
                    configure={(item, edit) => {
                        configure(true)
                        settings(edit)
                        setRow(item)
                    }}
                />
            )}
            <section hidden={!!selected} className={discover ? 'min-w-0' : 'min-h-0 flex-1 overflow-auto'}>
                <div
                    className={setup ? 'mx-auto max-w-6xl space-y-5 px-5 py-6 sm:px-8 sm:py-9' : 'space-y-4 px-5 py-4'}
                >
                    {setup ? (
                        <>
                            <div>
                                <h1 className="text-2xl font-semibold">{t('choose')}</h1>
                                <p className="mt-2 text-muted-foreground">{t('intro')}</p>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <Tabs value={filter} onValueChange={setFilter}>
                                    <TabsList aria-label={t('catalog')}>
                                        {(['all', 'pending', 'ready'] as const).map((key, i) => (
                                            <TabsTrigger value={key} key={key}>
                                                {t(key)}{' '}
                                                <span className="tabular-nums text-muted-foreground">
                                                    {[list.length, list.length - satisfied.length, satisfied.length][i]}
                                                </span>
                                            </TabsTrigger>
                                        ))}
                                    </TabsList>
                                </Tabs>
                                <div className="relative w-full sm:w-72">
                                    <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                                    <Input
                                        type="search"
                                        className="pl-9"
                                        placeholder={t('search')}
                                        aria-label={t('search')}
                                        value={query}
                                        onChange={(event) => setQuery(event.target.value)}
                                    />
                                </div>
                            </div>
                        </>
                    ) : (
                        <div className="flex flex-wrap items-center gap-1">
                            {(['all', ...categories] as const).map((key) => (
                                <Button
                                    key={key}
                                    size="sm"
                                    variant="ghost"
                                    className={
                                        filter === key ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'
                                    }
                                    aria-pressed={filter === key}
                                    onClick={() => setFilter(filter === key ? 'all' : key)}
                                >
                                    {t(key)}
                                </Button>
                            ))}
                            <Select
                                value={status ?? 'all'}
                                onValueChange={(value) =>
                                    filterStatus(directoryStates.find((state) => state === value))
                                }
                            >
                                <SelectTrigger className="ml-auto" size="sm" aria-label={t('allStates')}>
                                    <SelectValue placeholder={t('allStates')} />
                                </SelectTrigger>
                                <SelectContent position="popper">
                                    <SelectGroup>
                                        <SelectItem value="all">
                                            <StatusIcon value="all" />
                                            {t('allStates')}
                                        </SelectItem>
                                        {directoryStates
                                            .filter(
                                                (value) =>
                                                    value === status ||
                                                    list.some((item) => item.status?.status === value)
                                            )
                                            .map((value) => (
                                                <SelectItem key={value} value={value}>
                                                    <StatusIcon value={value} />
                                                    {t(value === 'failed' ? 'statusFailed' : value)}
                                                </SelectItem>
                                            ))}
                                    </SelectGroup>
                                </SelectContent>
                            </Select>
                        </div>
                    )}
                    <Feedback
                        labels={strings}
                        busy={loading && !result}
                        error={
                            error
                                ? t(error === 'conflict' ? 'conflict' : error === 'failed' ? 'failed' : 'failAction')
                                : ''
                        }
                        retry={load}
                    />
                    {!loading && !error && !filtered.length && (
                        <div className="flex flex-col items-center gap-4 py-12 text-muted-foreground">
                            <Search className="size-6" />
                            {t(list.length ? 'noMatch' : 'empty')}
                            {(filter !== 'all' || status || (setup && query)) && (
                                <Button
                                    variant="outline"
                                    onClick={() => {
                                        setQuery('')
                                        filterStatus(undefined)
                                        setFilter('all')
                                    }}
                                >
                                    {t('clear')}
                                </Button>
                            )}
                        </div>
                    )}
                    <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))]">
                        {filtered.map((item) => {
                            const app = item.application
                            const badge = state(item)
                            const action = applicationAction(item.status)
                            const team = !system && installedOrganization(item)
                            const canOpen = !team && !setup && !!item.status?.xpertId && action === 'open'
                            const canConfigure =
                                team ||
                                setup ||
                                (action === 'open'
                                    ? canReconfigure(item.status)
                                    : ['initialize', 'resume', 'repair'].includes(action))
                            const label = team
                                ? 'details'
                                : ready(item)
                                  ? 'configure'
                                  : action === 'resume'
                                    ? 'resume'
                                    : !setup && action === 'repair'
                                      ? 'repair'
                                      : 'initialize'
                            const title = text(app.displayName) || app.appName
                            return (
                                <PreviewCard
                                    key={JSON.stringify([app.id, item.imageRevision])}
                                    row={item}
                                    setup={setup}
                                >
                                    <div className="flex items-center gap-2.5">
                                        <Logo row={item} compact />
                                        <h2 className="min-w-0 flex-1 truncate text-base font-semibold" title={title}>
                                            {setup ? (
                                                title
                                            ) : (
                                                <button
                                                    type="button"
                                                    className="block max-w-full truncate text-left after:absolute after:inset-0"
                                                    onClick={(event) => {
                                                        trigger.current = event.currentTarget
                                                        if (team) setRow(item)
                                                        else select(item)
                                                    }}
                                                >
                                                    {title}
                                                </button>
                                            )}
                                        </h2>
                                        {badge === 'ready' ? (
                                            <span className="flex shrink-0 rounded-full bg-card/90 px-1.5 py-0.5">
                                                <Done>{t('ready')}</Done>
                                            </span>
                                        ) : (
                                            badge && (
                                                <span className="flex shrink-0 items-center gap-1 rounded-full bg-card/90 px-1.5 py-0.5 text-xs text-warning">
                                                    <CircleDot className="size-3.5" />
                                                    {t(badge)}
                                                </span>
                                            )
                                        )}
                                    </div>
                                    <p className="line-clamp-2 min-h-10 text-sm leading-5 text-muted-foreground group-hover/card:text-card-foreground group-focus-within/card:text-card-foreground">
                                        {text(app.config.presentation?.tagline) || text(app.description)}
                                    </p>
                                    <div className="mt-auto flex flex-wrap items-center justify-end gap-1.5 pt-1">
                                        {!!item.assistantCount && (
                                            <span className="mr-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                                                <Members row={item} labels={strings} />
                                            </span>
                                        )}
                                        {canOpen && (
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                className="relative z-10 bg-card/90"
                                                disabled={working}
                                                onClick={() => signalHost('open', { botId: item.status?.xpertId })}
                                            >
                                                {t('open')}
                                            </Button>
                                        )}
                                        {canConfigure && (
                                            <Button
                                                size={canOpen ? 'icon-sm' : 'sm'}
                                                aria-label={title + ' · ' + t(label)}
                                                variant={action === 'resume' ? 'secondary' : 'outline'}
                                                disabled={locked || (!setup && action === 'initializing')}
                                                className={
                                                    setup ? 'after:absolute after:inset-0' : 'relative z-10 bg-card/90'
                                                }
                                                onClick={() => choose(item)}
                                            >
                                                {canOpen ? (
                                                    <Settings2 />
                                                ) : (
                                                    <>
                                                        {t(label)}
                                                        {action === 'resume' && <ArrowRight />}
                                                    </>
                                                )}
                                            </Button>
                                        )}
                                    </div>
                                </PreviewCard>
                            )
                        })}
                    </div>
                </div>
            </section>
            {setup && (
                <footer className="border-t">
                    <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-end gap-2 px-5 py-4 sm:px-8">
                        <span className="mr-auto">
                            <Done>{t('readyCount', satisfied.length)}</Done>
                        </span>
                        {!system && progress?.status !== 'completed' && (
                            <Button variant="ghost" disabled={working || !progress} onClick={() => finish(true)}>
                                {t('later')}
                            </Button>
                        )}
                        <Button
                            disabled={
                                locked ||
                                (!system &&
                                    (!progress ||
                                        (!satisfied.length && list.length > 0 && progress.status !== 'completed')))
                            }
                            onClick={() => finish(false)}
                        >
                            {t(progress?.status === 'completed' ? 'close' : 'finish')}
                            <ArrowRight />
                        </Button>
                    </div>
                </footer>
            )}
            {row && !system && installedOrganization(row) && !configuring ? (
                <TeamAccess
                    row={row}
                    labels={strings}
                    revision={revision}
                    close={() => {
                        setRow(undefined)
                        trigger.current?.focus()
                    }}
                    setup={setup}
                    toolChoice={toolChoice}
                    detailRevision={detailRevision}
                    integrationSettings={integrationSettings}
                    onChanged={() => void load()}
                />
            ) : (
                row && (
                    <SetupDialog
                        key={row.application.id}
                        row={row}
                        settingsOnly={settingsOnly}
                        fixedScope={!!selected}
                        detailRevision={detailRevision}
                        integrationSettings={setup && integrationSettings}
                        setup={setup}
                        canRestart={canRestart}
                        toolChoice={toolChoice}
                        labels={strings}
                        onClose={(changed) => {
                            setRow(undefined)
                            configure(false)
                            settings(false)
                            refresh((n) => n + 1)
                            if (changed) {
                                signalHost('changed')
                                void load()
                            }
                        }}
                    />
                )
            )}
        </main>
    )
}

function applicationRow(pluginName: string, appName: string, scope: 'organization' | 'personal'): CardItem {
    return {
        availability: 'available',
        application: {
            id: JSON.stringify([pluginName, appName, scope]),
            pluginName,
            appName,
            displayName: appName,
            scope,
            config: { scope }
        }
    }
}

function App() {
    const [view, setView] = useState<ViewProps>()
    const [generation, change] = useState(0)
    useEffect(
        () =>
            connect(
                ({ locale, theme, initialQuery, viewKey }, changed) => {
                    applyRemoteComponentTheme(locale, theme)
                    document.documentElement.dataset.applicationManagementMode =
                        viewKey === 'platform.application-management__discover' ? 'discover' : 'managed'
                    if (changed) change((n) => n + 1)
                    const params = initialQuery?.parameters
                    const single =
                        viewKey === 'platform.application-management__single' &&
                        typeof params?.pluginName === 'string' &&
                        typeof params.appName === 'string' &&
                        (params.installationScope === 'organization' || params.installationScope === 'personal')
                            ? applicationRow(params.pluginName, params.appName, params.installationScope)
                            : undefined
                    setView((prev) => ({
                        locale,
                        setup:
                            viewKey === 'platform.application-management__setup' ||
                            viewKey === 'platform.application-management__system',
                        system: viewKey === 'platform.application-management__system',
                        team: initialQuery ? params?.team === true : prev?.team,
                        overview: initialQuery
                            ? viewKey === 'platform.application-management__single' && params?.overview === true
                            : prev?.overview,
                        updateFocus: initialQuery
                            ? typeof params?.updateFocus === 'number'
                                ? params.updateFocus
                                : 0
                            : prev?.updateFocus,
                        disabled: initialQuery ? params?.disabled === true : prev?.disabled,
                        single: initialQuery ? single : prev?.single,
                        settingsOnly: initialQuery ? params?.settingsOnly === true : !!prev?.settingsOnly,
                        canRestart: initialQuery ? params?.canRestart === true : !!prev?.canRestart,
                        toolChoice: initialQuery
                            ? typeof params?.toolKey === 'string' &&
                              typeof params.toolId === 'string' &&
                              typeof params.toolOwner === 'string'
                                ? { key: params.toolKey, id: params.toolId, owner: params.toolOwner }
                                : undefined
                            : prev?.toolChoice,
                        integrationSettings: initialQuery
                            ? initialQuery.parameters?.integrationSettings === true
                            : (prev?.integrationSettings ?? false),
                        detailRevision:
                            typeof initialQuery?.parameters?.detailRevision === 'number'
                                ? initialQuery.parameters.detailRevision
                                : (prev?.detailRevision ?? 0),
                        selectionId: initialQuery ? initialQuery.selectionId : prev?.selectionId,
                        search: initialQuery?.search ?? prev?.search ?? '',
                        revision:
                            typeof initialQuery?.parameters?.revision === 'number'
                                ? initialQuery.parameters.revision
                                : (prev?.revision ?? 0)
                    }))
                },
                () => setView(undefined)
            ),
        []
    )
    if (view?.overview)
        return (
            <EmbeddedDetail
                key={generation}
                revision={view.revision}
                disabled={!!view.disabled}
                updateFocus={view.updateFocus}
                labels={labels(view.locale)}
            />
        )
    if (view?.single && view.team)
        return (
            <TeamAccess
                key={JSON.stringify([generation, view.single.application.id])}
                single
                row={view.single}
                labels={labels(view.locale)}
                close={() => signalHost('finished')}
                detailRevision={view.detailRevision}
                toolChoice={view.toolChoice}
                integrationSettings={view.integrationSettings}
                revision={view.revision}
            />
        )
    if (view?.single)
        return (
            <SetupDialog
                key={JSON.stringify([generation, view.single.application.id])}
                row={view.single}
                setup={false}
                single
                settingsOnly={view.settingsOnly}
                toolChoice={view.toolChoice}
                detailRevision={view.detailRevision}
                integrationSettings={view.integrationSettings}
                labels={labels(view.locale)}
                onClose={(changed) => signalHost('finished', { changed })}
            />
        )
    return view ? <Directory key={JSON.stringify([generation, view.selectionId])} {...view} /> : null
}
createRoot(document.getElementById('root')!).render(<App />)
