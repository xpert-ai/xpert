import { executionViewLink } from '../../../../../../../../tools/remote-components/execution-views'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { connect, scopedRequest, saveViewState } from '@xpert-ai/plugin-sdk/remote-component'
import {
    applyRemoteComponentTheme,
    Badge,
    Button,
    Pagination,
    PaginationContent,
    PaginationItem,
    ScrollArea,
    Tabs,
    TabsContent,
    TabsHeader,
    TabsList,
    TabsTrigger,
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import {
    Activity,
    ArrowLeft,
    ArrowUpRight,
    ChevronDown,
    ChevronRight,
    AlertCircle,
    Folder,
    UserRound,
    History,
    Info,
    Inbox,
    Pause,
    Play,
    ChartNoAxesGantt,
    RefreshCw
} from '@/icons/hugeicons'
import type { WorkbenchNavigationOpenPayload } from '@xpert-ai/contracts'
import { ActivityTable } from './activity-table'
import { Toolbar } from './toolbar'
import { labels, name, reason } from './labels'
import {
    initial,
    roles,
    scopes,
    groups,
    time,
    navigate,
    type ActivityNode,
    type ActivityWork,
    type Options
} from './model'
import { executionTree, matchesSelection } from './state'
import { Detail, duration } from './evidence'
import { useActivityFeed, type ActivityRequest } from './feed'
import { Indicator, StateBadge, KindIcon, LoadingRows } from './presentation'

function Center({
    locale,
    defaults,
    selection,
    viewKey
}: {
    locale: string
    defaults: Options
    selection?: string
    viewKey: string
}) {
    const t = labels(locale)
    const [opts, set] = useState(defaults)
    const { scope, filter, group, q, compact, history, role } = opts
    const [page, setPage] = useState(1)
    const [focus, select] = useState(selection)
    const [leaf, choose] = useState(selection)
    const [pinned, pin] = useState(selection)
    const [expanded, expand] = useState<string>()
    const [closed, collapse] = useState<string[]>([])
    const [navError, setError] = useState(false)
    const [analytics, setAnalytics] = useState<boolean | 'setup'>(false)
    async function analyze(executionId?: string) {
        setError(false)
        if (!(await executionViewLink(scopedRequest(), analytics === 'setup' ? 'setup' : 'open', executionId)))
            setError(true)
    }
    const search = q.trim()
    const query = useMemo<ActivityRequest>(
        () => ({
            page,
            search,
            selectionId: pinned,
            parameters: { scope, role, filter, mode: history ? 'history' : 'current' }
        }),
        [page, search, pinned, scope, role, filter, history]
    )
    const { data, header, counts, failed, refreshing, refresh, paused, toggle, visible } = useActivityFeed(
        query,
        scope === 'mine' && role === 'all'
    )
    const linkChecked = useRef(false)
    useEffect(() => {
        if (compact || !visible || linkChecked.current) return
        let active = true
        void executionViewLink(scopedRequest(), 'available').then((available) => {
            if (active) {
                linkChecked.current = true
                setAnalytics(available)
            }
        })
        return () => {
            active = false
        }
    }, [compact, visible])
    const items = data?.items ?? []
    const selected = focus
        ? items.find(
              (w) =>
                  matchesSelection(w, focus) ||
                  matchesSelection(w.primary, focus) ||
                  w.children.some((n) => matchesSelection(n, focus))
          )
        : data?.global
          ? undefined
          : items[0]
    const tree = selected ? executionTree(selected) : []
    const node =
        !leaf || (selected && matchesSelection(selected.primary, leaf))
            ? selected?.primary
            : tree.find((v) => matchesSelection(v.node, leaf))?.node
    const detail = !compact && !!header && (!header.global || !!focus)
    function clear() {
        select(undefined)
        pin(undefined)
        choose(undefined)
        expand(undefined)
        setError(false)
    }
    function update(patch: Partial<Options>) {
        if (Object.entries(patch).every(([key, value]) => opts[key as keyof Options] === value)) return
        const next = { ...opts, ...patch }
        clear()
        setPage(1)
        set(next)
        if (!compact && (patch.q === undefined || patch.filter !== undefined)) saveViewState({ ...next, q: '' })
    }
    async function open(payload: WorkbenchNavigationOpenPayload) {
        setError(false)
        try {
            await navigate(payload)
        } catch {
            setError(true)
        }
    }
    function regroup(value: string) {
        const next = { ...opts, group: groups.find((g) => g === value) ?? 'assistant' }
        set(next)
        collapse([])
        saveViewState({ ...next, q: '' })
    }
    function full(key?: string) {
        void open({ target: 'workbench.view', viewKey, selectionId: key, parameters: { scope, filter, q } })
    }
    function inspect(w: ActivityWork, n = w.primary) {
        if (compact) {
            full(n.key)
            return
        }
        if (history && !n.observation && (n.kind === 'thread' || n.kind === 'task')) pin(n.key)
        select(w.key)
        choose(n.key)
    }
    function origin(work: ActivityWork, n: ActivityNode) {
        const link = n.thread || work.thread
        if (link?.conversation)
            void open({
                target: 'assistant.conversation',
                conversationId: link.conversation,
                threadId: link.id,
                xpertId: link.assistant.id,
                projectId: work.project?.id,
                preserveView: true,
                viewKey
            })
    }
    function showActions(w: ActivityWork) {
        return (
            <div className="flex flex-wrap items-center gap-2">
                {!compact && w.thread?.conversation && (
                    <Button size="sm" variant="ghost" onClick={() => origin(w, w)}>
                        {t.Origin}
                    </Button>
                )}
                <Button size="sm" onClick={() => inspect(w)}>
                    {t.Inspect}
                    <ArrowUpRight className="size-4" />
                </Button>
            </div>
        )
    }
    const tab = header?.global === false ? role : scope
    function switchTab(value: string) {
        if (header?.global) {
            const scope = scopes.find((k) => k === value)
            if (scope) update({ scope })
        } else {
            const role = roles.find((k) => k === value)
            if (role) update({ role })
        }
    }
    const current = header?.global ? scopes.filter((k) => k === 'mine' || header.canReadProjects) : []
    const limited = data?.scanLimit ? (data.limited ?? []) : []
    const unavailable = data?.incomplete.filter((source) => !limited.includes(source)) ?? []
    function sourceNames(keys: string[]) {
        const sources = { ...t.Kind, observation: t.ObservationSource, steps: t.StepSource }
        return keys.map((key) => Object.entries(sources).find(([k]) => k === key)?.[1] ?? t.Sources).join(' · ')
    }
    function emptyState() {
        if (failed) return t.Failed
        if (data?.incomplete.length) return t.IncompleteEmpty
        if (focus) return t.Gone
        if (q || filter !== 'all') return t.NoResults
        if (!data?.global) return history ? t.AssistantHistory : t.AssistantEmpty
        return history ? t.NoHistory : t.Empty
    }
    return (
        <main className="flex h-full min-h-0 w-full min-w-0 flex-col bg-background text-foreground">
            <TooltipProvider delayDuration={300}>
                <Tabs value={tab} onValueChange={switchTab} className="min-h-0 flex-1 flex-col gap-0">
                    <header className="shrink-0 border-b px-4 pt-3 sm:px-6 sm:pt-4">
                        <div className={'flex items-center gap-2.5 ' + (compact ? 'pr-10' : '')}>
                            {detail && header?.global ? (
                                <Button
                                    size="icon"
                                    variant="outline"
                                    aria-label={t.Back}
                                    title={t.Back}
                                    onClick={clear}
                                >
                                    <ArrowLeft />
                                </Button>
                            ) : (
                                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-info/10 text-info">
                                    <Activity className="size-5" aria-hidden="true" />
                                </span>
                            )}
                            <div className="min-w-0 flex-1">
                                <h1 className="truncate text-lg leading-tight font-semibold tracking-tight">
                                    {t.Title}
                                </h1>
                                <p className="mt-0.5 truncate text-xs text-muted-foreground">
                                    {header?.global ? 'Bosi' : header?.host.name || ' '}
                                </p>
                            </div>
                            {header && !compact && (
                                <span className="hidden text-xs text-muted-foreground tabular-nums sm:inline">
                                    {paused && !history ? t.UpdatesPaused : t.Synced} {time(header.observedAt)}
                                </span>
                            )}
                            <div className="flex shrink-0 items-center gap-0.5">
                                {!history && (
                                    <Button
                                        size="icon"
                                        variant={paused ? 'secondary' : 'ghost'}
                                        aria-label={paused ? t.ResumeUpdates : t.PauseUpdates}
                                        aria-pressed={paused}
                                        title={paused ? t.ResumeUpdates : t.PauseUpdates}
                                        onClick={toggle}
                                    >
                                        {paused ? <Play /> : <Pause />}
                                    </Button>
                                )}
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    aria-label={t.Refresh}
                                    title={t.Refresh}
                                    onClick={refresh}
                                    disabled={refreshing || (!data && !failed)}
                                >
                                    <RefreshCw className={refreshing ? 'motion-safe:animate-spin' : ''} />
                                </Button>
                            </div>
                        </div>
                        <TabsHeader className="mt-1.5 min-h-10 overflow-x-auto whitespace-nowrap">
                            <TabsList variant="line" aria-label={t.Title} className="shrink-0 gap-3">
                                {header?.global
                                    ? current.map((k) => (
                                          <TabsTrigger key={k} value={k} className="gap-1.5 px-1">
                                              {k === 'mine' ? <UserRound /> : <Folder />}
                                              {t[k]}
                                          </TabsTrigger>
                                      ))
                                    : header &&
                                      roles.map((k) => (
                                          <TabsTrigger key={k} value={k}>
                                              {t.Role[k]}
                                          </TabsTrigger>
                                      ))}
                            </TabsList>
                            {scope === 'projects' && (
                                <Tooltip>
                                    <TooltipTrigger asChild>
                                        <Button size="icon-xs" variant="ghost" aria-label={t.Limited}>
                                            <Info />
                                        </Button>
                                    </TooltipTrigger>
                                    <TooltipContent>{t.Limited}</TooltipContent>
                                </Tooltip>
                            )}
                            {!compact && (
                                <div className="ml-auto flex items-center gap-1">
                                    {analytics && (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => void analyze()}
                                            aria-label={analytics === 'setup' ? t.SetupAnalytics : t.Analytics}
                                            title={analytics === 'setup' ? t.SetupAnalytics : t.Analytics}
                                        >
                                            <ChartNoAxesGantt />
                                            <span className="max-md:sr-only">
                                                {analytics === 'setup' ? t.SetupAnalytics : t.Analytics}
                                            </span>
                                            <ArrowUpRight className="max-md:hidden" />
                                        </Button>
                                    )}
                                    <Button
                                        aria-pressed={history}
                                        size="sm"
                                        variant={history ? 'secondary' : 'ghost'}
                                        title={history ? t.Live : t.History}
                                        onClick={() => update({ history: !history, filter: 'all' })}
                                    >
                                        {history ? <Activity /> : <History />}
                                        <span className="max-sm:sr-only">{history ? t.Live : t.History}</span>
                                    </Button>
                                </div>
                            )}
                        </TabsHeader>
                        <Toolbar
                            t={t}
                            options={opts}
                            counts={counts}
                            detail={detail}
                            update={update}
                            regroup={regroup}
                        />
                        {!!data?.incomplete.length && (
                            <p
                                role="status"
                                className="mb-3 flex items-start gap-2 rounded-md bg-warning/10 px-3 py-2 text-xs"
                            >
                                <Info className="size-4 shrink-0 text-warning" />
                                <span>
                                    {!!unavailable.length && (
                                        <span className="block">
                                            {t.Partial} · {sourceNames(unavailable)}
                                        </span>
                                    )}
                                    {!!limited.length && (
                                        <span className="block">
                                            {t.Capped.replace('{{limit}}', String(data.scanLimit))} ·{' '}
                                            {sourceNames(limited)}
                                        </span>
                                    )}
                                </span>
                            </p>
                        )}
                        {navError && (
                            <p role="alert" className="mb-2 text-sm text-destructive">
                                {t.OpenFailed}
                            </p>
                        )}
                    </header>
                    <TabsContent value={tab} className="min-h-0">
                        <ScrollArea
                            className="h-full [&>[data-slot=scroll-area-viewport]>div]:block! [&>[data-slot=scroll-area-viewport]>div]:h-full"
                            aria-busy={!data && !failed}
                        >
                            {!data && !failed ? (
                                <LoadingRows label={t.Loading} />
                            ) : !data || !items.length ? (
                                <div
                                    role="status"
                                    className="flex min-h-56 flex-col items-center justify-center gap-3 px-6 py-12 text-center text-sm text-muted-foreground"
                                >
                                    <span className="grid size-12 place-items-center rounded-2xl bg-muted">
                                        {failed ? (
                                            <AlertCircle className="size-6 text-destructive" />
                                        ) : (
                                            <Inbox className="size-6" />
                                        )}
                                    </span>
                                    <span>{emptyState()}</span>
                                    {failed || unavailable.length ? (
                                        <Button variant="outline" size="sm" onClick={refresh}>
                                            {t.Retry}
                                        </Button>
                                    ) : q || filter !== 'all' ? (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => update({ filter: 'all', q: '' })}
                                        >
                                            {t.ResetFilters}
                                        </Button>
                                    ) : data && !data.global && !history && !focus && !compact ? (
                                        <Button variant="outline" size="sm" onClick={() => update({ history: true })}>
                                            <History />
                                            {t.ViewHistory}
                                        </Button>
                                    ) : null}
                                </div>
                            ) : compact ? (
                                <div className="px-4 pb-4">
                                    {[true, false].map((important) => {
                                        const rows = items.filter((w) => w.needsAttention === important)
                                        return rows.length ? (
                                            <section key={String(important)}>
                                                <h2 className="sticky top-0 z-[1] flex items-center gap-2 border-b bg-background py-2.5 text-xs font-medium text-muted-foreground">
                                                    {important ? (
                                                        <AlertCircle className="size-4 text-warning" />
                                                    ) : (
                                                        <Activity className="size-4 text-info" />
                                                    )}
                                                    {important ? t.Attention : t.Other}
                                                    <Badge variant="secondary" className="tabular-nums">
                                                        {rows.length}
                                                    </Badge>
                                                </h2>
                                                {rows.map((w) => (
                                                    <Button
                                                        variant="ghost"
                                                        type="button"
                                                        key={w.key}
                                                        className="group flex h-auto w-full justify-start font-normal items-center gap-3 rounded-lg px-1.5 py-3 text-left transition-colors hover:bg-muted/60"
                                                        onClick={() => inspect(w)}
                                                    >
                                                        <KindIcon kind={w.kind} label={t.Kind[w.kind]} />
                                                        <span className="min-w-0 flex-1">
                                                            <span
                                                                className="block truncate text-sm font-medium"
                                                                title={name(w, t)}
                                                            >
                                                                {name(w, t)}
                                                            </span>
                                                            <span className="mt-1 block truncate text-xs text-muted-foreground">
                                                                {w.assistant?.name || w.project?.name || t.Kind[w.kind]}
                                                            </span>
                                                            {important &&
                                                                (w.primary.slow ||
                                                                    w.primary.diagnostics ||
                                                                    w.status !== w.primary.status) && (
                                                                    <span className="mt-1 block truncate text-xs text-muted-foreground">
                                                                        {reason(w.primary, t)}
                                                                    </span>
                                                                )}
                                                        </span>
                                                        <span className="flex max-w-[48%] min-w-0 flex-col items-end gap-1">
                                                            <StateBadge n={w} t={t} />
                                                            <span className="text-xs text-muted-foreground tabular-nums">
                                                                {duration(w, data.observedAt, history)}
                                                            </span>
                                                        </span>
                                                        <ChevronRight className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground max-[360px]:hidden" />
                                                    </Button>
                                                ))}
                                            </section>
                                        ) : null
                                    })}
                                </div>
                            ) : !detail ? (
                                <ActivityTable
                                    t={t}
                                    data={data}
                                    group={group}
                                    history={history}
                                    closed={closed}
                                    collapse={collapse}
                                    expanded={expanded}
                                    expand={expand}
                                    actions={showActions}
                                />
                            ) : (
                                <div className="grid min-h-0 grid-cols-1 md:h-full md:grid-cols-[minmax(15rem,34%)_minmax(0,1fr)]">
                                    <ScrollArea className="min-h-0 min-w-0 border-b md:border-r md:border-b-0 max-md:[&>[data-slot=scroll-area-viewport]]:max-h-60 [&>[data-slot=scroll-area-viewport]>div]:block!">
                                        <aside className="p-3">
                                            {items.map((w) => (
                                                <div key={w.key}>
                                                    <Button
                                                        variant="ghost"
                                                        type="button"
                                                        className="flex h-auto w-full justify-start items-center gap-2 rounded-lg px-2 py-3 text-left text-sm hover:bg-muted aria-expanded:bg-info/10 aria-expanded:text-info"
                                                        aria-expanded={selected === w}
                                                        onClick={() => inspect(w, data.global ? w : w.primary)}
                                                    >
                                                        {selected === w ? (
                                                            <ChevronDown className="size-4" />
                                                        ) : (
                                                            <ChevronRight className="size-4" />
                                                        )}
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate font-semibold">
                                                                {name(data.global ? w : w.primary, t)}
                                                            </span>
                                                            <span className="block truncate text-xs text-muted-foreground">
                                                                {[
                                                                    w.project?.name || t.Kind[w.kind],
                                                                    !data.global && w.key !== w.primary.key
                                                                        ? name(w, t)
                                                                        : null
                                                                ]
                                                                    .filter(Boolean)
                                                                    .join(' · ')}
                                                            </span>
                                                        </span>
                                                        <Indicator n={w} />
                                                    </Button>
                                                    {w === selected && (
                                                        <div className="my-1 ml-4 border-l pl-2">
                                                            {tree.slice(1).map(({ node: step, level }) => (
                                                                <Button
                                                                    variant="ghost"
                                                                    key={step.key}
                                                                    type="button"
                                                                    aria-pressed={
                                                                        step === node || step.key === node?.key
                                                                    }
                                                                    className="my-1 flex h-auto justify-start w-full items-center gap-2 rounded-md py-2 pr-2 text-left text-sm hover:bg-muted aria-pressed:bg-info/10 aria-pressed:font-medium aria-pressed:text-info"
                                                                    style={{ paddingLeft: Math.min(level, 6) * 12 }}
                                                                    onClick={() => inspect(w, step)}
                                                                >
                                                                    <Indicator n={step} />
                                                                    <span className="truncate">{name(step, t)}</span>
                                                                </Button>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                            ))}
                                        </aside>
                                    </ScrollArea>
                                    {node && selected ? (
                                        <Detail
                                            key={node.key}
                                            n={node}
                                            work={selected}
                                            controlHostId={data.controlHostId}
                                            t={t}
                                            history={history}
                                            observed={data.observedAt}
                                            analyze={analytics === true ? analyze : undefined}
                                            origin={() => origin(selected, node)}
                                            project={() =>
                                                void open(
                                                    selected.instance
                                                        ? {
                                                              target: 'project.pipelines',
                                                              projectId: selected.project?.id,
                                                              pipelineInstanceId: selected.instance
                                                          }
                                                        : {
                                                              target: 'assistant.project',
                                                              projectId: selected.project?.id
                                                          }
                                                )
                                            }
                                        />
                                    ) : (
                                        <p className="p-6 text-sm text-muted-foreground">{t.Gone}</p>
                                    )}
                                </div>
                            )}
                        </ScrollArea>
                    </TabsContent>
                    {compact ? (
                        <Button
                            variant="ghost"
                            type="button"
                            className="flex h-auto items-center justify-between rounded-none border-t border-t-border px-5 py-4 text-sm font-medium hover:bg-muted"
                            onClick={() => full()}
                        >
                            {t.Full}
                            <ArrowUpRight className="size-4" />
                        </Button>
                    ) : (
                        data && (
                            <footer className="flex flex-wrap items-center gap-3 border-t px-6 py-3 text-sm text-muted-foreground">
                                <span className="mr-auto">{t.Count.replace('{{count}}', String(data.total))}</span>
                                {(page > 1 || page * data.pageSize < data.total) && (
                                    <Pagination className="mx-0 w-auto">
                                        <PaginationContent>
                                            <PaginationItem>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={page === 1}
                                                    onClick={() => {
                                                        clear()
                                                        setPage(page - 1)
                                                    }}
                                                >
                                                    {t.Previous}
                                                </Button>
                                            </PaginationItem>
                                            <PaginationItem aria-current="page" className="px-2 tabular-nums">
                                                {page}
                                            </PaginationItem>
                                            <PaginationItem>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={page * data.pageSize >= data.total}
                                                    onClick={() => {
                                                        clear()
                                                        setPage(page + 1)
                                                    }}
                                                >
                                                    {t.Next}
                                                </Button>
                                            </PaginationItem>
                                        </PaginationContent>
                                    </Pagination>
                                )}
                            </footer>
                        )
                    )}
                </Tabs>
            </TooltipProvider>
        </main>
    )
}

function App() {
    const [boot, setBoot] = useState<{
        defaults: Options
        selection?: string
        viewKey: string
        locale: string
        id: number
    }>()
    useEffect(
        () =>
            connect(
                ({ locale, theme, viewKey, initialQuery, viewState }, changed) => {
                    applyRemoteComponentTheme(locale, theme)
                    setBoot((previous) => {
                        if (previous && !changed && !initialQuery) return { ...previous, locale }
                        const saved = initial.safeParse(viewState)
                        const defaults = initial.parse({
                            ...(saved.success ? saved.data : {}),
                            ...initialQuery?.parameters,
                            compact: initialQuery?.parameters?.compact === true
                        })
                        return {
                            locale,
                            defaults,
                            viewKey: viewKey ?? previous?.viewKey ?? 'platform.activity-center__runs',
                            selection: initialQuery?.selectionId,
                            id: (previous?.id ?? 0) + 1
                        }
                    })
                },
                () => setBoot(undefined)
            ),
        []
    )
    return boot ? <Center key={boot.id} {...boot} /> : null
}
createRoot(document.getElementById('root')!).render(<App />)
