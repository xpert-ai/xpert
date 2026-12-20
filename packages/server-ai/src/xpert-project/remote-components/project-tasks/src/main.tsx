import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { GitBranch, ChartNoAxesGantt, Columns3, RefreshCw, LoaderCircle, Workflow, Clock3 } from '@/icons/hugeicons'
import {
    Button,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    TabsContent,
    TooltipProvider,
    Dialog,
    DialogContent,
    DialogHeader,
    Accordion,
    AccordionItem,
    AccordionTrigger,
    AccordionContent,
    DialogTitle,
    DialogDescription,
    AlertDialog,
    AlertDialogContent,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogHeader,
    AlertDialogFooter,
    AlertDialogCancel,
    AlertDialogAction
} from '@xpert-ai/shadcn-ui'
import { forecastProjectTasks } from '@xpert-ai/contracts'
import {
    connect,
    request,
    saveTaskViewState,
    getTaskViewState,
    graphSchema,
    type Graph,
    type Node,
    type PipelineFocus
} from './bridge'
import { texts, dateTime } from './i18n'
import { buildRows, filteredTasks, initialFilters, type View, type Grouping, type Sort } from './model'
import { Toolbar, type Fields } from './toolbar'
import type { TimelineControlsProps } from './timeline-controls'
import { TaskTable, TaskBoard } from './task-views'
import { Gantt } from './gantt'
import { TaskFooter } from './task-footer'
import { useTaskColumns } from './columns'
import { TaskDetail, type DetailDraft } from './task-detail'
import { Empty, IconButton } from './ui'
import { ExecutionTimeline, type TimelineFocus } from './pipeline/timeline'
import { PipelineView } from './pipeline/view'
import { pipelineTexts } from './pipeline/i18n'
import { useViewVisible } from './view-visibility'
import { GraphAvatarCache } from './graph-avatars'
import { ErrorNotice } from './error-notice'

function App() {
    const visible = useViewVisible()
    const avatarCache = useRef(new GraphAvatarCache())
    const [locale, setLocale] = useState('en-US'),
        [ready, setReady] = useState(false)
    const [graph, setGraph] = useState<Graph | null>(null),
        [error, setError] = useState<string | null>(null)
    const [pipelineSelected, setPipelineSelected] = useState(false)
    const [executionSelected, setExecutionSelected] = useState(false)
    const [executionFocus, setExecutionFocus] = useState<TimelineFocus>()
    const [configurePipeline, setConfigurePipeline] = useState(false)
    const [pipelineFocus, setPipelineFocus] = useState<PipelineFocus>({})
    const [detailGraph, setDetailGraph] = useState<Graph | null>(null)
    const [refreshing, setRefreshing] = useState(false),
        [updatedAt, setUpdatedAt] = useState<string | null>(null)
    const [view, setView] = useState<View>('tree'),
        [timelineGrouping, setTimelineGrouping] = useState<Grouping>('hierarchy'),
        [taskGrouping, setTaskGrouping] = useState<Grouping>('hierarchy')
    const grouping = view === 'tree' ? taskGrouping : timelineGrouping
    const setGrouping = view === 'tree' ? setTaskGrouping : setTimelineGrouping
    const [filters, setFilters] = useState(initialFilters),
        [sort, setSort] = useState<Sort>('source')
    const [fields, setFields] = useState<Fields>({ status: true, assignee: true, attempts: true, dates: true })
    const hierarchyCollapse = useState(() => new Set<string>())
    const stageCollapse = useState(() => new Set<string>())
    const groupedByStage = view !== 'board' && grouping === 'pipelineStage'
    const [collapsed, setCollapsed] = groupedByStage ? stageCollapse : hierarchyCollapse
    const [selected, setSelected] = useState<string | null>(null)
    const [dirty, setDirty] = useState(false),
        [nextSelection, setNextSelection] = useState<{ id: string | null } | null>(null)
    const [now, setNow] = useState(Date.now())
    const detailTrigger = useRef<HTMLElement | null>(null)
    const indexVersion = useRef<string | undefined>(undefined)
    const loading = useRef<number | null>(null),
        generation = useRef(0)
    const detailDraft = useRef<DetailDraft | null>(null)
    const columns = useTaskColumns()
    const t = texts(locale)
    useEffect(
        () =>
            connect((locale, entry) => {
                setLocale(locale)
                const showTime =
                    entry.tab === 'execution' ||
                    (entry.pipeline && entry.focus.pipelineMode === 'time' && !entry.focus.pipelineNodeId)
                setPipelineSelected(entry.pipeline && !showTime)
                setExecutionSelected(showTime)
                setExecutionFocus(
                    showTime && entry.focus.pipelineMode === 'time' && entry.focus.pipelineInstanceId
                        ? {
                              instanceId: entry.focus.pipelineInstanceId,
                              roundId: entry.focus.pipelineRoundId,
                              lane: entry.focus.pipelineLane
                          }
                        : undefined
                )
                // Legacy bookmarks and saved views opened the flat task list.
                if (entry.tab === 'all') {
                    setView('tree')
                    setTaskGrouping('none')
                } else if (entry.tab && entry.tab !== 'pipeline' && entry.tab !== 'execution') setView(entry.tab)
                if (entry.focus.taskId) setSelected(entry.focus.taskId)
                setConfigurePipeline(entry.configure)
                setPipelineFocus(entry.focus)
                setReady(true)
            }, resetContext),
        []
    )
    const load = useCallback(async () => {
        if (loading.current !== null) return
        setRefreshing(true)
        const current = ++generation.current
        loading.current = current
        try {
            const query = avatarCache.current.query()
            const response = await request('requestData', {
                query: pipelineSelected
                    ? { parameters: { contractVersion: 2, resource: 'context' } }
                    : { parameters: { ...query.parameters, knownVersion: indexVersion.current } }
            })
            if (current !== generation.current) return
            if (pipelineSelected) {
                const context = z
                    .object({
                        item: z.object({
                            projectId: z.string(),
                            projectTitle: z.string().optional(),
                            canEditPlan: z.boolean()
                        })
                    })
                    .parse(response)
                setGraph(
                    (previous) =>
                        previous ?? { ...context.item, tasks: [], executions: [], diagnostics: [], cursor: '' }
                )
                setError(null)
                return
            }
            if (z.object({ notModified: z.literal(true) }).safeParse(response).success) {
                setError(null)
                setUpdatedAt(new Date().toISOString())
                return
            }
            const result = { item: avatarCache.current.read(response) }
            indexVersion.current = result.item.cursor
            setGraph((previous) =>
                previous?.cursor === result.item.cursor && previous.canEditPlan === result.item.canEditPlan
                    ? previous
                    : result.item
            )
            setError(null)
            setUpdatedAt(new Date().toISOString())
        } catch (error) {
            if (current === generation.current) setError(error instanceof Error ? error.message : String(error))
        } finally {
            if (loading.current === current) {
                loading.current = null
                setRefreshing(false)
            }
        }
    }, [pipelineSelected])
    useEffect(() => {
        if (!ready || !visible) return
        void load()
        if (pipelineSelected)
            return () => {
                generation.current++
                loading.current = null
            }
        const timer = window.setInterval(() => {
            setNow(Date.now())
            if (!document.hidden) void load()
        }, 5000)
        const visibility = () => {
            if (!document.hidden) void load()
        }
        document.addEventListener('visibilitychange', visibility)
        return () => {
            window.clearInterval(timer)
            document.removeEventListener('visibilitychange', visibility)
            generation.current++
            loading.current = null
        }
    }, [ready, visible, load, pipelineSelected])
    const onGraph = (graph: Graph) => {
        generation.current++
        indexVersion.current = undefined
        loading.current = null
        setGraph(graph)
        setUpdatedAt(new Date().toISOString())
    }
    const rows = useMemo(
        () => buildRows(graph?.tasks ?? [], filters, grouping, collapsed, sort, locale),
        [graph, filters, grouping, collapsed, sort, locale]
    )
    const matches = useMemo(() => filteredTasks(graph?.tasks ?? [], filters, sort), [graph, filters, sort])
    const forecast = useMemo(() => {
        try {
            return { items: forecastProjectTasks(graph?.tasks ?? []), error: null }
        } catch (error) {
            return { items: [], error: error instanceof Error ? error.message : String(error) }
        }
    }, [graph])
    const choose = (id: string | null) => {
        if (id === selected) return
        if (!selected && id)
            detailTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
        if (dirty) setNextSelection({ id })
        else {
            detailDraft.current = null
            setSelected(id)
        }
    }
    const select = (task: Node) => {
        setDetailGraph(null)
        choose(task.id)
    }
    const selectedGraph = detailGraph ?? graph
    const task = selectedGraph?.tasks.find((task) => task.id === selected)
    const toggle = (id: string) =>
        setCollapsed((previous) => {
            const next = new Set(previous)
            next.has(id) ? next.delete(id) : next.add(id)
            return next
        })
    const detail = selectedGraph && task && (
        <TaskDetail
            key={task.id}
            graph={selectedGraph}
            task={task}
            t={t}
            locale={locale}
            select={(task) => choose(task.id)}
            onGraph={onGraph}
            onDirty={setDirty}
            draftRef={detailDraft}
        />
    )
    const icons = { tree: GitBranch, gantt: ChartNoAxesGantt, board: Columns3 }
    const toolbar = (timeline?: TimelineControlsProps) => (
        <Toolbar
            locale={locale}
            t={t}
            tasks={graph?.tasks ?? []}
            view={view}
            filters={filters}
            setFilters={(next) => {
                setFilters(next)
                if (groupedByStage) setCollapsed(new Set())
            }}
            grouping={grouping}
            setGrouping={setGrouping}
            sort={sort}
            setSort={setSort}
            fields={fields}
            setFields={setFields}
            collapseAll={() => {
                if (!groupedByStage) {
                    setCollapsed(new Set(graph?.tasks.map((task) => task.id)))
                    return
                }
                const expanded = buildRows(graph?.tasks ?? [], filters, grouping, new Set(), sort, locale)
                setCollapsed(new Set(expanded.map((row) => (row.type === 'group' ? row.id : row.task.id))))
            }}
            expandAll={() => setCollapsed(new Set())}
            timeline={timeline}
        />
    )
    return (
        <TooltipProvider>
            <main
                aria-label={`${graph?.projectTitle || t.project} · ${t.title}`}
                className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background font-sans text-foreground"
            >
                <Tabs
                    value={pipelineSelected ? 'pipeline' : executionSelected ? 'execution' : view}
                    onValueChange={(value) => {
                        if (
                            value !== 'tree' &&
                            value !== 'gantt' &&
                            value !== 'board' &&
                            value !== 'pipeline' &&
                            value !== 'execution'
                        )
                            return
                        setExecutionSelected(value === 'execution')
                        setPipelineSelected(value === 'pipeline')
                        if (value === 'pipeline') setPipelineFocus(getTaskViewState())
                        else if (value === 'execution') setExecutionFocus(undefined)
                        else setView(value)
                        saveTaskViewState({ initialTab: value, pipelineMode: 'stage' })
                    }}
                    className="min-h-0 min-w-0 flex-1 gap-0"
                >
                    <TabsHeader className="@container px-3">
                        <TabsList variant="line" aria-label={t.viewLabel} className="grid min-w-0 flex-1 grid-cols-5">
                            {(['tree', 'gantt', 'board'] as const).map((value) => {
                                const Icon = icons[value]
                                return (
                                    <TabsTrigger
                                        key={value}
                                        value={value}
                                        aria-label={t[value]}
                                        title={t[value]}
                                        className="min-w-0"
                                    >
                                        <Icon />
                                        <span className="hidden truncate @[34rem]:inline">{t[value]}</span>
                                    </TabsTrigger>
                                )
                            })}
                            <TabsTrigger
                                value="pipeline"
                                aria-label={pipelineTexts(locale).title}
                                title={pipelineTexts(locale).title}
                                className="min-w-0"
                            >
                                <Workflow />
                                <span className="hidden truncate @[34rem]:inline">{pipelineTexts(locale).title}</span>
                            </TabsTrigger>
                            <TabsTrigger
                                value="execution"
                                aria-label={pipelineTexts(locale).timeline}
                                title={pipelineTexts(locale).timeline}
                                className="min-w-0"
                            >
                                <Clock3 />
                                <span className="hidden truncate @[34rem]:inline">
                                    {pipelineTexts(locale).timeline}
                                </span>
                            </TabsTrigger>
                        </TabsList>
                        <IconButton
                            label={t.refresh}
                            tooltip={`${t.refresh} · ${t.updated} ${dateTime(updatedAt, locale, true)}`}
                            className="shrink-0"
                            disabled={refreshing || !ready}
                            onClick={() => void load()}
                        >
                            <RefreshCw className={refreshing ? 'motion-safe:animate-spin' : undefined} />
                        </IconButton>
                    </TabsHeader>
                    <ErrorNotice
                        message={error}
                        label={t.title}
                        closeLabel={pipelineTexts(locale).close}
                        retryLabel={t.refresh}
                        onRetry={() => void load()}
                    />
                    {!!graph?.diagnostics.length && (
                        <Accordion type="single" collapsible className="px-4">
                            <AccordionItem value="diagnostics">
                                <AccordionTrigger>
                                    {t.diagnostics} · {graph.diagnostics.length}
                                </AccordionTrigger>
                                <AccordionContent>
                                    {graph.diagnostics.map((item) => (
                                        <p key={item.providerKey} className="py-1 text-destructive">
                                            {item.message}
                                        </p>
                                    ))}
                                </AccordionContent>
                            </AccordionItem>
                        </Accordion>
                    )}
                    {!executionSelected && forecast.error && (
                        <p role="alert" className="border-b px-4 py-2 text-xs text-destructive">
                            {t.scheduleError}: {forecast.error}
                        </p>
                    )}
                    {!executionSelected && !pipelineSelected && (view !== 'gantt' || !graph) && toolbar()}
                    <div className="flex min-h-0 min-w-0 flex-1">
                        <TabsContent
                            value={pipelineSelected ? 'pipeline' : executionSelected ? 'execution' : view}
                            className="m-0 flex min-h-0 min-w-0 flex-1 flex-col"
                        >
                            {pipelineSelected ? (
                                <PipelineView
                                    key={`${graph?.projectId}:${pipelineFocus.pipelineInstanceId}:${pipelineFocus.pipelineRoundId}:${pipelineFocus.pipelineNodeId}`}
                                    initialFocus={pipelineFocus}
                                    locale={locale}
                                    projectId={graph?.projectId}
                                    initialConfigure={configurePipeline}
                                    onTask={(task, data) => {
                                        setDetailGraph(data)
                                        choose(task.id)
                                    }}
                                />
                            ) : !graph ? (
                                <Empty title={error ? t.error : t.loading} />
                            ) : executionSelected ? (
                                graph.cursor || graph.tasks.length ? (
                                    <ExecutionTimeline
                                        key={graph.projectId}
                                        graph={graph}
                                        focus={executionFocus}
                                        locale={locale}
                                        updatedAt={updatedAt}
                                        syncFailed={!!error}
                                        onTask={(id) => {
                                            setDetailGraph(null)
                                            choose(id)
                                        }}
                                        onError={setError}
                                    />
                                ) : (
                                    <Empty title={error ? t.error : t.loading} />
                                )
                            ) : view === 'gantt' ? (
                                <Gantt
                                    empty={
                                        !graph.tasks.length ? (
                                            <Empty title={t.empty} hint={t.emptyHint} />
                                        ) : !matches.length ? (
                                            <Empty title={t.noResults}>
                                                <Button variant="outline" onClick={() => setFilters(initialFilters)}>
                                                    {t.clear}
                                                </Button>
                                            </Empty>
                                        ) : undefined
                                    }
                                    graph={graph}
                                    rows={rows}
                                    selected={selected}
                                    select={select}
                                    collapsed={collapsed}
                                    toggle={toggle}
                                    t={t}
                                    locale={locale}
                                    fields={fields}
                                    grouping={grouping}
                                    columns={columns}
                                    onError={setError}
                                    renderToolbar={toolbar}
                                    forecasts={forecast.items}
                                    now={now}
                                />
                            ) : !graph.tasks.length ? (
                                <Empty title={t.empty} hint={t.emptyHint} />
                            ) : !matches.length ? (
                                <Empty title={t.noResults}>
                                    <Button variant="outline" onClick={() => setFilters(initialFilters)}>
                                        {t.clear}
                                    </Button>
                                </Empty>
                            ) : view === 'board' ? (
                                <TaskBoard
                                    graph={graph}
                                    tasks={matches}
                                    presentationKey={JSON.stringify([filters, sort])}
                                    selected={selected}
                                    select={select}
                                    t={t}
                                    locale={locale}
                                    onError={setError}
                                />
                            ) : (
                                <TaskTable
                                    graph={graph}
                                    rows={rows}
                                    selected={selected}
                                    select={select}
                                    collapsed={collapsed}
                                    toggle={toggle}
                                    t={t}
                                    locale={locale}
                                    fields={fields}
                                    grouping={grouping}
                                    columns={columns}
                                    onError={setError}
                                />
                            )}
                            {!executionSelected && !pipelineSelected && (
                                <TaskFooter
                                    visible={matches.length}
                                    total={graph?.tasks.length ?? 0}
                                    completed={matches.filter((task) => task.status === 'done').length}
                                    legend={view === 'gantt' && !!graph?.tasks.length}
                                    t={t}
                                />
                            )}
                        </TabsContent>
                    </div>
                </Tabs>
                <Dialog
                    open={!!task}
                    onOpenChange={(open) => {
                        if (!open) choose(null)
                    }}
                >
                    <DialogContent
                        className="flex max-h-[90dvh] min-h-0 flex-col overflow-hidden sm:max-w-4xl"
                        aria-describedby="task-dialog-description"
                        onCloseAutoFocus={(event) => {
                            event.preventDefault()
                            if (detailTrigger.current?.isConnected) detailTrigger.current.focus()
                        }}
                    >
                        <DialogHeader>
                            <DialogTitle>{t.details}</DialogTitle>
                            <DialogDescription id="task-dialog-description">{t.subtitle}</DialogDescription>
                        </DialogHeader>
                        {detail}
                    </DialogContent>
                </Dialog>
                <AlertDialog
                    open={!!nextSelection}
                    onOpenChange={(open) => {
                        if (!open) setNextSelection(null)
                    }}
                >
                    <AlertDialogContent>
                        <AlertDialogHeader>
                            <AlertDialogTitle>{t.discardTitle}</AlertDialogTitle>
                            <AlertDialogDescription>{t.discardHint}</AlertDialogDescription>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                            <AlertDialogCancel>{t.keepEditing}</AlertDialogCancel>
                            <AlertDialogAction
                                onClick={() => {
                                    setDirty(false)
                                    detailDraft.current = null
                                    setSelected(nextSelection?.id ?? null)
                                    setNextSelection(null)
                                }}
                            >
                                {t.discard}
                            </AlertDialogAction>
                        </AlertDialogFooter>
                    </AlertDialogContent>
                </AlertDialog>
            </main>
        </TooltipProvider>
    )
}
const root = createRoot(document.getElementById('root')!)
let contextRevision = 0
function resetContext() {
    root.render(<App key={++contextRevision} />)
}
root.render(<App />)
