import { debugMessagesSchema, type CheckpointMark, type DebugMessage } from '../../../checkpoint.schema'

function atOrBefore(marks: CheckpointMark[], time: number) {
    for (let i = marks.length - 1; i >= 0; i--) if (marks[i].at <= time) return i
    return -1
}
export function checkpointAt(marks: CheckpointMark[], time?: number, step?: number, ended?: number) {
    if (time != null) return atOrBefore(marks, time)
    if (step != null) {
        const match = marks.findIndex((m) => m.step === step)
        if (match >= 0) return match
    }
    return ended == null ? marks.length - 1 : atOrBefore(marks, ended)
}
export function children(value: unknown): [string, unknown][] {
    if (!value || typeof value !== 'object') return []
    return Object.entries(value)
}
export function same(a: unknown, b: unknown) {
    return a === b || JSON.stringify(a) === JSON.stringify(b)
}
export function pathFor(path: string, field: string, array: boolean) {
    return array ? path + '[' + field + ']' : path ? path + '.' + field : field
}
export function stateChanges(before: unknown, after: unknown) {
    const changes: { path: string; before: unknown; after: unknown }[] = []
    function visit(path: string, a: unknown, b: unknown) {
        if (same(a, b)) return
        if (a && b && typeof a === 'object' && typeof b === 'object' && Array.isArray(a) === Array.isArray(b)) {
            const left = new Map(children(a)),
                right = new Map(children(b))
            for (const field of new Set([...left.keys(), ...right.keys()]))
                visit(pathFor(path, field, Array.isArray(b)), left.get(field), right.get(field))
        } else changes.push({ path, before: a, after: b })
    }
    visit('', before, after)
    return changes
}

export function messageSources(values: unknown) {
    const lists = new Map<string, DebugMessage[]>()
    function visit(path: string, value: unknown) {
        for (const [key, child] of children(value)) {
            const next = pathFor(path, key, false)
            if (key === 'messages' && Array.isArray(child)) {
                const result = debugMessagesSchema.safeParse(child)
                if (result.success) lists.set(next, result.data)
            } else if (!Array.isArray(child)) visit(next, child)
        }
    }
    visit('', values)
    return lists
}
export function messageRows(messages: DebugMessage[], previous?: DebugMessage[]) {
    const byId = new Map(previous?.filter((m) => m.id).map((m) => [m.id, m]))
    const tools = new Map<string, number[]>()
    const callIds = (m: DebugMessage) =>
        [m.tool_call_id, ...(m.tool_calls?.map((c) => c.id) ?? [])].filter((id): id is string => !!id)
    messages.forEach((message, i) => {
        for (const id of callIds(message)) tools.set(id, [...(tools.get(id) ?? []), i])
    })
    return messages.map((message, i) => {
        const before = message.id ? byId.get(message.id) : previous?.[i]
        const change = previous == null || same(before, message) ? undefined : before ? 'changed' : 'added'
        const links = callIds(message)
            .flatMap((id) => tools.get(id) ?? [])
            .filter((j) => j !== i)
        return { message, i, change, links }
    })
}
