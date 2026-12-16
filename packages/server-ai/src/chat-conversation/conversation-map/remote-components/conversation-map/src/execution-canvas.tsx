import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
    BaseEdge,
    Handle,
    Position,
    ReactFlow,
    ReactFlowProvider,
    useReactFlow,
    useStore,
    type Edge,
    type EdgeProps,
    type Node,
    type NodeProps,
    type Viewport
} from '@xyflow/react'
import { Bot, Check, Minus, Plus, Scan, Workflow, Wrench, X } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'
import { sampleCubic, taperedShape } from './trail-geometry'
import { StructureGlyph, TrailLegend } from './trail-legend'
import { durationAt, phaseAt, seconds, type TraceModel, type Span } from './trace-model'
import type { TraceLabels } from './trace-labels'
import type { NodeSize } from './layout'
import { useNodeSizes } from './use-node-sizes'

type CanvasProps = {
    model: TraceModel
    selected?: string
    select: (id: string) => void
    time?: number
    l: TraceLabels
    collaboration: boolean
    switchMode: (collaboration: boolean) => void
    collapsed: Set<string>
    fold: (id: string) => void
    status: React.ReactNode
}
type RunNode = Node<
    {
        row: Span
        label: string
        duration?: number
        active: boolean
        running: boolean
        done: boolean
        failed: boolean
        card: boolean
        compact: boolean
        raise?: boolean
        count: number
        fold: () => void
        collapsed: boolean
        foldLabel: string
    },
    'run'
>
function ExecutionNode({ data: d }: NodeProps<RunNode>) {
    const { row } = d
    const Icon = row.kind === 'agent' ? Bot : row.kind === 'tool' ? Wrench : Workflow
    return (
        <div
            data-trace-node={row.id}
            className={`relative flex h-full items-center gap-2 rounded-lg ${d.card ? 'border bg-card px-3 shadow-xs' : ''} ${d.active ? 'text-primary' : d.failed ? 'text-destructive' : ''} ${d.card && d.active ? 'border-primary ring-2 ring-primary/10' : ''}`}
        >
            <Handle
                type="target"
                position={d.card ? Position.Top : Position.Left}
                className="opacity-0"
                style={d.card ? undefined : { left: 7, right: 'auto' }}
            />
            {d.card ? (
                !d.compact && (
                    <Icon className={`size-5 shrink-0 ${d.running ? 'text-primary motion-safe:animate-pulse' : ''}`} />
                )
            ) : (
                <span
                    className={`grid size-3.5 shrink-0 place-items-center rounded-full border-2 bg-background ${d.running || d.active ? 'border-primary bg-primary! ring-4 ring-primary/15' : d.failed ? 'border-destructive' : 'border-current'} ${d.running ? 'motion-safe:animate-pulse' : ''}`}
                >
                    {d.failed && <X className="size-2.5" />}
                </span>
            )}
            <div className={`min-w-0 flex-1 ${!d.card && (d.count > 0 || d.raise) ? '-translate-y-[24px]' : ''}`}>
                <div className="truncate text-[16px] font-semibold" title={row.name}>
                    {row.name}
                </div>
                <div
                    className={`flex items-center gap-1 truncate text-[13px] tabular-nums ${d.running ? 'text-primary' : d.failed ? 'text-destructive' : 'text-muted-foreground'}`}
                >
                    {d.done && <Check className="size-3.5 text-emerald-600" />}
                    {d.label}
                    {d.duration != null && ' · ' + seconds(d.duration)}
                </div>
            </div>
            {d.count > 0 && (
                <button
                    type="button"
                    aria-label={d.foldLabel + ' ' + row.name}
                    aria-expanded={!d.collapsed}
                    onClick={(event) => {
                        event.stopPropagation()
                        d.fold()
                    }}
                    className="nodrag absolute -bottom-3.5 left-1/2 flex h-5 min-w-5 -translate-x-1/2 items-center justify-center rounded-full border bg-card px-1 text-[10px] text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100 aria-[expanded=false]:opacity-100"
                >
                    {d.collapsed ? (
                        <>
                            <Plus className="size-3" />
                            {d.count}
                        </>
                    ) : (
                        <Minus className="size-3" />
                    )}
                </button>
            )}
            <Handle
                type="source"
                position={d.card ? Position.Bottom : Position.Right}
                className="opacity-0"
                style={d.card ? undefined : { left: 7, right: 'auto' }}
            />
        </div>
    )
}
function Branch({ id, sourceX: x, sourceY: y, targetX: tx, targetY: ty, style, data, markerEnd }: EdgeProps) {
    if (!data?.tree) {
        const mid = (y + ty) / 2
        const path = `M${x},${y} C${x},${mid} ${tx},${mid} ${tx},${ty - 8} V${ty - 1}`
        return (
            <>
                <BaseEdge
                    id={id}
                    path={path}
                    style={style}
                    className={data?.running ? 'motion-safe:animate-[trace-flow_550ms_linear_infinite]' : undefined}
                />
                <path
                    d={`M${tx - 4} ${ty - 7} l4 6 4 -6`}
                    stroke={style?.stroke}
                    strokeWidth={1.7}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    fill="none"
                    pointerEvents="none"
                />
                {data?.showDot && <FlowDot path={path} />}
            </>
        )
    }
    const base = Math.min(tx - 35, x + 148)
    const points = sampleCubic(
        { x: base, y },
        { x: base + (tx - base) * 0.58, y },
        { x: tx - (tx - base) * 0.58, y: ty },
        { x: tx, y: ty }
    )
    if (base !== x) points.unshift({ x, y })
    const shape = taperedShape(id, id, points, (_p, t) => (data?.limb ? 4 - 2 * t : 1.3 - 0.45 * t))
    return (
        <>
            <BaseEdge id={id} path={shape.path} style={style} markerEnd={markerEnd} />
            {data.showDot && <FlowDot path={shape.path} />}
            {data?.limb && !data.uncertain && (
                <path d={shape.outline} pointerEvents="none" fill={style?.stroke ?? 'var(--foreground)'} />
            )}
            {data?.twig &&
                [13, 21, 29].map((n, i) => (
                    <g
                        key={n}
                        transform={`translate(${points[n].x} ${points[n].y}) scale(${i % 2 ? -0.68 : 0.68} ${i % 2 ? 0.68 : -0.68}) translate(-7 -21)`}
                        pointerEvents="none"
                    >
                        <StructureGlyph kind="leaf" />
                    </g>
                ))}
        </>
    )
}
function FlowDot({ path }: { path: string }) {
    return (
        <circle r={3.5} fill="var(--primary)" stroke="var(--background)" pointerEvents="none">
            <animateMotion path={path} dur="1.65s" repeatCount="indefinite" />
        </circle>
    )
}
const nodeTypes = { run: ExecutionNode },
    edgeTypes = { branch: Branch }
function buildCanvas(props: CanvasProps, compact: boolean, sizes: ReadonlyMap<string, NodeSize>) {
    const { model: m, collaboration: card, collapsed, time, l, selected } = props
    const nodes: RunNode[] = [],
        edges: Edge[] = []
    const path = new Set<string>()
    let id = selected
    while (id && !path.has(id)) {
        path.add(id)
        id = m.spans.get(id)?.parent
    }
    const visited = new Set<string>()
    // Lay out the leaves along the axis perpendicular to the direction of execution.
    const cardWidth = compact ? 144 : 202
    const width = card ? cardWidth : 174
    const height = card ? 68 : 52
    const spacing = card ? cardWidth + (compact ? 14 : 42) : 100
    let nextLeaf = 0
    const visit = (row: Span, depth: number): number => {
        if (visited.has(row.id) || depth > 128) return nextLeaf
        visited.add(row.id)
        const children = m.byParent.get(row.id) ?? []
        const visible = collapsed.has(row.id)
            ? []
            : children.filter((c, i) => i < 8 || path.has(c.id) || c.status === 'running' || c.status === 'error')
        const positions = visible.map((child) => visit(child, depth + 1))
        const offset = positions.length ? (positions[0] + positions.at(-1)!) / 2 : (nextLeaf += spacing)
        const status = phaseAt(row, time),
            active = selected === row.id,
            running = status === 'running'
        const measured = sizes.get(row.id)
        nodes.push({
            id: row.id,
            type: 'run',
            className: 'group',
            width,
            height,
            measured: measured?.width === width && measured.height === height ? measured : undefined,
            zIndex: 2,
            position: card ? { x: offset, y: depth * (compact ? 122 : 142) } : { x: depth * 344, y: offset },
            ariaLabel: row.name + ' · ' + l[status],
            data: {
                row,
                label: l[status],
                duration: durationAt(row, time),
                failed: status === 'error',
                done: status === 'success',
                active,
                running,
                card,
                compact,
                count: children.length,
                collapsed: collapsed.has(row.id),
                foldLabel: collapsed.has(row.id) ? l.expand : l.collapse,
                fold: () => props.fold(row.id)
            }
        })
        if (row.parent) {
            const highlighted = path.has(row.id) || running
            // A snapshot may know the child is running without identifying its exact spawn step.
            const showDot = running && !row.uncertain && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
            edges.push({
                id: 'edge:' + row.id,
                type: 'branch',
                source: row.parent,
                target: row.id,
                zIndex: highlighted ? 1 : 0,
                data: {
                    tree: !card,
                    running,
                    showDot,
                    limb: !card && row.kind === 'agent',
                    twig: !card && row.kind === 'tool',
                    uncertain: row.uncertain
                },
                style: {
                    stroke: highlighted
                        ? 'var(--primary)'
                        : card || status === 'pending'
                          ? 'var(--muted-foreground)'
                          : 'var(--foreground)',
                    strokeWidth: highlighted ? 2 : 1.4,
                    strokeDasharray: row.uncertain || (card && running) ? '6 5' : undefined
                }
            })
        }
        return offset
    }
    for (const row of m.byParent.get('') ?? []) visit(row, 0)
    // Keep an open corridor for the root's own actions between delegated lanes.
    if (!card && m.root) {
        const anchor = nodes.find((n) => n.id === m.root)
        const direct = nodes.filter((n) => n.data.row.parent === m.root)
        const agents = direct.filter((n) => n.data.row.kind === 'agent')
        const rest = direct.filter((n) => n.data.row.kind !== 'agent')
        if (anchor && agents.length && rest.length && rest.every((n) => !n.data.count) && rest.length <= 4) {
            // Split whole subtrees at a leaf boundary, so even-sized child groups
            // cannot straddle the horizontal path reserved for the root's actions.
            const lower = new Set(agents.slice(Math.ceil(agents.length / 2)).map((n) => n.id))
            const leaves = new Set(rest.map((n) => n.id))
            let lastUpper = 0,
                firstLower = Infinity
            for (const node of [...nodes].reverse()) {
                if (node === anchor || leaves.has(node.id)) continue
                if (node.data.row.parent && lower.has(node.data.row.parent)) lower.add(node.id)
                if (lower.has(node.id)) firstLower = Math.min(firstLower, node.position.y)
                else lastUpper = Math.max(lastUpper, node.position.y)
            }
            const center = lastUpper + 105
            for (const node of nodes) if (lower.has(node.id)) node.position.y += center + 90 - firstLower
            anchor.position.y = center
            rest.forEach((n, i) => {
                n.data.raise = i < rest.length - 1
                n.position = { x: 710 + i * 204, y: center }
            })
        }
    }
    return { nodes, edges, hidden: m.flat.length - nodes.length }
}
function Canvas(props: CanvasProps) {
    const { l, collaboration: card, select } = props
    const flow = useReactFlow()
    const width = useStore((s) => s.width),
        height = useStore((s) => s.height)
    const compact = card && width > 0 && width < 640
    const { sizes, onNodesChange } = useNodeSizes<RunNode>()
    const { nodes, edges, hidden } = useMemo(
        () => buildCanvas(props, compact, sizes),
        [props.model, props.time, props.selected, props.collapsed, card, compact, sizes, l]
    )
    const manual = useRef(false)
    const positions = useRef(new Map<boolean, Viewport>())
    const [mode, setMode] = useState(card)
    const fit = () => {
        manual.current = false
        void flow.fitView({ padding: 0.085, maxZoom: 1.35, minZoom: 0.16 })
    }
    useEffect(() => {
        if (!width || !height || !flow.viewportInitialized) return
        if (card !== mode) {
            if (manual.current) positions.current.set(mode, flow.getViewport())
            else positions.current.delete(mode)
            setMode(card)
            const saved = positions.current.get(card)
            if (saved) {
                manual.current = true
                void flow.setViewport(saved)
                return
            }
            manual.current = false
        }
        if (!manual.current) fit()
    }, [card, width, height, nodes.length, flow.viewportInitialized])
    useEffect(() => {
        if (!manual.current || !props.selected || !flow.viewportInitialized) return
        const node = nodes.find((n) => n.id === props.selected)
        if (!node) return
        const { x, y, zoom } = flow.getViewport()
        const left = x + node.position.x * zoom,
            top = y + node.position.y * zoom
        const w = node.width ?? 0,
            h = node.height ?? 0
        if (left < 0 || top < 0 || left + w * zoom > width || top + h * zoom > height)
            void flow.setCenter(node.position.x + w / 2, node.position.y + h / 2, { zoom: Math.max(0.8, zoom) })
    }, [props.selected, width, height])
    return (
        <div
            className="relative flex min-h-0 min-w-0 flex-1 flex-col"
            data-testid="execution-canvas"
            onKeyDown={(e) => {
                if (
                    (e.key === 'Enter' || e.key === ' ') &&
                    e.target instanceof HTMLElement &&
                    e.target.classList.contains('react-flow__node') &&
                    e.target.dataset.id
                ) {
                    e.preventDefault()
                    select(e.target.dataset.id)
                }
            }}
        >
            <div className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3">
                <div className="flex rounded-lg border p-0.5 shadow-xs">
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={l.zoomOut}
                        onClick={() => {
                            manual.current = true
                            void flow.zoomOut()
                        }}
                    >
                        <Minus />
                    </Button>
                    <Button variant="ghost" size="icon-sm" aria-label={l.fit} onClick={fit}>
                        <Scan />
                    </Button>
                    <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={l.zoomIn}
                        onClick={() => {
                            manual.current = true
                            void flow.zoomIn()
                        }}
                    >
                        <Plus />
                    </Button>
                </div>
                <div className="relative hidden h-8 w-24 sm:block">
                    <div className="pointer-events-none absolute z-10 max-h-60 w-56 overflow-y-auto">
                        <TrailLegend layer="execution" labels={l} compact />
                    </div>
                </div>
                <div className="flex items-center rounded-lg bg-muted p-0.5">
                    {[false, true].map((mode) => (
                        <Button
                            size="sm"
                            variant="ghost"
                            key={String(mode)}
                            aria-pressed={mode === card}
                            className="aria-pressed:bg-background aria-pressed:shadow-sm"
                            onClick={() => props.switchMode(mode)}
                        >
                            {mode ? l.collaboration : l.tree}
                        </Button>
                    ))}
                </div>
                <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">{props.status}</span>
            </div>
            <div className="min-h-0 flex-1">
                <ReactFlow
                    nodes={nodes}
                    onNodesChange={onNodesChange}
                    edges={edges}
                    nodeTypes={nodeTypes}
                    edgeTypes={edgeTypes}
                    minZoom={0.16}
                    maxZoom={3}
                    nodesDraggable={false}
                    nodesConnectable={false}
                    deleteKeyCode={null}
                    onMoveStart={(event) => {
                        if (event) manual.current = true
                    }}
                    onNodeClick={(_, n) => select(n.id)}
                    onEdgeClick={(_, e) => select(e.target)}
                    fitView
                    fitViewOptions={{ maxZoom: 1.35, padding: 0.085 }}
                />
            </div>
            {hidden > 0 && (
                <span className="absolute bottom-2 left-3 text-xs text-muted-foreground">
                    {l.list} · +{hidden}
                </span>
            )}
        </div>
    )
}
export function ExecutionCanvas(props: CanvasProps) {
    return (
        <ReactFlowProvider>
            <Canvas {...props} />
        </ReactFlowProvider>
    )
}
