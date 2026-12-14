import { Tool } from './tool'
import { StepPanel } from './step-panel'
import { initialConfig } from './workflow-fields'
import { type Kind, routeFor, RoutePanel, registry, workflowEdge, workflowNode } from './workflow'
import {
    WorkflowPalette,
    WorkflowEditor,
    WorkflowBlock,
    type WorkflowBlockNode
} from '@xpert-ai/shadcn-ui/workflow-editor'
import { useHistory, useKeys } from './history'
import { Panel, SwarmConfirmation } from './panel'
import { swarm } from './swarm'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
    ReactFlowProvider,
    MarkerType,
    useReactFlow,
    type Edge,
    type Connection,
    type Viewport
} from '@xpert-ai/shadcn-ui/workflow-editor'
import { AgentAvatar } from '../identity'
import { Button, Select, SelectTrigger, SelectContent, SelectItem, TooltipProvider } from '@xpert-ai/shadcn-ui'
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
    X
} from '@/icons/hugeicons'
import { useText } from '../i18n'
import { identity, type Model, type Section } from '../model'
import { useCatalog } from '../models'
import { Pending, useData } from '../ui'
import { AgentCard, type AgentNode } from './agent-node'
import { candidate, legalLink, ConnectionPanel } from './connections'
import { Inspector, AgentEditor, ConfirmRemoval, type AgentForm, type Resource } from './inspector'
import { canRemove, duplicateFields, newAgent, insertAgent, changesFor, remove } from './editor'
import {
    graph,
    canvasGeometry,
    type Workflow,
    type Route,
    type Graph,
    type Link,
    type Agent,
    type Point
} from './model'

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
type Drop = { from: string; port?: string; position: Point }
type CanvasNode = AgentNode | WorkflowBlockNode
const nodeTypes = { agent: AgentCard, workflow: WorkflowBlock }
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
    const flow = useReactFlow<CanvasNode>()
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
    const reconnect = useRef<{ key: string; link?: Link; route?: Route }>()
    const [route, setRoute] = useState<Route>()
    const definition = registry(t)
    const [palette, choose] = useState<Drop | true>()
    const [adding, add] = useState<{ step: Workflow; drop?: Drop }>()
    const [stepDirty, mark] = useState(false)
    function editStep() {
        mark(true)
        onEditing('orchestration')
    }
    function closeStep() {
        mark(false)
        add(undefined)
        onEditing(undefined)
        selectLink()
    }
    function pick(kind: Kind) {
        const drop = palette === true ? undefined : palette
        choose(undefined)
        if (kind === 'agent') {
            if (drop) {
                const source = current.nodes.find((n) => n.key === drop.from)
                if (source && !drop.port) create(source, drop.position, 'edge')
                else if (parent)
                    show({
                        agent: newAgent(current, parent, 'new_' + ++counter.current, geometry, drop.position),
                        drop
                    })
            } else create()
            return
        }
        const position =
            drop?.position ??
            flow.screenToFlowPosition({
                x: window.innerWidth / 2 - nodeWidth / 2,
                y: window.innerHeight / 2 - rowHeight / 2
            })
        if (!drop) {
            while (
                [...current.nodes, ...current.workflows].some(
                    (n) =>
                        Math.abs(n.position.x - position.x) < nodeWidth + rem &&
                        Math.abs(n.position.y - position.y) < rowHeight + rem
                )
            )
                position.x += nodeWidth + geometry.columnGap
        }
        selectLink()
        const key = 'new_' + ++counter.current
        const step: Workflow = {
            key,
            title: definition.get(kind)!.label,
            kind,
            group: '',
            readonly: false,
            protected: false,
            position,
            config: initialConfig(kind, current)
        }
        add({ step, drop })
        editStep()
    }
    function applyStep(item: Workflow) {
        const next = {
            ...current,
            workflows: adding
                ? [...current.workflows, item]
                : current.workflows.map((w) => (w.key === item.key ? item : w))
        }
        const drop = adding?.drop
        if (drop) {
            const edge = routeFor(next, 'link_' + ++counter.current, drop.from, item.key, drop.port)
            if (!edge) {
                warn(true)
                return
            }
            next.routes = [...current.routes, edge]
        }
        commit(next)
        if (adding) requestAnimationFrame(() => focusAgent(item.position))
        closeStep()
    }
    function deleteStep(item: Workflow) {
        commit({
            ...current,
            workflows: current.workflows.filter((w) => w.key !== item.key),
            routes: current.routes.filter((c) => c.from !== item.key && c.to !== item.key)
        })
        closeStep()
    }

    const [dragging, setDragging] = useState(false)
    const counter = useRef(0)
    const pending = useMemo(() => changesFor(initial, current), [initial, current])
    useEffect(() => onChange(pending), [pending, onChange])
    const picked = selected.length === 1 ? current.nodes.find((n) => n.key === selected[0]) : undefined
    // Preserve the second pointer event when a right-hand node sits under the inspector.
    const [inspected, inspectNode] = useState<string>()
    useEffect(() => {
        if (!picked || dragging) {
            inspectNode(undefined)
            return
        }
        const timer = window.setTimeout(() => inspectNode(picked.key), 220)
        return () => window.clearTimeout(timer)
    }, [picked?.key, dragging])
    const parent =
        current.nodes.find((a) => a.primary && !a.readonly && !a.group) ??
        current.nodes.find((a) => !a.readonly && !a.group)
    function selectLink(value?: Link) {
        select([])
        inspect(value)
        setRoute(undefined)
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
    function selectRoute(item: Route) {
        selectLink()
        setRoute(item)
    }
    function applyRoute(item: Route) {
        const exists = current.routes.some((e) => e.key === item.key)
        commit({
            ...current,
            routes: exists ? current.routes.map((e) => (e.key === item.key ? item : e)) : [...current.routes, item]
        })
        selectLink()
    }
    function disconnectRoute() {
        if (!route || route.readonly) return
        commit({ ...current, routes: current.routes.filter((c) => c.key !== route.key) })
        selectLink()
    }
    function proposed(c: Connection | Edge, key: string) {
        const old = reconnect.current
        if (
            !old?.link &&
            c.targetHandle === 'edge-in' &&
            (c.sourceHandle === 'edge-out' || c.sourceHandle?.startsWith('route-'))
        ) {
            const route = routeFor(
                current,
                key,
                c.source,
                c.target,
                c.sourceHandle === 'edge-out' ? undefined : c.sourceHandle.slice(6)
            )
            if (route) return { route }
        }
        if (old?.route) return
        const link = candidate(
            {
                source: c.source,
                target: c.target,
                sourceHandle: c.sourceHandle ?? null,
                targetHandle: c.targetHandle ?? null
            },
            key,
            old?.link
        )
        if (link && legalLink(current, link)) return { link }
    }
    function connect(c: Connection) {
        const next = proposed(c, reconnect.current?.key ?? 'link_' + ++counter.current)
        if (next?.route) applyRoute(next.route)
        else changeLink(next?.link)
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
        if (form?.drop) {
            const graph = { ...current, nodes: [...current.nodes, agent] }
            const r = routeFor(graph, 'link_' + ++counter.current, form.drop.from, agent.key, form.drop.port)
            if (!r) {
                warn(true)
                return
            }
            commit({ ...graph, routes: [...current.routes, r] })
            closeForm()
            requestAnimationFrame(() => focusAgent(agent.position))
            return
        }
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
    const agents: AgentNode[] = current.nodes.map((item) => {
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

            position: layout.get(agent.key) ?? agent.position,
            style: { width: nodeWidth },
            data: { agent, label: m?.label, icon: m?.display.provider?.iconUrl }
        }
    })
    const nodes: CanvasNode[] = [
        ...agents,
        ...current.workflows.map((item) => ({
            ...workflowNode(item, current, t, definition),
            selected: selected.includes(item.key),
            position: layout.get(item.key) ?? item.position,
            style: { width: nodeWidth }
        }))
    ]
    const workflow =
        adding?.step ?? (selected.length === 1 ? current.workflows.find((n) => n.key === selected[0]) : undefined)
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
    edges.push(
        ...current.routes.map(
            (r): Edge => ({
                ...workflowEdge(r, t),
                selected: route?.key === r.key,
                domAttributes: {
                    onKeyDownCapture: (e) => {
                        if (e.key === 'Enter' || e.key === ' ') selectRoute(r)
                    }
                }
            })
        )
    )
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
        blocked: stepDirty || !!palette || !!form || !!transition || !!deleting,
        picked,
        undo: () => travel(undo),
        redo: () => travel(redo),
        duplicate,
        copied: () => notify('flow.copied'),
        escape: () => {
            if (link || route || selected.length) selectLink()
        },
        remove: () => {
            if (route) disconnectRoute()
            else if (selectedLink) disconnect()
            else if (picked && canRemove(current, picked)) confirm(picked)
        }
    })
    const pickedNode = picked && agents.find((n) => n.id === picked.key)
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
                        {current.workflows.map((n) => (
                            <SelectItem key={n.key} value={n.key} textValue={n.title}>
                                {definition.get(n.kind)?.icon}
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
                <Tool label={t('wf.add')} withText icon={Plus} disabled={!nodes.length} onClick={() => choose(true)} />
                <div className="flex flex-1 items-center justify-between gap-1">
                    <Tool
                        label={t('flow.connect')}
                        hint={t(nodes.length < 2 ? 'flow.needAgents' : 'flow.connect')}
                        icon={LinkIcon}
                        disabled={!start || nodes.length < 2}
                        onClick={() => {
                            if (start && current.workflows.length && (workflow || current.nodes.length === 1)) {
                                const item =
                                    workflow && !workflow.readonly && workflow.config?.type !== 'end'
                                        ? workflow
                                        : undefined
                                selectRoute({
                                    key: 'link_' + ++counter.current,
                                    from: item?.key ?? start.key,
                                    to: '',
                                    type: 'edge',
                                    port: item?.config?.type === 'if-else' ? item.config.cases[0].caseId : undefined,
                                    readonly: false
                                })
                                return
                            }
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
                    <WorkflowEditor<CanvasNode>
                        rem={rem}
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
                        onEdgeClick={(_, e) => {
                            const next = current.routes.find((r) => r.key === e.id)
                            if (next) selectRoute(next)
                            else selectLink(current.connections.find((c) => c.key === e.id))
                        }}
                        onNodeClick={(e, n) => {
                            setRoute(undefined)
                            inspect(undefined)
                            warn(false)
                            if (!e.metaKey && !e.ctrlKey && !e.shiftKey) select([n.id])
                        }}
                        onNodeDoubleClick={(_, n) => {
                            if (n.type === 'agent' && !n.data.agent.readonly) show({ agent: n.data.agent })
                        }}
                        onPaneClick={() => selectLink()}
                        onNodeDragStart={() => setDragging(true)}
                        onNodeDragStop={() => setDragging(false)}
                        onSelectionChange={select}
                        onPositions={(end) =>
                            commit({
                                ...current,
                                workflows: current.workflows.map((n) =>
                                    end.has(n.key) && !n.readonly ? { ...n, position: end.get(n.key)! } : n
                                ),
                                nodes: current.nodes.map((n) =>
                                    end.has(n.key) && !n.readonly ? { ...n, position: end.get(n.key)! } : n
                                )
                            })
                        }
                        isValidConnection={(c) => !!proposed(c, reconnect.current?.key ?? '')}
                        onConnect={connect}
                        onConnectEnd={(event, state) => {
                            if (state.toNode && !state.isValid) warn(true)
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
                            if (!pointer) return
                            const point = flow.screenToFlowPosition({ x: pointer.clientX, y: pointer.clientY })
                            const position = { x: point.x - nodeWidth / 2, y: point.y }
                            const handle = state.fromHandle.id
                            if (handle === 'agent-out') {
                                if (source) create(source, position)
                                return
                            }
                            if (handle === 'edge-out' || handle?.startsWith('route-'))
                                choose({
                                    from: state.fromNode.id,
                                    position,
                                    port: handle === 'edge-out' ? undefined : handle.slice(6)
                                })
                        }}
                        onReconnectStart={(_, edge) => {
                            reconnect.current = {
                                key: edge.id,
                                link: current.connections.find((c) => c.key === edge.id),
                                route: current.routes.find((c) => c.key === edge.id)
                            }
                        }}
                        onReconnect={(_, connection) => {
                            if (reconnect.current) connect(connection)
                        }}
                        onReconnectEnd={() => {
                            reconnect.current = undefined
                        }}
                    />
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
            {route && !form && (
                <Panel key={route.key} title={t('wf.link')} nodeWidth={nodeWidth}>
                    <RoutePanel
                        initial={route}
                        graph={current}
                        apply={applyRoute}
                        close={() => selectLink()}
                        disconnect={current.routes.some((c) => c.key === route.key) ? disconnectRoute : undefined}
                    />
                </Panel>
            )}
            {palette && (
                <WorkflowPalette
                    items={definition.list((kind) => {
                        if (kind === 'agent') return !!parent
                        if (palette === true) return true
                        if (kind === 'agent-workflow')
                            return !palette.port && current.nodes.some((n) => n.key === palette.from)
                        return true
                    })}
                    labels={{ title: t('wf.add'), search: t('wf.search'), empty: t('wf.empty') }}
                    onClose={() => choose(undefined)}
                    onPick={pick}
                />
            )}
            {stepDirty && <div className="absolute inset-0 z-10" aria-hidden="true" />}
            {workflow && !link && !form && (
                <Panel
                    key={workflow.key}
                    title={t('wf.properties')}
                    anchor={layout.get(workflow.key) ?? workflow.position}
                    nodeWidth={nodeWidth}
                >
                    <StepPanel
                        node={workflow}
                        graph={current}
                        fresh={!!adding}
                        apply={applyStep}
                        remove={() => deleteStep(workflow)}
                        close={closeStep}
                        openStudio={openStudio}
                        editing={editStep}
                    />
                </Panel>
            )}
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
                            createRoute={
                                current.workflows.length && !selectedLink
                                    ? () =>
                                          selectRoute({
                                              key: link.key,
                                              type: 'edge',
                                              from: link.from,
                                              to: '',
                                              readonly: false
                                          })
                                    : undefined
                            }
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
