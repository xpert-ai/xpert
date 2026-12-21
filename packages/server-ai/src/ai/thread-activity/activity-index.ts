import type { ThreadActivitySnapshot } from '@xpert-ai/contracts'

// One table per snapshot. Replacing the table always starts a self-contained frame.
// This keeps avatar references independent of row order and out of the domain model.
export function activityIndex(snapshot: ThreadActivitySnapshot) {
    const avatars: object[] = []
    const byValue = new Map<string, number>()
    const byObject = new Map<object, number>()
    function pack(row: { id: string; avatar?: object }) {
        const avatar = row.avatar
        if (!avatar) return row
        let index = byObject.get(avatar)
        if (index === undefined) {
            const key = JSON.stringify(avatar)
            index = byValue.get(key)
            if (index === undefined) {
                index = avatars.push(avatar) - 1
                byValue.set(key, index)
            }
            byObject.set(avatar, index)
        }
        return { ...row, avatar: index }
    }
    return {
        ...snapshot,
        agentRuns: snapshot.agentRuns?.map(pack),
        backgroundTasks: snapshot.backgroundTasks?.map(pack),
        avatars
    }
}

type Index = ReturnType<typeof activityIndex>
export type IndexedFrame = { id: string; data: Index }

// Numeric slots refer only to the same slot of the last frame on this subscription.
// New lengths and missing arrays are authoritative, including removals and revocations.
export function activityDelta(current: Index, previous?: IndexedFrame) {
    if (
        !previous ||
        current.threadId !== previous.data.threadId ||
        JSON.stringify(current.avatars) !== JSON.stringify(previous.data.avatars)
    )
        return current
    function diff(rows: object[] | undefined, before: object[] | undefined) {
        return rows?.map((row, i) => (before?.[i] && JSON.stringify(row) === JSON.stringify(before[i]) ? i : row))
    }
    return {
        ...current,
        baseId: previous.id,
        avatars: undefined,
        runs: diff(current.runs, previous.data.runs),
        agentRuns: diff(current.agentRuns, previous.data.agentRuns),
        backgroundTasks: diff(current.backgroundTasks, previous.data.backgroundTasks)
    }
}
