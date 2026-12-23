import { taskSpan, elapsed, fmt } from './cycle-metrics'
import type { ApprovalStep } from './approval-steps'
import { pipelineExecutions } from './executions'
import { type PipelineFocus } from '../bridge'
import { pipelineStageIcons } from './stage-icons'
import { isCurrentNode } from './selection'
import { primaryNodeState } from './node-state-label'
import { useEffect, useId, useState, useRef, useMemo, type ReactNode } from 'react'
import {
    compactLaneParticipants,
    laneParticipants,
    ParticipantSummary,
    nodeBusinessResult,
    nodeParticipant,
    participantBlocked
} from './participants'
import { participantTexts } from './participant-i18n'
import { GitBranch, Layers, UserCheck, ExternalLink, Flag, Split, Merge, Info } from '@/icons/hugeicons'
import { cn } from '@xpert-ai/shadcn-ui'
import { Assignee } from '../assignee'
import { pipelineReturnPosition } from '../execution-navigation'
import { ExecutionIndicators } from '../execution-indicators'
import { texts } from '../i18n'
import { PipelineViewport } from './viewport'
import type { PipelineGraph, PipelineNode } from './bridge'
import type { PipelineTexts } from './i18n'
import {
    pipelineLayout,
    pipelineEdgePath,
    edgeLabelLines,
    isControlNode,
    laneWidth,
    stageHeaderHeight,
    headerHeight,
    nodeHeight,
    controlSize
} from './layout'

const icons = {
    work: Layers,
    fork: Split,
    join: Merge,
    router: GitBranch,
    human_gate: UserCheck,
    external_wait: ExternalLink,
    terminal: Flag
}
export function Swimlane({
    status,
    graph,
    approvalSteps,
    locale,
    t,
    lane,
    selected,
    select,
    onError,
    onLane,
    selectedLane,
    onLaneSelect,
    onlyBlocked = false,
    focusNode,
    initialScroll
}: {
    status?: ReactNode
    initialScroll?: PipelineFocus
    graph: PipelineGraph
    approvalSteps?: Map<string, ApprovalStep[]>
    locale: string
    t: PipelineTexts
    lane: string
    selected: string | null
    onLane: (key: string) => void
    selectedLane: string
    onLaneSelect: (key: string) => void
    onlyBlocked?: boolean
    focusNode?: string | null
    select: (node: PipelineNode) => void
    onError: (message: string) => void
}) {
    const viewport = useRef<HTMLDivElement>(null)
    const nodeElements = useRef(new Map<string, HTMLElement>())
    useEffect(() => {
        if (focusNode)
            nodeElements.current.get(focusNode)?.scrollIntoView({
                block: 'nearest',
                inline: initialScroll?.pipelineReturn === 'canvas' ? 'nearest' : 'center'
            })
    }, [focusNode, onlyBlocked, initialScroll?.pipelineReturn])
    const visible = (node: PipelineNode) =>
        !onlyBlocked || (isCurrentNode(node) && node.projection.state.readiness === 'blocked')
    const marker = useId().replace(/:/g, '')
    const displayGraph = useMemo(
        () => ({
            ...graph,
            edges: graph.edges.map((edge) => (edge.label || !edge.outcome ? edge : { ...edge, label: edge.outcome }))
        }),
        [graph]
    )
    const [scale, setScale] = useState(initialScroll?.pipelineScale ?? 1)
    const layout = pipelineLayout(displayGraph, lane)
    const nodeKinds = new Map(graph.nodes.map((node) => [node.projection.key, node.projection.kind]))
    return (
        <PipelineViewport
            status={status}
            viewport={viewport}
            width={layout.width}
            height={layout.height}
            t={t}
            initialScroll={initialScroll}
            focusNode={focusNode}
            onScale={setScale}
        >
            <div className="relative isolate" style={{ width: layout.width, height: layout.height }}>
                <div className="sticky top-0 z-30 flex border-b bg-background" style={{ height: headerHeight }}>
                    <div
                        className="sticky left-0 z-40 shrink-0 border-r bg-background px-3 py-2 text-xs text-muted-foreground"
                        style={{ width: laneWidth }}
                    >
                        <p
                            className="truncate text-sm font-semibold leading-tight text-foreground"
                            title={graph.instance.title}
                        >
                            {graph.instance.title}
                        </p>
                        <p className="mt-1">
                            {graph.historical ? t.history : t.round} {graph.round.sequence}
                        </p>
                    </div>
                    {layout.stages.map((stage, stageIndex) => {
                        const StageIcon = stage.icon ? pipelineStageIcons[stage.icon] : Layers
                        return (
                            <div key={stage.key} className="shrink-0 border-r" style={{ width: stage.width }}>
                                <div
                                    role="group"
                                    aria-label={stage.label}
                                    className="flex items-center gap-2 border-b px-3"
                                    style={{ height: stageHeaderHeight }}
                                >
                                    <StageIcon className="size-4 shrink-0 text-muted-foreground" />
                                    <span className="min-w-0 truncate text-sm font-semibold" title={stage.label}>
                                        {stage.label}
                                    </span>
                                    <span className="ml-auto text-[10px] text-muted-foreground">
                                        {String(stageIndex + 1).padStart(2, '0')}
                                    </span>
                                </div>
                                <div className="flex" style={{ height: headerHeight - stageHeaderHeight }}>
                                    {layout.headers
                                        .filter((header) => header.stageKey === stage.key)
                                        .map((header) => {
                                            const HeaderIcon = header.human
                                                ? UserCheck
                                                : header.control
                                                  ? icons[header.control.kind]
                                                  : Layers
                                            const label = header.human
                                                ? t.humanDecision
                                                : header.control
                                                  ? header.label
                                                  : t.taskProcessing
                                            return (
                                                <div
                                                    key={header.key}
                                                    role="group"
                                                    aria-label={label}
                                                    className={cn(
                                                        'flex shrink-0 items-center justify-center gap-1.5 border-r px-2 last:border-r-0',
                                                        header.human
                                                            ? 'border-warning/20 bg-warning/10'
                                                            : header.control && 'bg-muted/30'
                                                    )}
                                                    style={{ width: header.width }}
                                                >
                                                    <HeaderIcon
                                                        className={cn(
                                                            'size-4 shrink-0',
                                                            header.human ? 'text-warning' : 'text-muted-foreground'
                                                        )}
                                                    />
                                                    <span
                                                        className="line-clamp-2 min-w-0 text-xs font-semibold leading-tight"
                                                        title={label}
                                                    >
                                                        {label}
                                                    </span>
                                                </div>
                                            )
                                        })}
                                </div>
                            </div>
                        )
                    })}
                </div>
                {layout.rows.map((row) => (
                    <div
                        key={row.key}
                        className={cn(
                            'absolute left-0 flex w-full border-b transition-colors',
                            selectedLane === row.key && 'bg-primary/5'
                        )}
                        onClick={(event) => {
                            if (!(event.target instanceof Element) || !event.target.closest('button'))
                                onLaneSelect(row.key)
                        }}
                        style={{ top: row.y, height: row.height }}
                    >
                        <div
                            className={cn(
                                'sticky left-0 z-20 flex min-h-0 shrink-0 flex-col justify-center overflow-hidden border-r bg-background px-3 pt-4 pb-9 before:absolute before:inset-y-0 before:left-0 before:w-1',
                                selectedLane === row.key ? 'bg-accent before:bg-primary' : 'before:bg-border'
                            )}
                            style={{ width: laneWidth }}
                        >
                            <div
                                data-scroll-pan-ignore
                                className="min-h-0 overflow-y-auto overscroll-contain"
                                tabIndex={0}
                                aria-label={row.label}
                            >
                                {laneParticipants(graph, row.key).some((item) => item.nodeKeys.length) ? (
                                    <div className="space-y-3">
                                        <button
                                            className="text-left text-sm font-semibold hover:underline focus-visible:outline-ring"
                                            aria-pressed={selectedLane === row.key}
                                            onClick={() => onLaneSelect(row.key)}
                                        >
                                            {row.label}
                                        </button>
                                        {compactLaneParticipants(graph, row.key).map((item) => (
                                            <div key={item.key} className="space-y-1">
                                                {compactLaneParticipants(graph, row.key).length > 1 && (
                                                    <p className="text-xs font-medium">
                                                        {item.nodeKeys
                                                            .map(
                                                                (key) =>
                                                                    graph.nodes.find(
                                                                        (node) => node.projection.nodeKey === key
                                                                    )?.projection.title ?? key
                                                            )
                                                            .join(' / ')}
                                                    </p>
                                                )}
                                                <ParticipantSummary
                                                    item={item}
                                                    locale={locale}
                                                    compact={scale < 0.75}
                                                    showMetadata={false}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                ) : (
                                    <>
                                        {!graph.nodes.some(
                                            (node) =>
                                                node.projection.laneKey === row.key &&
                                                graph.tasks.tasks.some(
                                                    (task) => node.taskIds.includes(task.id) && task.assigneeXpertId
                                                )
                                        ) && (
                                            <button
                                                className="rounded text-left text-sm font-semibold hover:underline focus-visible:outline-ring"
                                                aria-pressed={selectedLane === row.key}
                                                onClick={() => onLaneSelect(row.key)}
                                            >
                                                {row.label}
                                            </button>
                                        )}
                                        {[
                                            ...new Map(
                                                graph.nodes
                                                    .filter((node) => node.projection.laneKey === row.key)
                                                    .flatMap((node) => node.taskIds)
                                                    .flatMap((id) =>
                                                        graph.tasks.tasks.filter(
                                                            (task) => task.id === id && task.assigneeXpertId
                                                        )
                                                    )
                                                    .map((task) => [task.assigneeXpertId, task])
                                            ).values()
                                        ].map((task) => (
                                            <Assignee
                                                key={task.id}
                                                task={task}
                                                attempts={[]}
                                                t={texts(locale)}
                                                locale={locale}
                                                onError={onError}
                                                className="my-2"
                                                laneHeading={row.label}
                                                laneSelected={selectedLane === row.key}
                                                onLane={() => onLaneSelect(row.key)}
                                                taskTitles={
                                                    new Map(graph.tasks.tasks.map((item) => [item.id, item.title]))
                                                }
                                            />
                                        ))}
                                    </>
                                )}
                            </div>
                            <ExecutionIndicators
                                variant="lane"
                                title={row.label}
                                returnPosition={(attempt) => pipelineReturnPosition(graph, attempt.id)}
                                attempts={pipelineExecutions(
                                    graph,
                                    graph.nodes.filter((node) => node.projection.laneKey === row.key)
                                )}
                                t={texts(locale)}
                                locale={locale}
                                onError={onError}
                                className="absolute bottom-3 left-3 right-3 justify-end"
                                taskTitles={new Map(graph.tasks.tasks.map((task) => [task.id, task.title]))}
                            />
                            <button
                                className="absolute right-2 top-2 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted focus-visible:outline-ring"
                                aria-label={`${t.laneDetails} · ${row.label}`}
                                title={t.laneDetails}
                                onClick={() => onLane(row.key)}
                            >
                                <Info className="size-4" />
                            </button>
                        </div>
                        {layout.headers.map((header) => (
                            <div
                                key={header.key}
                                className={cn(
                                    'shrink-0 border-r border-dashed',
                                    header.human ? 'border-warning/20 bg-warning/5' : header.control && 'bg-muted/10'
                                )}
                                style={{ width: header.width }}
                            />
                        ))}
                    </div>
                ))}
                <svg
                    className="pointer-events-none absolute inset-0 z-0 text-muted-foreground"
                    width={layout.width}
                    height={layout.height}
                    aria-hidden
                >
                    <defs>
                        <marker id={marker} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                            <path d="M0,0 L8,4 L0,8 z" fill="currentColor" />
                        </marker>
                    </defs>
                    {displayGraph.edges
                        .filter(
                            (edge) =>
                                !onlyBlocked ||
                                [edge.from, edge.to].every((key) =>
                                    graph.nodes.some((node) => node.projection.key === key && visible(node))
                                )
                        )
                        .map((edge) => {
                            const fromKind = nodeKinds.get(edge.from),
                                toKind = nodeKinds.get(edge.to)
                            if (!fromKind || !toKind) return null
                            const route =
                                layout.edgeRoutes.get(edge) ??
                                pipelineEdgePath(layout, edge.from, edge.to, fromKind, toKind)
                            if (!route) return null
                            const labelLines = edge.label ? edgeLabelLines(edge.label, route.labelWidth) : []
                            return (
                                <g key={edge.key} opacity={edge.selection === 'excluded' ? 0.3 : 1}>
                                    <path
                                        d={route.path}
                                        fill="none"
                                        stroke="currentColor"
                                        strokeWidth="1.5"
                                        strokeDasharray={edge.selection === 'selected' ? undefined : '5 4'}
                                        markerEnd={`url(#${marker})`}
                                    />
                                    {edge.label && (
                                        <text
                                            className="pointer-events-auto"
                                            x={route.labelX}
                                            y={route.labelY}
                                            textAnchor="middle"
                                            fill="currentColor"
                                            fontSize="10"
                                        >
                                            <title>{edge.label}</title>
                                            {labelLines.map((line, index) => (
                                                <tspan
                                                    key={index}
                                                    x={route.labelX}
                                                    y={route.labelY - (labelLines.length - 1 - index) * 12}
                                                >
                                                    {line}
                                                </tspan>
                                            ))}
                                        </text>
                                    )}
                                </g>
                            )
                        })}
                </svg>
                {graph.nodes.filter(visible).map((node) => {
                    const position = layout.positions.get(node.projection.key)
                    if (!position) return null
                    const projection = node.projection,
                        state = projection.state
                    const nodeAttempts = pipelineExecutions(graph, [node])
                    const span = taskSpan(nodeAttempts)
                    const retries = nodeAttempts.filter((a) => a.pipelineAttemptKind === 'technical_retry').length
                    const stageIcon = graph.definition.stages.find((stage) => stage.key === projection.stageKey)?.icon
                    const Icon =
                        projection.kind === 'work' && stageIcon ? pipelineStageIcons[stageIcon] : icons[projection.kind]
                    const logic = isControlNode(projection.kind)
                    const participant = nodeParticipant(graph, node)
                    const businessResult = nodeBusinessResult(graph, node)
                    const blockedParticipant = participant && participantBlocked(graph, participant, node)
                    const pt = participantTexts(locale)
                    const owner =
                        participant?.participants.map((person) => person.name).join(' / ') ||
                        (participant ? pt[participant.kind] : undefined)
                    const label = blockedParticipant ? 'blocked' : primaryNodeState(state)
                    const activeLabel = label === 'ready' || label === 'queued' || label === 'running'
                    const followUp = approvalSteps?.get(node.id)
                    const followUpState = followUp?.find(
                        ({ node }) =>
                            node.projection.state.freshness === 'current' &&
                            node.projection.state.applicability === 'selected' &&
                            (node.projection.state.lifecycle === 'active' ||
                                node.projection.state.lifecycle === 'failed' ||
                                node.projection.state.readiness === 'blocked')
                    )?.node.projection.state
                    if (logic)
                        return (
                            <button
                                key={node.id}
                                ref={(element) => {
                                    if (element) nodeElements.current.set(node.id, element)
                                    else nodeElements.current.delete(node.id)
                                }}
                                className="absolute z-10 flex flex-col items-center gap-0.5 rounded-lg text-xs focus-visible:outline-ring"
                                style={{
                                    left: position.x,
                                    top: position.y,
                                    width: position.width,
                                    height: nodeHeight
                                }}
                                onClick={() => select(node)}
                                aria-pressed={selected === node.id}
                            >
                                <span
                                    style={{
                                        marginTop: (nodeHeight - controlSize) / 2,
                                        width: controlSize,
                                        height: controlSize
                                    }}
                                    className={cn(
                                        'flex shrink-0 items-center justify-center border bg-background shadow-sm',
                                        projection.kind === 'terminal' ? 'rounded-full' : 'rotate-45 rounded-md',
                                        selected === node.id ? 'border-primary ring-2 ring-primary/20' : 'border-border'
                                    )}
                                >
                                    <Icon className={cn('size-4', projection.kind !== 'terminal' && '-rotate-45')} />
                                </span>
                                <span
                                    className="line-clamp-2 w-full shrink-0 break-words text-center font-medium leading-tight"
                                    title={projection.title}
                                >
                                    {projection.title}
                                </span>
                                <span
                                    className="max-w-full shrink-0 truncate text-[10px] leading-3 text-muted-foreground"
                                    title={t[label]}
                                >
                                    {t[label]}
                                </span>
                            </button>
                        )
                    return (
                        <div
                            key={node.id}
                            ref={(element) => {
                                if (element) nodeElements.current.set(node.id, element)
                                else nodeElements.current.delete(node.id)
                            }}
                            className={cn(
                                'absolute z-10 rounded-xl border bg-background shadow-sm transition-shadow hover:shadow-md',
                                focusNode === node.id || selected === node.id ? 'ring-2 ring-primary/20' : '',
                                label === 'blocked'
                                    ? 'border-warning/60 bg-warning/5'
                                    : label === 'completed'
                                      ? 'border-success/60'
                                      : activeLabel
                                        ? 'border-info/60'
                                        : 'border-border',
                                projection.kind === 'human_gate' && 'bg-warning/5',
                                (state.applicability === 'excluded' || state.freshness === 'superseded') && 'opacity-50'
                            )}
                            style={{ left: position.x, top: position.y, width: position.width, height: nodeHeight }}
                        >
                            <button
                                className="flex w-full flex-col gap-0.5 rounded-xl px-2.5 pt-2 text-left focus-visible:outline-ring"
                                onClick={() => select(node)}
                                aria-pressed={selected === node.id}
                            >
                                <span className="flex w-full items-center justify-between gap-2">
                                    <span
                                        className={cn(
                                            'flex items-center justify-center gap-1 rounded-md bg-muted text-muted-foreground',
                                            projection.kind === 'human_gate'
                                                ? 'shrink-0 whitespace-nowrap px-1 py-0.5 text-[10px] font-medium'
                                                : 'size-5'
                                        )}
                                    >
                                        <Icon className="size-4 shrink-0" />
                                        {projection.kind === 'human_gate' && t.humanRole}
                                    </span>
                                    {retries > 0 && (
                                        <span
                                            className="mr-auto truncate text-xs font-medium text-warning"
                                            title={fmt(t.retryBadge, { count: retries })}
                                        >
                                            {fmt(t.retryBadge, { count: retries })}
                                        </span>
                                    )}
                                    <span
                                        title={t[label]}
                                        className={cn(
                                            'max-w-[70%] truncate rounded-full border px-1.5 text-xs font-medium',
                                            label === 'blocked'
                                                ? 'border-warning/50 bg-warning/10 text-warning'
                                                : label === 'completed'
                                                  ? 'border-success/40 bg-success/10 text-success'
                                                  : activeLabel
                                                    ? 'border-info/40 bg-info/10 text-info'
                                                    : 'border-border text-muted-foreground'
                                        )}
                                    >
                                        {t[label]}
                                    </span>
                                </span>
                                <span className="w-full truncate text-sm font-semibold" title={projection.title}>
                                    {projection.title}
                                </span>
                                <span
                                    className="flex w-full items-center gap-1 text-xs"
                                    title={
                                        owner ??
                                        (projection.kind === 'human_gate'
                                            ? graph.definition.lanes.find((row) => row.key === projection.laneKey)
                                                  ?.label
                                            : graph.instance.title)
                                    }
                                >
                                    <span className="truncate">
                                        {owner ??
                                            (projection.kind === 'human_gate'
                                                ? graph.definition.lanes.find((row) => row.key === projection.laneKey)
                                                      ?.label
                                                : graph.instance.title)}
                                    </span>
                                    {span && (
                                        <span className="shrink-0 text-muted-foreground">
                                            {' '}
                                            · {elapsed(span.ms, { t, locale }, span.ms > 1000)}
                                        </span>
                                    )}
                                </span>
                                <span
                                    className={cn(
                                        'w-full truncate text-xs',
                                        businessResult?.status === 'negative'
                                            ? 'text-destructive'
                                            : blockedParticipant
                                              ? 'text-warning'
                                              : 'text-muted-foreground'
                                    )}
                                    title={`${t[projection.kind]} · ${t[state.runtime]}`}
                                >
                                    {businessResult ? (
                                        `${pt.result} · ${businessResult.label}`
                                    ) : blockedParticipant ? (
                                        pt[participant.state]
                                    ) : (
                                        <>
                                            {nodeAttempts.some((attempt) => attempt.delegations?.length)
                                                ? texts(locale).assistantLabel
                                                : t[projection.kind]}{' '}
                                            ·{' '}
                                            {followUp?.length
                                                ? t.approvalSteps + ' ' + followUp.length
                                                : t[state.runtime]}
                                            {followUpState &&
                                                ' · ' +
                                                    t[
                                                        followUpState.readiness === 'blocked'
                                                            ? 'blocked'
                                                            : followUpState.runtime
                                                    ]}
                                        </>
                                    )}
                                </span>
                            </button>
                            <ExecutionIndicators
                                variant="node"
                                title={projection.title}
                                returnPosition={(attempt) => pipelineReturnPosition(graph, attempt.id, node.id)}
                                attempts={nodeAttempts}
                                t={texts(locale)}
                                locale={locale}
                                onError={onError}
                                taskTitles={new Map(graph.tasks.tasks.map((task) => [task.id, task.title]))}
                                className="absolute bottom-0.5 left-2.5 right-2.5 h-6 justify-end"
                            />
                        </div>
                    )
                })}
            </div>
        </PipelineViewport>
    )
}
