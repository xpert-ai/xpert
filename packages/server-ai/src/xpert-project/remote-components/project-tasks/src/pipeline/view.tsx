import { viewPermissions, pipelinePermissions } from '../permissions'
import { participantBlocked, participantNeedsAttention } from './participants'
import { participantTexts } from './participant-i18n'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { useViewVisible } from '../view-visibility'
import { PipelineNodeDialog } from './node-dialog'
import { PipelineHeading } from './pipeline-heading'
import { usePipelineContext } from './context'
import { LaneDetails } from './lane-details'
import { nextActionableNode, blockedNodes } from './selection'
import { ClockButton } from './metrics-ui'
import { fmt } from './cycle-metrics'
import { BarChart3, RotateCcw } from '@/icons/hugeicons'
import { PipelineStatistics } from './statistics'
import { PipelineAnalytics } from './analytics'
import { PipelineAttentionList } from './attention-list'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { pipelineConfigurationTexts } from './configuration-i18n'
import { RefreshCw, Settings2 } from '@/icons/hugeicons'
import { Button, Badge, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '@xpert-ai/shadcn-ui'
import { saveTaskViewState, type Graph, type Node, type PipelineFocus } from '../bridge'
import { dateTime } from '../i18n'
import { pipelineTexts } from './i18n'
import {
    listPipelines,
    readPipeline,
    localizePipelineGraph,
    readPipelineRounds,
    type PipelineRoundSummary,
    refreshPipeline,
    nextPipelineRound,
    type PipelineGraph,
    type PipelineSummary
} from './bridge'
import { approvalStageMap } from './approval-steps'
import { Swimlane } from './swimlane'
import { PipelineLifecycle } from './lifecycle'
import { PipelineConfiguration } from './configuration'
import { PipelineEmpty } from './empty'
import { ProviderTemplateDialog } from './provider-template'
import type { NodeDetailTab } from './approval-result'
import { openProjectWorkspace } from './navigation'

export function PipelineView({
    locale,
    onTask,
    projectId,
    initialConfigure = false,
    initialFocus = {}
}: {
    locale: string
    projectId?: string
    initialConfigure?: boolean
    initialFocus?: PipelineFocus
    onTask: (task: Node, graph: Graph) => void
}) {
    const visible = useViewVisible()
    const canConfigure = viewPermissions.can('pipeline.catalog')
    const canNavigate = viewPermissions.can('workspace.open')
    const t = pipelineTexts(locale)
    const [statTab, setStatTab] = useState<number | null>(null)
    const [items, setItems] = useState<PipelineSummary[]>([]),
        [next, setNext] = useState<string | null>(null)
    const [instanceId, setInstanceId] = useState<string | null>(initialFocus.pipelineInstanceId ?? null),
        [graph, setGraph] = useState<PipelineGraph | null>(null)
    const [roundId, setRoundId] = useState(initialFocus.pipelineRoundId ?? ''),
        [rounds, setRounds] = useState<PipelineRoundSummary[]>([]),
        [roundNext, setRoundNext] = useState<string | null>(null)
    const [lane, setLane] = useState(initialFocus.pipelineLane ?? '')
    const [{ id: selected, tab: initialNodeTab }, setNodeDetail] = useState<{ id: string | null; tab: NodeDetailTab }>({
        id: initialFocus.pipelineReturn === 'canvas' ? null : (initialFocus.pipelineNodeId ?? null),
        tab: initialFocus.pipelineReturn === 'detail' ? 'attempts' : 'overview'
    })
    const setSelected = (id: string | null, tab: NodeDetailTab = 'overview') => setNodeDetail({ id, tab })
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false),
        [loaded, setLoaded] = useState(false),
        [now, setNow] = useState(Date.now())
    const [actionBusy, setActionBusy] = useState(false)
    const [configurationRevision, setConfigurationRevision] = useState(0)
    const [selectedLane, setSelectedLane] = useState(initialFocus.selectedLane ?? '')
    const [expandApprovalSteps, setExpandApprovalSteps] = useState(initialFocus.showApprovalSteps)
    const [onlyBlocked, setOnlyBlocked] = useState(initialFocus.onlyBlocked ?? false),
        [detailLane, setDetailLane] = useState('')
    const [focusNode, setFocusNode] = useState<string | null>(
        initialFocus.pipelineReturn === 'canvas' ? (initialFocus.pipelineNodeId ?? null) : null
    )
    const stageMap = useMemo(() => graph && approvalStageMap(graph, locale), [graph, locale])
    // Older views can point to a service lane without an explicit expansion preference.
    const showApprovalSteps =
        expandApprovalSteps ??
        graph?.definition.lanes.some(
            ({ key }) =>
                graph.instance.id === initialFocus.pipelineInstanceId &&
                (key === initialFocus.pipelineLane || key === initialFocus.selectedLane) &&
                !stageMap?.graph.definition.lanes.some((lane) => lane.key === key)
        )
    useEffect(() => {
        saveTaskViewState({
            pipelineInstanceId: instanceId ?? undefined,
            pipelineRoundId: roundId || undefined,
            pipelineMode: 'stage',
            pipelineLane: lane,
            selectedLane,
            showApprovalSteps,
            onlyBlocked
        })
    }, [instanceId, roundId, lane, selectedLane, showApprovalSteps, onlyBlocked])
    const catalogLoaded = useRef(false)
    const historyFirst = useRef<string | null>(null)
    const nextRequest = useRef<{ key: string; id: string } | null>(null)
    const generation = useRef(0),
        loading = useRef<number | null>(null)
    const load = useCallback(
        async (includeCatalog = false) => {
            if (loading.current === generation.current) return false
            const revision = generation.current
            loading.current = revision
            setBusy(true)
            try {
                if (!instanceId || includeCatalog || !catalogLoaded.current) {
                    const page = await listPipelines()
                    if (revision !== generation.current) return
                    setItems((previous) => {
                        const current = previous.find((item) => item.id === instanceId)
                        return current && !page.items.some((item) => item.id === current.id)
                            ? [...page.items, current]
                            : page.items
                    })
                    setNext(page.next)
                    // Poll callbacks retain their original closure; catalog readiness must survive it.
                    catalogLoaded.current = true
                    setLoaded(true)
                    if (!instanceId && page.items[0]) setInstanceId(page.items[0].id)
                }
                if (instanceId) {
                    const [data, history] = await Promise.all([
                        readPipeline(instanceId, roundId || undefined).then((value) =>
                            localizePipelineGraph(value, locale)
                        ),
                        readPipelineRounds(instanceId)
                    ])
                    if (revision !== generation.current) return
                    if (historyFirst.current !== history.items[0]?.id) {
                        historyFirst.current = history.items[0]?.id ?? null
                        setRounds((previous) => {
                            const selected = previous.find((item) => item.id === roundId)
                            return selected && !history.items.some((item) => item.id === selected.id)
                                ? [...history.items, selected]
                                : history.items
                        })
                        setRoundNext(history.next)
                    }
                    if (roundId && history.items.some((item) => item.id === roundId && item.current)) {
                        setRoundId('')
                        return
                    }
                    setLoaded(true)
                    setItems((items) =>
                        items.some((item) => item.id === data.instance.id) ? items : [data.instance, ...items]
                    )
                    setGraph((previous) => (previous?.cursor === data.cursor ? previous : data))
                }
                setError(null)
                return true
            } catch (error) {
                if (revision === generation.current) setError(error instanceof Error ? error.message : String(error))
                return false
            } finally {
                if (loading.current === revision) loading.current = null
                if (revision === generation.current) setBusy(false)
            }
        },
        [instanceId, roundId, locale]
    )
    useEffect(() => {
        if (!visible) return
        generation.current++
        void load()
        const tick = window.setInterval(() => {
            setNow(Date.now())
            if (!document.hidden) void load()
        }, 5000)
        return () => {
            generation.current++
            window.clearInterval(tick)
        }
    }, [load, visible])
    const reloadResponsibilities = async () => {
        if ((await load(true)) !== true) throw new Error(t.actionFailed)
    }
    const more = async () => {
        if (!next) return
        const revision = generation.current
        setBusy(true)
        try {
            const page = await listPipelines(next)
            if (revision !== generation.current) return
            setItems((items) => [
                ...items,
                ...page.items.filter((item) => !items.some((previous) => previous.id === item.id))
            ])
            setNext(page.next)
        } catch (error) {
            if (revision === generation.current) setError(error instanceof Error ? error.message : String(error))
        } finally {
            if (revision === generation.current) setBusy(false)
        }
    }
    const compact = !onlyBlocked && !showApprovalSteps
    const displayed = compact ? stageMap?.graph : graph
    const visibleLane = displayed?.definition.lanes.some((l) => l.key === lane) ? lane : ''
    const responsibilityIssues =
        graph?.responsibilities?.participants.filter((item) => participantNeedsAttention(graph, item)) ?? []
    const openResponsibilities = () => {
        const role =
            responsibilityIssues[0]?.roleKey ??
            graph?.responsibilities?.participants.find((item) => item.kind === 'human')?.roleKey
        setDetailLane(
            graph?.definition.lanes.find((lane) => lane.roleKey === role)?.key ?? graph?.definition.lanes[0]?.key ?? ''
        )
    }
    const node = graph?.nodes.find((node) => node.id === selected)
    usePipelineContext(graph, node)
    const refresh = async () => {
        if (!instanceId) {
            setConfigurationRevision((value) => value + 1)
            return load()
        }
        setBusy(true)
        try {
            if (viewPermissions.can('pipeline.refresh')) await refreshPipeline(instanceId)
            await load(true)
        } catch (error) {
            setError(error instanceof Error ? error.message : String(error))
        } finally {
            setBusy(false)
        }
    }
    const nextNode = graph && nextActionableNode(graph)
    const canStartRound = pipelinePermissions(graph).can('pipeline.nextRound')
    const counts = graph?.statistics
    const businessCounts = counts?.business ?? counts?.work
    const nextRound = async () => {
        if (!graph || actionBusy) return
        const key = `${graph.instance.id}:${graph.instance.revision}`
        if (nextRequest.current?.key !== key) nextRequest.current = { key, id: createSecureUuid() }
        setActionBusy(true)
        try {
            await nextPipelineRound(graph, nextRequest.current.id)
            await load()
            setError(null)
        } catch {
            setError(t.actionFailed)
        } finally {
            setActionBusy(false)
        }
    }
    const status = graph && counts && businessCounts && (
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1 whitespace-nowrap py-1.5 text-xs text-muted-foreground">
            <ClockButton graph={graph} copy={{ t, locale }} onClick={() => setStatTab(0)} />
            <span className="h-4 border-l" aria-hidden />
            <span>
                <i className="mr-1 inline-block size-1.5 rounded-full bg-success" />
                {businessCounts.completed} {t.completed}
            </span>
            <span className="text-primary">
                {businessCounts.running} {t.running}
            </span>
            <span>
                {counts.needsYou} {t.needsYou}
            </span>
            <span className={businessCounts.blocked ? 'text-destructive' : ''}>
                {businessCounts.blocked} {t.blocked}
            </span>
            {counts.attempts.retries > 0 && (
                <Button
                    type="button"
                    variant="link"
                    size="sm"
                    className="text-xs text-warning"
                    onClick={() => setStatTab(1)}
                >
                    <RotateCcw className="size-3.5" />
                    {fmt(t.retryBadge, { count: counts.attempts.retries })}
                </Button>
            )}
            <span className="ml-auto truncate">
                {t.updated}{' '}
                {dateTime(
                    graph!.historical && graph!.snapshotAt ? graph!.snapshotAt : graph!.instance.updatedAt,
                    locale
                )}
            </span>
        </div>
    )
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" role="region" aria-label={t.title}>
            <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
                <PipelineHeading
                    title={graph?.definition.title}
                    items={items}
                    instanceId={instanceId}
                    hasMore={!!next}
                    busy={busy}
                    locale={locale}
                    onSelect={(item) => {
                        if (item.id === instanceId) return
                        setItems((items) => (items.some(({ id }) => id === item.id) ? items : [...items, item]))
                        setGraph(null)
                        setSelected(null)
                        setSelectedLane('')
                        setLane('')
                        setRoundId('')
                        setRounds([])
                        historyFirst.current = null
                        setInstanceId(item.id)
                    }}
                    onMore={() => void more()}
                />
                {graph && (
                    <Badge
                        variant="secondary"
                        className={graph.runState === 'completed' ? 'bg-success/10 text-success' : ''}
                    >
                        {t[graph.runState]}
                    </Badge>
                )}
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    {graph?.statistics && (
                        <>
                            <Button size="sm" onClick={() => setStatTab(0)}>
                                <BarChart3 />
                                {t.statistics}
                            </Button>
                            <PipelineStatistics
                                key={graph.roundId}
                                graph={graph}
                                locale={locale}
                                t={t}
                                tab={statTab}
                                setTab={setStatTab}
                            />
                        </>
                    )}
                    <PipelineAnalytics locale={locale} t={t} projectTitle={graph?.tasks?.projectTitle} />
                </div>
                {graph && (
                    <PipelineAttentionList
                        graph={graph}
                        t={t}
                        onSelect={(id) => {
                            setLane('')
                            setOnlyBlocked(false)

                            setSelected(id)
                        }}
                    />
                )}
                <div className="-my-1 basis-full" aria-hidden />
                {graph && (
                    <Select
                        value={roundId || '__current'}
                        onValueChange={(id) => {
                            if (id === '__more' && roundNext && instanceId) {
                                const revision = generation.current
                                void readPipelineRounds(instanceId, roundNext)
                                    .then((page) => {
                                        if (revision !== generation.current) return
                                        setRounds((previous) => [
                                            ...previous,
                                            ...page.items.filter(
                                                (item) => !previous.some((saved) => saved.id === item.id)
                                            )
                                        ])
                                        setRoundNext(page.next)
                                    })
                                    .catch(() => setError(t.actionFailed))
                                return
                            }
                            setGraph(null)
                            setSelected(null)
                            setRoundId(id === '__current' ? '' : id)
                        }}
                    >
                        <SelectTrigger className="w-52" aria-label={t.history}>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="__current">{t.scope}</SelectItem>
                            {rounds
                                .filter((item) => !item.current)
                                .map((item) => (
                                    <SelectItem key={item.id} value={item.id}>
                                        {t.round} {item.sequence} · {dateTime(item.createdAt, locale)}
                                    </SelectItem>
                                ))}
                            {roundNext && <SelectItem value="__more">{t.more}</SelectItem>}
                        </SelectContent>
                    </Select>
                )}
                {graph && (
                    <Button
                        variant={onlyBlocked ? 'secondary' : 'ghost'}
                        size="sm"
                        aria-pressed={onlyBlocked}
                        onClick={() => {
                            setOnlyBlocked((value) => !value)

                            setLane('')
                            setSelected(null)
                            setFocusNode(!onlyBlocked ? (blockedNodes(graph)[0]?.id ?? null) : null)
                        }}
                    >
                        {t.onlyBlocked}
                    </Button>
                )}
                {graph && (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={!nextNode}
                        title={!nextNode ? t.noActionable : nextNode.projection.title}
                        onClick={() => {
                            if (nextNode) {
                                setOnlyBlocked(false)
                                setLane('')

                                setSelected(nextNode.id)
                            }
                        }}
                    >
                        {t.nextActionable}
                    </Button>
                )}
                <div className="flex-1" />
                {projectId && (
                    <Button
                        disabled={!canNavigate}
                        title={canNavigate ? undefined : t.readOnlyHint}
                        className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            void openProjectWorkspace(
                                projectId,
                                'application',
                                t.actionFailed,
                                undefined,
                                instanceId || undefined,
                                graph?.roundId || undefined
                            ).catch(() => setError(t.actionFailed))
                        }}
                    >
                        {t.applicationWorkspace}
                    </Button>
                )}
                {!canConfigure ? (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled
                        title={t.readOnlyHint}
                        className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                    >
                        <Settings2 />
                        {pipelineConfigurationTexts(locale).configure}
                    </Button>
                ) : graph?.instance.id === instanceId ? (
                    graph.definition.executionAuthority === 'provider' ? (
                        <ProviderTemplateDialog
                            locale={locale}
                            projectId={projectId}
                            pipeline={graph}
                            initialOpen={initialConfigure}
                        />
                    ) : (
                        <PipelineConfiguration
                            locale={locale}
                            projectId={projectId}
                            initialOpen={initialConfigure}
                            onConfigured={() => setConfigurationRevision((value) => value + 1)}
                            onResponsibilities={graph?.responsibilities ? openResponsibilities : undefined}
                        />
                    )
                ) : (
                    !instanceId &&
                    loaded && (
                        <PipelineConfiguration
                            locale={locale}
                            projectId={projectId}
                            initialOpen={initialConfigure}
                            onConfigured={() => setConfigurationRevision((value) => value + 1)}
                            onResponsibilities={graph?.responsibilities ? openResponsibilities : undefined}
                        />
                    )
                )}
                {graph?.responsibilities && (
                    <Button variant="outline" size="sm" onClick={openResponsibilities}>
                        {participantTexts(locale).title}
                    </Button>
                )}
                {!!responsibilityIssues.length && graph && (
                    <p className="basis-full text-sm text-warning" role="status">
                        {participantTexts(locale).warning} · {responsibilityIssues.length} ·{' '}
                        {responsibilityIssues.some((item) => participantBlocked(graph, item))
                            ? participantTexts(locale).blocked
                            : participantTexts(locale).later}
                    </p>
                )}
                {graph && (
                    <PipelineLifecycle
                        graph={graph}
                        t={t}
                        reload={async () => {
                            await load()
                        }}
                    />
                )}
                {graph?.instance.authority === 'platform' && graph.round.state === 'awaiting_new_subject' && (
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={actionBusy || graph.dispatchEnabled === false || !canStartRound}
                        title={!canStartRound ? t.readOnlyHint : undefined}
                        className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                        onClick={() => void nextRound()}
                    >
                        {t.nextRound}
                    </Button>
                )}
                {!onlyBlocked && !!stageMap?.steps.size && (
                    <Button
                        size="sm"
                        variant={showApprovalSteps ? 'secondary' : 'outline'}
                        aria-pressed={showApprovalSteps}
                        onClick={() => {
                            setExpandApprovalSteps(!showApprovalSteps)
                            if (showApprovalSteps) {
                                const lanes = stageMap.graph.definition.lanes
                                if (!lanes.some((item) => item.key === lane)) setLane('')
                                if (!lanes.some((item) => item.key === selectedLane)) setSelectedLane('')
                            }
                        }}
                    >
                        {t.showApprovalSteps}
                    </Button>
                )}
                {graph && (
                    <Select
                        value={visibleLane || '__all'}
                        onValueChange={(value) => setLane(value === '__all' ? '' : value)}
                    >
                        <SelectTrigger className="w-40" aria-label={t.allLanes}>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="__all">{t.allLanes}</SelectItem>
                            {displayed?.definition.lanes.map((lane) => (
                                <SelectItem key={lane.key} value={lane.key}>
                                    {lane.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t.refresh}
                    disabled={busy}
                    onClick={() => void refresh()}
                >
                    <RefreshCw className={busy ? 'motion-safe:animate-spin' : ''} />
                </Button>
            </div>
            {graph?.dispatchEnabled === false && (
                <p role="status" className="border-b bg-muted/30 px-4 py-2 text-sm text-muted-foreground">
                    {t.dispatchPaused}
                </p>
            )}
            {error && (
                <p role="alert" className="border-b px-4 py-2 text-sm text-destructive">
                    {error}
                </p>
            )}
            {graph?.historical && (
                <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
                    {t.historyHint} {graph.snapshotAt && dateTime(graph.snapshotAt, locale)}
                </p>
            )}
            {graph && (!graph.executionAttribution || graph.executionAttribution.unattributedCount > 0) && (
                <p role="status" className="border-b px-4 py-2 text-xs text-muted-foreground">
                    {graph.executionAttribution
                        ? `${t.unattributedExecutions} (${graph.executionAttribution.unattributedCount})`
                        : t.attributionUnavailable}
                </p>
            )}
            {graph && !graph.historyComplete && (
                <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
                    {t.historyIncomplete}
                </p>
            )}
            {graph?.refresh && graph.refresh.state !== 'ready' && (
                <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
                    {graph.refresh.state === 'failed'
                        ? t.refreshFailed
                        : graph.refresh.state === 'not_found'
                          ? t.sourceMissing
                          : t.refreshing}
                </p>
            )}
            {graph && ['cancelling', 'cancelled'].includes(graph.runState) && (
                <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
                    {t[graph.runState]}
                </p>
            )}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                {!graph && loaded && !instanceId && canConfigure ? (
                    <PipelineEmpty locale={locale} revision={configurationRevision} />
                ) : !graph ? (
                    <div className="grid flex-1 place-content-center gap-2 p-8 text-center text-sm text-muted-foreground">
                        <p>{!loaded || instanceId ? t.loading : t.empty}</p>
                        {loaded && !instanceId && <p>{t.emptyHint}</p>}
                    </div>
                ) : (
                    <Swimlane
                        status={status}
                        key={`${instanceId}:${roundId}:${lane}`}
                        initialScroll={
                            initialFocus.pipelineInstanceId === instanceId &&
                            (initialFocus.pipelineRoundId ?? '') === roundId
                                ? initialFocus
                                : undefined
                        }
                        graph={displayed ?? graph}
                        approvalSteps={compact ? stageMap?.steps : undefined}
                        locale={locale}
                        t={t}
                        lane={visibleLane}
                        selected={selected}
                        select={(node) => setSelected(node.id)}
                        onLane={setDetailLane}
                        selectedLane={selectedLane}
                        onLaneSelect={(key) => setSelectedLane((current) => (current === key ? '' : key))}
                        onlyBlocked={onlyBlocked}
                        focusNode={selected ?? focusNode}
                        onError={setError}
                    />
                )}
            </div>
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                {graph?.nodeWorkbench && projectId ? t.panWorkbench : t.pan}
            </p>
            {graph && (
                <LaneDetails
                    graph={graph}
                    laneKey={detailLane}
                    reload={reloadResponsibilities}
                    locale={locale}
                    t={t}
                    close={() => setDetailLane('')}
                    select={(node) => {
                        setOnlyBlocked(false)
                        setSelected(node.id)
                    }}
                    onError={setError}
                />
            )}
            {node && graph && (
                <PipelineNodeDialog
                    key={`${graph.instance.id}:${graph.roundId}:${node.id}`}
                    graph={graph}
                    node={node}
                    approvalSteps={stageMap?.steps.get(node.id)}
                    openNode={setSelected}
                    initialTab={initialNodeTab}
                    locale={locale}
                    projectId={projectId}
                    t={t}
                    now={now}
                    reload={async () => {
                        await load()
                    }}
                    reloadResponsibilities={reloadResponsibilities}
                    close={() => setSelected(null)}
                    onTask={onTask}
                />
            )}
        </div>
    )
}
