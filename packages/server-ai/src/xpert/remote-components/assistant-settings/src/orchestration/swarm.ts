import type { Graph, Link } from './model'

// A reciprocal pair only joins the primary Swarm through other reciprocal delegations.
export function swarm(graph: Graph) {
    const delegates = graph.connections.filter((c) => c.type === 'agent')
    const pairs = new Set(delegates.map((c) => JSON.stringify([c.from, c.to])))
    const mutual = delegates.filter((c) => pairs.has(JSON.stringify([c.to, c.from])))
    const primary = graph.nodes.find((n) => n.primary)
    const members = new Set(primary ? [primary.key] : [])
    for (const key of members) for (const c of mutual) if (c.from === key) members.add(c.to)
    return new Set(mutual.filter((c) => members.has(c.from)).map((c) => c.key))
}
export function makesCycle(graph: Graph, link: Link) {
    const next = { ...graph, connections: [...graph.connections.filter((c) => c.key !== link.key), link] }
    const partners = swarm(next)
    if (partners.has(link.key)) return false
    const seen = new Set([link.to])
    for (const id of seen)
        for (const c of next.connections)
            if (c.type === 'agent' && c.from === id && !partners.has(c.key)) seen.add(c.to)
    return seen.has(link.from)
}
