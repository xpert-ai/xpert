import { useReducer } from 'react'
import dagre from '@dagrejs/dagre'
import type { XYPosition as Point } from '@xyflow/react'
export type WorkflowGeometry = { nodeWidth: number; rowHeight: number; columnGap: number; rowGap: number }
export type LayoutGraph = {
  direction?: 'TB' | 'LR'
  nodes: { key: string; position: Point; height?: number }[]
  connections: { from: string; to: string }[]
}
type Step<G> = { graph: G; layout: Map<string, Point> }
type History<G> = { past: Step<G>[]; present: Step<G>; future: Step<G>[] }
type Action<G> = { type: 'undo' | 'redo' } | { type: 'edit'; graph: G } | { type: 'layout'; layout: Map<string, Point> }
function reduce<G>(state: History<G>, action: Action<G>, view: (graph: G) => LayoutGraph): History<G> {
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
    const old = new Map(view(present.graph).nodes.map((n) => [n.key, n.position]))
    for (const n of view(next.graph).nodes) if (n.position !== old.get(n.key)) next.layout.delete(n.key)
  }
  return { past: [...past.slice(-49), present], present: next, future: [] }
}

// Temporary layout is presentation only. A drag commits the positions of the moved nodes.
export function useWorkflowHistory<G>(initial: G, geometry: WorkflowGeometry, view: (graph: G) => LayoutGraph) {
  const [state, send] = useReducer((s: History<G>, a: Action<G>) => reduce(s, a, view), {
    past: [],
    present: { graph: initial, layout: new Map() },
    future: []
  })
  return {
    current: state.present.graph,
    layout: state.present.layout,
    commit: (graph: G) => send({ type: 'edit', graph }),
    arrange: () => send({ type: 'layout', layout: arrange(view(state.present.graph), geometry) }),
    undo: state.past.length ? () => send({ type: 'undo' }) : undefined,
    redo: state.future.length ? () => send({ type: 'redo' }) : undefined
  }
}
export function arrange(current: LayoutGraph, { nodeWidth, rowHeight, columnGap, rowGap }: WorkflowGeometry) {
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: current.direction ?? 'TB', nodesep: columnGap, ranksep: rowGap })
  g.setDefaultEdgeLabel(() => ({}))
  for (const node of current.nodes) g.setNode(node.key, { width: nodeWidth, height: node.height ?? rowHeight })
  for (const c of current.connections) g.setEdge(c.from, c.to)
  dagre.layout(g)
  return new Map(
    current.nodes.map((n) => {
      const p = g.node(n.key)
      return [n.key, { x: p.x - p.width / 2, y: p.y - p.height / 2 }]
    })
  )
}
