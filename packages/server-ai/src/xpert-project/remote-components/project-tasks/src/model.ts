import { resolveI18nText } from '@xpert-ai/contracts'
import type { Graph, Node } from './bridge'
export type View = 'all' | 'tree' | 'gantt' | 'board'
export type Grouping = 'hierarchy' | 'pipelineStage' | 'none' | 'status' | 'assignee' | 'kind'
export type Scale = 'hour' | 'day' | 'week'
export type Sort = 'source' | 'title' | 'start'
export type Attempt = Graph['executions'][number]
export const statuses: Node['status'][] = ['todo', 'in_progress', 'review', 'blocked', 'paused', 'done', 'cancelled']
export interface Filters {
    search: string
    statuses: string[]
    assignee: string
    kind: string
    pipelineInstance?: { id: string; title: string }
    includeInactive?: boolean
}
export interface TaskRow {
    type: 'task'
    task: Node
    depth: number
    hasChildren: boolean
    contextOnly: boolean
}
export interface GroupRow {
    type: 'group'
    id: string
    value: string
    count: number
    section?: 'instance' | 'stage' | 'noPipeline' | 'noStage' | 'sharedStages'
    depth?: number
}
export type Row = TaskRow | GroupRow
export const initialFilters: Filters = { search: '', statuses: [], assignee: '', kind: '' }
export function filteredTasks(tasks: Node[], filters: Filters, sort: Sort): Node[] {
    const search = filters.search.trim().toLocaleLowerCase()
    const result = tasks.filter(
        (task) =>
            (filters.includeInactive || !task.pipelineDisposition || task.pipelineDisposition === 'active') &&
            (!filters.pipelineInstance || task.pipelineInstanceId === filters.pipelineInstance.id) &&
            (!search ||
                task.title.toLocaleLowerCase().includes(search) ||
                task.pipelineInstanceTitle?.toLocaleLowerCase().includes(search)) &&
            (!filters.statuses.length || filters.statuses.includes(task.status)) &&
            (!filters.assignee || (task.assigneeXpertId ?? 'unassigned') === filters.assignee) &&
            (!filters.kind || task.kind === filters.kind)
    )
    if (sort === 'title') result.sort((a, b) => a.title.localeCompare(b.title))
    if (sort === 'start')
        result.sort(
            (a, b) =>
                (a.plannedStartAt ? Date.parse(a.plannedStartAt) : Infinity) -
                (b.plannedStartAt ? Date.parse(b.plannedStartAt) : Infinity)
        )
    return result
}
/** Keep matching descendants reachable even when an ancestor is filtered or collapsed. */
export function buildRows(
    tasks: Node[],
    filters: Filters,
    grouping: Grouping,
    collapsed: Set<string>,
    sort: Sort,
    locale = 'en-US'
): Row[] {
    const matches = filteredTasks(tasks, filters, sort)
    if (grouping === 'pipelineStage') return pipelineStageRows(tasks, matches, filters, collapsed, sort, locale)
    if (grouping === 'hierarchy') return hierarchyRows(tasks, matches, filters, collapsed, sort)
    const row = (task: Node): TaskRow => ({ type: 'task', task, depth: 0, hasChildren: false, contextOnly: false })
    if (grouping === 'none') return matches.map(row)
    const groups = new Map<string, Node[]>()
    matches.forEach((task) => {
        const value = grouping === 'assignee' ? (task.assigneeXpertId ?? 'unassigned') : task[grouping]
        groups.set(value, [...(groups.get(value) ?? []), task])
    })
    return [...groups].flatMap(([value, items]): Row[] => [
        { type: 'group', id: `group:${value}`, value, count: items.length },
        ...items.map(row)
    ])
}
function hierarchyRows(
    tasks: Node[],
    matches: Node[],
    filters: Filters,
    collapsed: Set<string>,
    sort: Sort,
    depth = 0,
    parentOf: (task: Node) => string | null = (task) => task.parentTaskId
): TaskRow[] {
    const instanceId = filters.pipelineInstance?.id
    const scoped = instanceId ? tasks.filter((task) => task.pipelineInstanceId === instanceId) : tasks
    const byId = new Map(scoped.map((task) => [task.id, task]))
    const children = new Map<string | null, Node[]>()
    for (const task of scoped) {
        const candidate = parentOf(task)
        const parent = candidate && byId.has(candidate) ? candidate : null
        const siblings = children.get(parent)
        if (siblings) siblings.push(task)
        else children.set(parent, [task])
    }
    const included = new Set(matches.map((task) => task.id))
    matches.forEach((task) => {
        let parent = parentOf(task)
        const visited = new Set<string>()
        while (parent && !visited.has(parent)) {
            visited.add(parent)
            included.add(parent)
            const ancestor = byId.get(parent)
            parent = ancestor ? parentOf(ancestor) : null
        }
    })
    const filtering =
        !!filters.pipelineInstance ||
        !!filters.search.trim() ||
        !!filters.statuses.length ||
        !!filters.kind ||
        !!filters.assignee
    const result: TaskRow[] = [],
        visited = new Set<string>(),
        matched = new Set(matches.map((task) => task.id))
    const visit = (parent: string | null, depth: number) => {
        const siblings = filteredTasks(children.get(parent) ?? [], { ...initialFilters, includeInactive: true }, sort)
        siblings.forEach((task) => {
            if (visited.has(task.id) || !included.has(task.id)) return
            visited.add(task.id)
            result.push({
                type: 'task',
                task,
                depth,
                hasChildren: children.has(task.id) && !filtering,
                contextOnly: !matched.has(task.id)
            })
            if (filtering || !collapsed.has(task.id)) visit(task.id, depth + 1)
        })
    }
    visit(null, depth)
    return result
}

function pipelineStageRows(
    tasks: Node[],
    matches: Node[],
    filters: Filters,
    collapsed: Set<string>,
    sort: Sort,
    locale: string
): Row[] {
    const result: Row[] = []
    const matched = new Set(matches.map((task) => task.id))
    const instances = new Map<string | null, Node[]>()
    for (const task of tasks) {
        const key = task.pipelineInstanceId ?? null
        const members = instances.get(key) ?? []
        members.push(task)
        instances.set(key, members)
    }
    for (const [id, members] of instances) {
        const count = members.reduce((sum, task) => sum + Number(matched.has(task.id)), 0)
        if (!count) continue
        const instanceId = JSON.stringify(['pipeline', id])
        result.push({
            type: 'group',
            id: instanceId,
            section: id ? 'instance' : 'noPipeline',
            value: members[0].pipelineInstanceTitle ?? id ?? '',
            depth: 0,
            count
        })
        if (collapsed.has(instanceId)) continue
        if (!id) {
            result.push(
                ...hierarchyRows(
                    members,
                    members.filter((task) => matched.has(task.id)),
                    filters,
                    collapsed,
                    sort,
                    1
                )
            )
            continue
        }
        const stages = new Map<string, { header: GroupRow; order: number; members: Node[]; matches: Node[] }>()
        for (const task of members) {
            const assigned = task.pipelineStages ?? []
            const stage = assigned.length === 1 ? assigned[0] : undefined
            const section = stage ? 'stage' : assigned.length ? 'sharedStages' : 'noStage'
            const key = JSON.stringify(['pipeline', id, section, stage?.key])
            let bucket = stages.get(key)
            if (!bucket) {
                bucket = {
                    header: {
                        type: 'group',
                        id: key,
                        section,
                        value: resolveI18nText(stage?.label, locale) ?? stage?.key ?? '',
                        depth: 1,
                        count: 0
                    },
                    order: stage?.order ?? Infinity,
                    members: [],
                    matches: []
                }
                stages.set(key, bucket)
            }
            bucket.members.push(task)
            if (matched.has(task.id)) bucket.matches.push(task)
        }
        for (const bucket of [...stages.values()].sort(
            (a, b) => a.order - b.order || a.header.id.localeCompare(b.header.id)
        )) {
            if (!bucket.matches.length) continue
            result.push({ ...bucket.header, count: bucket.matches.length })
            if (!collapsed.has(bucket.header.id))
                result.push(
                    ...hierarchyRows(
                        bucket.members,
                        bucket.matches,
                        filters,
                        collapsed,
                        sort,
                        2,
                        (task) => task.pipelineApprovalTaskId ?? task.parentTaskId
                    )
                )
        }
    }
    return result
}

export function plannedEnd(task: Node) {
    return (
        task.plannedEndAt ??
        (task.plannedStartAt && task.estimatedDurationMs != null
            ? new Date(Date.parse(task.plannedStartAt) + task.estimatedDurationMs).toISOString()
            : null)
    )
}
export function attemptTimes(attempt: Attempt) {
    const observed = !!(attempt.invocationId || attempt.agentExecutionId || attempt.runtimeStatus)
    return {
        start: observed ? attempt.runtimeStartedAt : attempt.startedAt,
        end: observed ? attempt.runtimeCompletedAt : attempt.completedAt
    }
}
export function isRunning(attempt: Attempt) {
    if (attempt.invocationId) return attempt.invocationStatus === 'running'
    return attempt.agentExecutionId || attempt.runtimeStatus
        ? attempt.runtimeStatus === 'running'
        : attempt.status === 'running'
}
export function timelineDomain(dates: Array<string | null | undefined>, scale: Scale, now: number) {
    const valid = dates.flatMap((date) => (date && Number.isFinite(Date.parse(date)) ? [Date.parse(date)] : []))
    const base = { hour: 3600000, day: 86400000, week: 604800000 }[scale]
    const minimum = valid.length ? Math.min(...valid) : now
    const maximum = valid.length ? Math.max(...valid) : now + base * 6
    // Coarsen very long projects rather than allocating an unbounded canvas.
    const step = base * Math.max(1, Math.ceil((maximum - minimum) / base / 120))
    const start = Math.floor(minimum / step) * step
    const end = Math.max(start + step * 6, Math.ceil(maximum / step) * step + step)
    return { start, end, step, ticks: Math.ceil((end - start) / step) }
}
export function owner(task: Node, unassigned: string, assistant: string) {
    return (
        task.assigneeName || (task.assigneeXpertId ? `${assistant} · ${task.assigneeXpertId.slice(0, 8)}` : unassigned)
    )
}
