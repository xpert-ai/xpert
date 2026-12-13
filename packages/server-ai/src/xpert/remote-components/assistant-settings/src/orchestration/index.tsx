import { useHistory, useKeys } from './history'
import { Panel, SwarmConfirmation } from './panel'
import { swarm } from './swarm'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
    ReactFlow,
    ReactFlowProvider,
    Background,
    MiniMap,
    MarkerType,
    useReactFlow,
    type Edge,
    type Viewport
} from '@xyflow/react'
import { AgentAvatar } from '../identity'
import {
    Button,
    Select,
    SelectTrigger,
    SelectContent,
    SelectItem,
    Tooltip,
    TooltipContent,
    TooltipProvider,
    TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import {
    Link as LinkIcon,
    RotateCcw,
    RotateCw,
    Hierarchy,
    Plus,
    Network,
    ZoomIn,
    ZoomOut,
    Focus,
    RefreshCw,
    X,
    type RoundedIcon
} from '@/icons/hugeicons'
import { useText } from '../i18n'
import { identity, type Model, type Section } from '../model'
import { useCatalog } from '../models'
import { Pending, useData } from '../ui'
import { AgentCard, type AgentNode } from './agent-node'
import { candidate, legalLink, ConnectionPanel } from './connections'
import { Inspector, AgentEditor, ConfirmRemoval, type AgentForm, type Resource } from './inspector'
import { canRemove, duplicateFields, newAgent, insertAgent, changesFor, remove } from './editor'
import { graph, canvasGeometry, type Graph, type Link, type Agent, type Point } from './model'

type Props = {
    rem: number
    focusKey?: string
    viewport?: Viewport
    remember: (v: Viewport) => void
    onChange: (change: object | undefined) => void
    onEditing: (section: Section | undefined) => void
    primaryModel: Model | null
    openResource: (section: Resource, key: string) => void
    revision: string
    openStudio: () => void
    refresh: () => void
}
const nodeTypes = { agent: AgentCard }
export function Orchestration(props: Props) {
    const { t } = useText()
    const state = useData('orchestration', graph)
    if (!state.data)
        return (
            <div className="grid h-full place-content-center p-4">
                <Pending state={state} />
            </div>
        )
    if (state.data.revision !== props.revision)
        return (
            <div role="alert" className="flex h-full items-center justify-center gap-2 p-4">
                {t('draftConflict')} <Button onClick={props.refresh}>{t('reload')}</Button>
            </div>
        )
    return (
        <ReactFlowProvider>
            <TooltipProvider delayDuration={300} disableHoverableContent>
                <Canvas {...props} initial={state.data} />
            </TooltipProvider>
        </ReactFlowProvider>
    )
}
function Tool({
    label,
    icon: Icon,
    onClick,
    disabled,
    withText = false,
    hint = label,
    side = 'bottom'
}: {
    label: string
    icon: RoundedIcon
    onClick: () => void
    disabled?: boolean
    withText?: boolean
    hint?: string
    side?: 'top' | 'bottom'
}) {
    const button = (
        <Button
            size={withText ? 'default' : 'icon'}
            variant={withText ? 'default' : 'ghost'}
            className={
                withText
                    ? 'transition-colors max-[22rem]:w-(--xui-button-height) max-[22rem]:px-0 dark:bg-foreground dark:text-background dark:hover:bg-foreground/90'
                    : 'transition-colors'
            }
            aria-label={label}
            disabled={disabled}
            onClick={onClick}
        >
            <Icon />
            {withText && <span className="max-[22rem]:hidden">{label}</span>}
        </Button>
    )
    return (
        <Tooltip>
            <TooltipTrigger asChild>
                {disabled ? <span className="inline-flex shrink-0">{button}</span> : button}
            </TooltipTrigger>
            <TooltipContent side={side} sideOffset={8} collisionPadding={8}>
                {hint}
            </TooltipContent>
        </Tooltip>
    )
}
function edgeFor(link: Link): Edge {
    const color = link.type === 'edge' ? 'var(--info)' : 'var(--muted-foreground)'
    return {
        id: link.key,
        reconnectable: !link.readonly,
        source: link.from,
        target: link.to,
        sourceHandle: link.type + '-out',
        targetHandle: link.type + '-in',
        style: { stroke: color, strokeWidth: 1.7, strokeDasharray: link.type === 'edge' ? '6 4' : undefined },
        markerEnd: { type: MarkerType.ArrowClosed, color }
    }
}
function Canvas({
    initial,
    rem,
    focusKey,
    viewport,
    remember,
    refresh,
    openStudio,
    onChange,
    onEditing,
    openResource,
    primaryModel
}: Props & { initial: Graph }) {
    const { t } = useText()
    const [hint, notify] = useState<'flow.copied' | 'flow.layoutApplied'>()
    const [transition, ask] = useState<{ graph: Graph; join: boolean }>()
    useEffect(() => {
        if (hint) {
            const timer = setTimeout(() => notify(undefined), 2600)
            return () => clearTimeout(timer)
        }
    }, [hint])
    const flow = useReactFlow<AgentNode>()
    const geometry = canvasGeometry(rem)
    const { nodeWidth, rowHeight } = geometry
    const { current, commit, layout, arrange, undo, redo } = useHistory(initial, geometry)
    const [startingView] = useState(() => {
        const target = initial.nodes.find((n) => n.key === focusKey)
        const narrow = window.matchMedia('(width < 40rem)').matches
        if (!target && (viewport || !narrow)) return viewport
        const root = target ?? initial.nodes.find((n) => n.primary) ?? initial.nodes[0]
        if (!root) return
        const zoom = narrow ? Math.min(0.95, (window.innerWidth - 3 * rem) / nodeWidth) : 1
        const center = window.innerWidth / 2 - (narrow ? 0 : 10 * rem)
        return {
            x: Math.max((nodeWidth * zoom) / 2 + rem, center) - (root.position.x + nodeWidth / 2) * zoom,
            y: (narrow ? 10 : 7) * rem - root.position.y * zoom,
            zoom
        }
    })
    const names = useMemo(() => new Map(current.nodes.map((n) => [n.key, n.title])), [current.nodes])
    const partners = useMemo(() => swarm(current), [current])
    const [selected, select] = useState<string[]>(() =>
        initial.nodes.filter((n) => n.key === focusKey).map((n) => n.key)
    )
    const [form, show] = useState<AgentForm>()
    const [deleting, confirm] = useState<Agent>()
    const [link, inspect] = useState<Link>()
    const [notice, warn] = useState(false)
    const reconnect = useRef<Link>()
    const [sizes, measure] = useState(new Map<string, { width: number; height: number }>())
    const [drag, move] = useState(new Map<string, Point>())
    const counter = useRef(0)
    const pending = useMemo(() => changesFor(initial, current), [initial, current])
    useEffect(() => onChange(pending), [pending, onChange])
    const picked = selected.length === 1 ? current.nodes.find((n) => n.key === selected[0]) : undefined
    // Preserve the second pointer event when a right-hand node sits under the inspector.
    const [inspected, inspectNode] = useState<string>()
    useEffect(() => {
        if (!picked || drag.size) {
            inspectNode(undefined)
            return
        }
        const timer = window.setTimeout(() => inspectNode(picked.key), 220)
        return () => window.clearTimeout(timer)
    }, [picked?.key, drag.size])
    const parent =
        current.nodes.find((a) => a.primary && !a.readonly && !a.group) ??
        current.nodes.find((a) => !a.readonly && !a.group)
    function selectLink(value?: Link) {
        select([])
        inspect(value)
        warn(false)
    }
    function applyLinks(graph: Graph) {
        const after = swarm(graph)
        const join = [...after].some((id) => !partners.has(id))
        if (join || [...partners].some((id) => !after.has(id))) {
            ask({ graph, join })
            return
        }
        commit(graph)
        selectLink()
    }
    function changeLink(next?: Link) {
        if (!legalLink(current, next) || !next) {
            warn(true)
            return
        }
        const existing = current.connections.some((c) => c.key === next.key)
        applyLinks({
            ...current,
            connections: existing
                ? current.connections.map((c) => (c.key === next.key ? next : c))
                : [...current.connections, next]
        })
    }
    function create(source?: Agent, at?: Point, type: Link['type'] = 'agent') {
        if (!parent) return
        const caller = source ?? (picked && !picked.readonly && !picked.group ? picked : parent)
        const agent = newAgent(current, caller, 'new_' + ++counter.current, geometry, at)
        inspect(undefined)
        show({ agent, parent: caller.key, type })
    }
    function closeForm() {
        show(undefined)
        onEditing(undefined)
    }
    function focusAgent(position: Point) {
        flow.setCenter(position.x + nodeWidth / 2, position.y + rowHeight / 2, {
            zoom: Math.min(1, (window.innerWidth - 3 * rem) / nodeWidth),
            duration: 220
        })
    }
    function saveAgent(agent: Agent, parent?: string) {
        const next = parent
            ? insertAgent(current, agent, parent, form?.type)
            : { ...current, nodes: current.nodes.map((n) => (n.key === agent.key ? agent : n)) }
        commit(next)
        closeForm()
        select([agent.key])
        if (parent)
            requestAnimationFrame(() => {
                if (window.matchMedia('(width < 40rem)').matches) focusAgent(agent.position)
                else flow.fitView({ duration: 240, padding: 0.22, maxZoom: 1.15 })
            })
    }
    function duplicate(source: Agent) {
        if (!parent) return
        const from = current.connections.find((c) => c.type === 'agent' && c.to === source.key)?.from
        const caller = current.nodes.find((n) => n.key === from && !n.readonly && !n.group) ?? parent
        const agent = newAgent(current, caller, 'new_' + ++counter.current, geometry)
        saveAgent(
            { ...agent, ...duplicateFields(source), title: source.title.slice(0, 245) + ' · ' + t('flow.copySuffix') },
            caller.key
        )
    }
    const catalog = useCatalog('llm')
    const models = useMemo(() => new Map(catalog.data?.map((m) => [m.id, m])), [catalog.data])
    const nodes: AgentNode[] = current.nodes.map((item) => {
        const agent =
            item.primary &&
            initial.nodes.find((n) => n.key === item.key)?.copilotModel === item.copilotModel &&
            primaryModel
                ? { ...item, copilotModel: primaryModel }
                : item
        const m = models.get(identity(agent.copilotModel))
        return {
            id: agent.key,
            ariaLabel: agent.title,
            type: 'agent',
            connectable: !agent.readonly,
            selected: selected.includes(agent.key),
            draggable: !agent.readonly,
            measured: sizes.get(agent.key),
            position: drag.get(agent.key) ?? layout.get(agent.key) ?? agent.position,
            style: { width: nodeWidth },
            data: { agent, label: m?.label, icon: m?.display.provider?.iconUrl }
        }
    })
    const edges: Edge[] = current.connections.map((c) => ({
        ...edgeFor(c),
        ...(partners.has(c.key)
            ? {
                  type: 'smoothstep',
                  label: c.from < c.to ? t('flow.swarm') : undefined,
                  labelStyle: { fill: 'var(--foreground)' },
                  labelBgStyle: { fill: 'var(--background)' }
              }
            : {}),
        selected: link?.key === c.key,
        domAttributes: {
            onKeyDownCapture: (e) => {
                if (e.key === 'Enter' || e.key === ' ') selectLink(c)
            }
        },
        ariaLabel: t(`flow.${c.type}`) + ' · ' + names.get(c.from) + ' → ' + names.get(c.to)
    }))
    const selectedLink = current.connections.find((c) => c.key === link?.key)
    function disconnect() {
        if (selectedLink && !selectedLink.readonly)
            applyLinks({ ...current, connections: current.connections.filter((c) => c.key !== selectedLink.key) })
    }
    function travel(action?: () => void) {
        if (!action) return
        selectLink()
        action()
    }
    function arrangeVisible() {
        selectLink()
        arrange()
        notify('flow.layoutApplied')
        requestAnimationFrame(() => flow.fitView({ duration: 250, padding: 0.23, maxZoom: 1.15 }))
    }
    useKeys({
        blocked: !!form || !!transition || !!deleting,
        picked,
        undo: () => travel(undo),
        redo: () => travel(redo),
        duplicate,
        copied: () => notify('flow.copied'),
        escape: () => {
            if (link || selected.length) selectLink()
        },
        remove: () => {
            if (selectedLink) disconnect()
            else if (picked && canRemove(current, picked)) confirm(picked)
        }
    })
    const pickedNode = picked && nodes.find((n) => n.id === picked.key)
    const start = picked && !picked.readonly ? picked : parent
    return (
        <section
            data-orchestration=""
            aria-label={t('section.orchestration')}
            className="relative isolate h-full overflow-hidden bg-background"
        >
            <div className="absolute top-3 right-3 z-10 flex h-(--canvas-bar) w-[min(10rem,calc(45%-2rem))] items-center rounded-2xl bg-card p-1 shadow-md ring-1 ring-foreground/10 sm:hidden">
                <Select
                    value=""
                    onValueChange={(id) => {
                        const agent = nodes.find((n) => n.id === id)
                        if (agent) {
                            selectLink()
                            focusAgent(agent.position)
                        }
                    }}
                >
                    <SelectTrigger
                        aria-label={t('flow.locate')}
                        className="w-full min-w-0 border-none px-2 shadow-none"
                    >
                        <span className="flex min-w-0 items-center gap-2">
                            <Focus />
                            <span className="truncate">{t('flow.locate')}</span>
                        </span>
                    </SelectTrigger>
                    <SelectContent position="popper">
                        {current.nodes.map((n) => (
                            <SelectItem key={n.key} value={n.key} textValue={n.title}>
                                <AgentAvatar title={n.title} avatar={n.avatar} />
                                <span className="max-w-48 truncate">{n.title}</span>
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div
                role="toolbar"
                aria-label={t('section.orchestration')}
                className="absolute top-[calc(var(--canvas-bar)+1.5rem)] right-3 z-10 flex min-h-(--canvas-bar) max-w-[calc(100%-1.5rem)] items-center gap-1 rounded-2xl bg-card px-(--canvas-bar-inset) shadow-md ring-1 ring-foreground/10 max-sm:left-3 sm:top-4 sm:right-4"
            >
                <h2
                    className="mr-1 flex items-center gap-2 border-r pr-3 pl-2 font-medium max-lg:sr-only"
                    title={t('hint.orchestration')}
                >
                    <Network className="size-4 text-muted-foreground" />
                    {t('section.orchestration')}
                </h2>
                <Tool label={t('flow.new')} withText icon={Plus} disabled={!parent} onClick={() => create()} />
                <div className="flex flex-1 items-center justify-between gap-1">
                    <Tool
                        label={t('flow.connect')}
                        hint={t(current.nodes.length < 2 ? 'flow.needAgents' : 'flow.connect')}
                        icon={LinkIcon}
                        disabled={!start || current.nodes.length < 2}
                        onClick={() => {
                            if (start)
                                selectLink({
                                    key: 'link_' + ++counter.current,
                                    from: start.key,
                                    to: '',
                                    type: 'agent',
                                    required: true,
                                    readonly: false
                                })
                        }}
                    />
                    <Tool
                        label={t('flow.undo')}
                        hint={t(undo ? 'flow.undo' : 'flow.noUndo')}
                        icon={RotateCcw}
                        disabled={!undo}
                        onClick={() => travel(undo)}
                    />
                    <Tool
                        label={t('flow.redo')}
                        hint={t(redo ? 'flow.redo' : 'flow.noRedo')}
                        icon={RotateCw}
                        disabled={!redo}
                        onClick={() => travel(redo)}
                    />
                    <Tool label={t('flow.layout')} icon={Hierarchy} disabled={!nodes.length} onClick={arrangeVisible} />
                    <Tool label={t('reload')} hint={t('flow.reloadHint')} icon={RefreshCw} onClick={refresh} />
                </div>
            </div>
            {notice && (
                <div
                    role="alert"
                    className="absolute inset-x-3 top-32 z-20 mx-auto flex w-fit items-center gap-2 rounded-xl border border-destructive/20 bg-card px-3 py-1 text-xs text-destructive shadow-md sm:top-20"
                >
                    {t('flow.invalid')}
                    <Button variant="ghost" size="icon-sm" aria-label={t('close')} onClick={() => warn(false)}>
                        <X />
                    </Button>
                </div>
            )}
            <div className="absolute inset-0 isolate bg-muted/25">
                {hint && (
                    <div
                        role="status"
                        className="absolute inset-x-4 bottom-20 z-20 mx-auto w-fit rounded-lg border bg-background px-3 py-2 text-xs shadow"
                    >
                        {t(hint)}
                    </div>
                )}
                {nodes.length ? (
                    <ReactFlow<AgentNode>
                        nodes={nodes}
                        edges={edges}
                        nodeTypes={nodeTypes}
                        fitView={!startingView}
                        defaultViewport={startingView}
                        ariaLabelConfig={{
                            'node.a11yDescription.default': t('flow.nodeKeys'),
                            'node.a11yDescription.keyboardDisabled': t('flow.nodeKeys'),
                            'node.a11yDescription.ariaLiveMessage': ({ x, y }) =>
                                t('flow.moved') + ' (' + x + ', ' + y + ')',
                            'edge.a11yDescription.default': t('flow.linkKeys'),
                            'minimap.ariaLabel': t('flow.map'),
                            'handle.ariaLabel': t('flow.port')
                        }}
                        onMoveEnd={(e, v) => {
                            if (e) remember(v)
                        }}
                        zoomOnDoubleClick={false}
                        selectionKeyCode="Shift"
                        multiSelectionKeyCode={['Meta', 'Control']}
                        fitViewOptions={{ padding: 0.22, maxZoom: 1.15 }}
                        minZoom={0.1}
                        maxZoom={2}
                        onEdgeClick={(_, e) => selectLink(current.connections.find((c) => c.key === e.id))}
                        onNodeClick={(e, n) => {
                            inspect(undefined)
                            warn(false)
                            if (!e.metaKey && !e.ctrlKey && !e.shiftKey) select([n.id])
                        }}
                        onNodeDoubleClick={(_, n) => {
                            if (!n.data.agent.readonly) show({ agent: n.data.agent })
                        }}
                        onPaneClick={() => selectLink()}
                        onNodesChange={(changes) => {
                            const dimensions = changes.filter((c) => c.type === 'dimensions')
                            if (dimensions.length)
                                measure((prev) => {
                                    const next = new Map(prev)
                                    let changed = false
                                    for (const c of dimensions) {
                                        const d = c.dimensions,
                                            old = prev.get(c.id)
                                        if (
                                            d &&
                                            d.width > 0 &&
                                            d.height > 0 &&
                                            (old?.width !== d.width || old?.height !== d.height)
                                        ) {
                                            next.set(c.id, d)
                                            changed = true
                                        }
                                    }
                                    return changed ? next : prev
                                })
                            const choices = changes.filter((c) => c.type === 'select')
                            if (choices.length)
                                select((old) => {
                                    const ids = new Set(old)
                                    for (const c of choices) c.selected ? ids.add(c.id) : ids.delete(c.id)
                                    return [...ids]
                                })
                            const positions = changes.filter((c) => c.type === 'position')
                            if (positions.length) {
                                const end = new Map<string, Point>()
                                move((prev) => {
                                    const next = new Map(prev)
                                    for (const c of positions)
                                        if (c.position && c.dragging) next.set(c.id, c.position)
                                        else next.delete(c.id)
                                    return next
                                })
                                for (const c of positions) if (c.position && !c.dragging) end.set(c.id, c.position)
                                if (end.size)
                                    commit({
                                        ...current,
                                        nodes: current.nodes.map((a) =>
                                            end.has(a.key) && !a.readonly ? { ...a, position: end.get(a.key)! } : a
                                        )
                                    })
                            }
                        }}
                        onConnect={(connection) => changeLink(candidate(connection, 'link_' + ++counter.current))}
                        onConnectEnd={(event, state) => {
                            if (
                                reconnect.current ||
                                state.isValid ||
                                state.toNode ||
                                !state.fromNode ||
                                state.fromHandle?.type !== 'source'
                            )
                                return
                            if (
                                !(event.target instanceof Element) ||
                                !event.target.classList.contains('react-flow__pane')
                            )
                                return
                            const source = current.nodes.find(
                                (n) => n.key === state.fromNode?.id && !n.readonly && !n.group
                            )
                            const pointer = 'changedTouches' in event ? event.changedTouches[0] : event
                            if (!source || !pointer) return
                            const point = flow.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY })
                            create(
                                source,
                                { x: point.x - nodeWidth / 2, y: point.y },
                                state.fromHandle.id === 'edge-out' ? 'edge' : 'agent'
                            )
                        }}
                        onReconnectStart={(_, edge) => {
                            reconnect.current = current.connections.find((c) => c.key === edge.id)
                        }}
                        onReconnect={(_, connection) => {
                            if (reconnect.current)
                                changeLink(candidate(connection, reconnect.current.key, reconnect.current))
                        }}
                        onReconnectEnd={() => {
                            reconnect.current = undefined
                        }}
                        deleteKeyCode={null}
                    >
                        <Background gap={1.25 * rem} size={rem / 12} />
                        <MiniMap
                            pannable
                            zoomable
                            position="bottom-left"
                            className="hidden overflow-hidden rounded-xl border shadow-sm md:block"
                            style={{
                                width: rem * 8.75,
                                height: rem * 5.75,
                                margin: '1rem',
                                bottom: 'calc(var(--canvas-bar) + 1.25rem)'
                            }}
                            nodeColor="var(--muted-foreground)"
                            maskColor="color-mix(in srgb, var(--muted) 65%, transparent)"
                        />
                    </ReactFlow>
                ) : (
                    <div className="grid h-full place-content-center justify-items-center gap-3">
                        <span>{t('primaryAgentRequired')}</span>
                        <Button onClick={openStudio}>{t('studio')}</Button>
                    </div>
                )}
                <div className="absolute bottom-5 left-3 z-10 flex items-center gap-3 sm:left-4">
                    <div
                        title={t('flow.nodeHint') + ' ' + t('flow.shortcuts')}
                        className="hidden min-h-(--canvas-bar) items-center gap-3 rounded-2xl bg-card px-3 text-xs text-muted-foreground shadow-md ring-1 ring-foreground/10 lg:flex"
                    >
                        <span className="flex items-center gap-1.5">
                            <span className="w-5 border-t-2 border-muted-foreground" />
                            {t('flow.agent')}
                        </span>
                        <span className="flex items-center gap-1.5">
                            <span className="w-5 border-t-2 border-dashed border-info" />
                            {t('flow.edge')}
                        </span>
                    </div>
                    <div
                        data-canvas-zoom=""
                        className="order-first flex min-h-(--canvas-bar) items-center gap-1 rounded-2xl bg-card p-1.5 shadow-md ring-1 ring-foreground/10"
                    >
                        <Tool side="top" label={t('flow.zoomOut')} icon={ZoomOut} onClick={() => flow.zoomOut()} />
                        <Tool side="top" label={t('flow.zoomIn')} icon={ZoomIn} onClick={() => flow.zoomIn()} />
                        <Tool
                            side="top"
                            label={t('flow.fit')}
                            icon={Focus}
                            onClick={() => flow.fitView({ duration: 250 })}
                        />
                    </div>
                </div>
            </div>
            {(link || (picked && inspected === picked.key)) && !form && !deleting && !transition && (
                <Panel
                    key={link?.key ?? picked?.key}
                    title={t(link ? 'flow.modify' : 'flow.details')}
                    anchor={pickedNode?.position}
                    nodeWidth={nodeWidth}
                >
                    {link ? (
                        <ConnectionPanel
                            key={link.key}
                            link={link}
                            graph={current}
                            apply={changeLink}
                            close={() => selectLink()}
                            disconnect={selectedLink ? disconnect : undefined}
                        />
                    ) : (
                        picked &&
                        pickedNode && (
                            <Inspector
                                agent={pickedNode.data.agent}
                                modelLabel={pickedNode.data.label}
                                graph={current}
                                edit={() => show({ agent: pickedNode.data.agent })}
                                duplicate={() => duplicate(picked)}
                                remove={() => confirm(picked)}
                                close={() => selectLink()}
                                open={(target) =>
                                    target === 'studio' ? openStudio() : openResource(target, picked.key)
                                }
                            />
                        )
                    )}
                </Panel>
            )}
            {transition && (
                <SwarmConfirmation
                    join={transition.join}
                    apply={() => {
                        commit(transition.graph)
                        ask(undefined)
                        selectLink()
                    }}
                    close={() => ask(undefined)}
                />
            )}
            {form && (
                <AgentEditor
                    key={form.agent.key}
                    form={form}
                    agents={current.nodes}
                    close={closeForm}
                    save={saveAgent}
                    editing={(v) => onEditing(v ? 'orchestration' : undefined)}
                />
            )}
            {deleting && (
                <ConfirmRemoval
                    agent={deleting}
                    onClose={() => confirm(undefined)}
                    onRemove={() => {
                        commit(remove(current, deleting))
                        select([])
                        confirm(undefined)
                    }}
                />
            )}
        </section>
    )
}
