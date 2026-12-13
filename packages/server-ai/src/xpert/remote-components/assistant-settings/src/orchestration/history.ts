import { useEffect, useReducer, useRef } from 'react'
import dagre from '@dagrejs/dagre'
import type { Agent, CanvasGeometry, Graph, Point } from './model'

type Step = { graph: Graph; layout: Map<string, Point> }
type History = { past: Step[]; present: Step; future: Step[] }
type Action =
    | { type: 'undo' | 'redo' }
    | { type: 'edit'; graph: Graph }
    | { type: 'layout'; layout: Map<string, Point> }
function reduce(state: History, action: Action): History {
    const { past, present, future } = state
    if (action.type === 'undo')
        return past.length
            ? { past: past.slice(0, -1), present: past[past.length - 1], future: [present, ...future] }
            : state
    if (action.type === 'redo')
        return future.length ? { past: [...past, present], present: future[0], future: future.slice(1) } : state
    if (action.type !== 'edit' && action.type !== 'layout') return state
    const next =
        action.type === 'layout'
            ? { ...present, layout: action.layout }
            : { graph: action.graph, layout: new Map(present.layout) }
    if (action.type === 'edit' && next.layout.size) {
        const old = new Map(present.graph.nodes.map((n) => [n.key, n.position]))
        for (const n of next.graph.nodes) if (n.position !== old.get(n.key)) next.layout.delete(n.key)
    }
    return { past: [...past.slice(-49), present], present: next, future: [] }
}

// Temporary layout is presentation only. A drag commits the positions of the moved nodes.
export function useHistory(initial: Graph, geometry: CanvasGeometry) {
    const [state, send] = useReducer(reduce, { past: [], present: { graph: initial, layout: new Map() }, future: [] })
    return {
        current: state.present.graph,
        layout: state.present.layout,
        commit: (graph: Graph) => send({ type: 'edit', graph }),
        arrange: () => send({ type: 'layout', layout: arrange(state.present.graph, geometry) }),
        undo: state.past.length ? () => send({ type: 'undo' }) : undefined,
        redo: state.future.length ? () => send({ type: 'redo' }) : undefined
    }
}
function arrange(current: Graph, { nodeWidth, rowHeight, columnGap, rowGap }: CanvasGeometry) {
    const g = new dagre.graphlib.Graph()
    g.setGraph({ rankdir: 'TB', nodesep: columnGap, ranksep: rowGap })
    g.setDefaultEdgeLabel(() => ({}))
    for (const node of current.nodes)
        g.setNode(node.key, { width: nodeWidth, height: node.protected ? rowHeight * 1.35 : rowHeight })
    for (const c of current.connections)
        if (c.type === 'agent' || !current.connections.some((other) => other.type === 'agent' && other.to === c.to))
            g.setEdge(c.from, c.to)
    dagre.layout(g)
    return new Map(
        current.nodes.map((n) => {
            const p = g.node(n.key)
            return [n.key, { x: p.x - p.width / 2, y: p.y - p.height / 2 }]
        })
    )
}

export function useKeys(options: {
    blocked: boolean
    picked?: Agent
    undo: () => void
    redo: () => void
    duplicate: (a: Agent) => void
    copied: () => void
    remove: () => void
    escape: () => void
}) {
    const clipboard = useRef<Agent>()
    useEffect(() => {
        function key(e: KeyboardEvent) {
            if (
                e.defaultPrevented ||
                options.blocked ||
                e.isComposing ||
                document.querySelector('[role=dialog],[role=alertdialog],[role=listbox]') ||
                (e.target instanceof Element && e.target.closest('input,textarea,[contenteditable=true]'))
            )
                return
            const command = e.ctrlKey || e.metaKey
            const picked = options.picked
            const k = e.key.toLowerCase()
            if (command && k === 'z') e.shiftKey ? options.redo() : options.undo()
            else if (command && k === 'y') options.redo()
            else if (command && k === 'c' && picked && !picked.readonly) {
                clipboard.current = picked
                options.copied()
            } else if (command && k === 'v' && clipboard.current) options.duplicate(clipboard.current)
            else if (command && k === 'd' && picked && !picked.readonly) options.duplicate(picked)
            else if (k === 'delete' || k === 'backspace') options.remove()
            else if (k === 'escape') options.escape()
            else return
            e.preventDefault()
        }
        window.addEventListener('keydown', key)
        return () => window.removeEventListener('keydown', key)
    }, [options])
}
