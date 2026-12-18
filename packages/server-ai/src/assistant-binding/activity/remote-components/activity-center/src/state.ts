import type { ActivityNode, ActivityWork } from './model'

export function executionTree(work: ActivityWork) {
    const result: { node: ActivityNode; level: number }[] = []
    const candidates = [...work.steps, ...work.children]
    const seen = new Set<string>()
    function add(node: ActivityNode, level: number) {
        if (seen.has(node.key)) return
        seen.add(node.key)
        result.push({ node, level })
        for (const child of work.children) if (child.parent === node.key) add(child, level + 1)
    }
    add(work, 0)
    for (const step of candidates) if (!step.parent) add(step, 1)
    for (const orphan of candidates) add(orphan, 1)
    return result
}

export function elapsed(start: string | null | undefined, until: string | null | undefined) {
    if (!start || !until) return '—'
    const seconds = Math.floor((Date.parse(until) - Date.parse(start)) / 1000)
    if (!Number.isFinite(seconds) || seconds < 0) return '—'
    if (seconds >= 86400) return Math.floor(seconds / 86400) + 'd ' + (Math.floor(seconds / 3600) % 24) + 'h'
    const pad = (n: number) => String(n).padStart(2, '0')
    return (
        (seconds >= 3600 ? Math.floor(seconds / 3600) + ':' : '') +
        pad(Math.floor(seconds / 60) % 60) +
        ':' +
        pad(seconds % 60)
    )
}

export function groupActivities(items: ActivityWork[], by: 'assistant' | 'project' | 'runtime') {
    const groups = new Map<string, { id: string; name?: string; items: ActivityWork[] }>()
    for (const item of items) {
        const entity =
            by === 'assistant' ? (item.assistant ?? item.executor) : by === 'project' ? item.project : undefined
        const provider = by === 'runtime' ? item.primary.provider : undefined
        const key = entity?.id ?? provider ?? ''
        if (!groups.has(key)) groups.set(key, { id: key, name: entity?.name ?? provider ?? undefined, items: [] })
        groups.get(key)?.items.push(item)
    }
    return [...groups.values()]
}

export function matchesSelection(n: ActivityNode, key: string) {
    return n.key === key || (!!n.observation && 'execution/' + n.observation.id === key)
}
