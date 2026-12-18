import { activityStatus } from './activity.observation'
import type { ActivityQuery } from './activity.schema'
import type { ActivityRow, Step } from './activity.sources'

export type AssistantLabel = { id: string; slug: string; name: string }
export type ActivityAccess = {
    assistants: Map<string, AssistantLabel>
    projects: Map<string, string>
    family: Set<string>
}
const waiting = new Set(['awaiting_new_subject', 'waiting', 'paused', 'pausing', 'interrupted', 'pending', 'queued'])
const uncertain = new Set(['unknown', 'lost', 'cancelling', 'unverified', 'suspected_stale'])
const problem = new Set([
    'failed',
    'error',
    'timeout',
    'unverified',
    'suspected_stale',
    'blocked',
    'interrupted',
    'awaiting_new_subject',
    'lost',
    'unknown'
])
export const pageSize = 30

// Remove unavailable branches before linking. Hidden parents must not change public counts or navigation.
export function selectActivity(rows: ActivityRow[], query: ActivityQuery, access: ActivityAccess) {
    const { assistants, projects, family } = access
    // The Assistant catalog in an embedded session contains only the current host. An owned,
    // readable project task can still identify its exact provider call. Never use this relation
    // to reveal other Assistants, unrelated calls, or private conversation links.
    const ownedCalls = new Map<string, string>()
    if (query.scope === 'mine')
        for (const row of rows)
            if (
                row.kind === 'task' &&
                row.own &&
                row.project &&
                projects.has(row.project) &&
                row.linkedInvocation &&
                row.linkedInvocation === row.invocation
            )
                ownedCalls.set(row.linkedInvocation, row.project)
    const visible = rows.filter((row) => {
        if (row.project && !projects.has(row.project)) return false
        if (query.scope !== 'mine' && (!row.project || !['pipeline', 'task'].includes(row.kind))) return false
        if (row.kind === 'pipeline' || row.kind === 'task') return !!row.project
        if (row.assistant && !assistants.has(row.assistant))
            return row.kind === 'invocation' && !!row.project && ownedCalls.get(row.id) === row.project
        return !!row.assistant || row.kind !== 'thread'
    })
    // A project and a conversation can have many independent jobs. Use a unique persisted
    // execution or invocation link. Never infer ownership from proximity or a shared title.
    function uniqueIndex(kind: ActivityRow['kind'], key: (r: ActivityRow) => string | null | undefined) {
        const index = new Map<string, ActivityRow | null>()
        for (const row of visible) {
            if (row.kind !== kind) continue
            const id = key(row)
            if (id) index.set(id, index.has(id) ? null : row)
        }
        return index
    }
    const roundKey = (r: ActivityRow) => (r.instance && r.round ? r.instance + '/' + r.round : null)
    const pipelines = uniqueIndex('pipeline', roundKey)
    const tasks = uniqueIndex('task', (r) => r.invocation)
    const invocations = uniqueIndex('invocation', (r) => r.id)
    const attempts = uniqueIndex('task', (r) => r.execution)
    const chats = uniqueIndex('thread', (r) => r.thread)
    const jobs = uniqueIndex('thread', (r) => r.execution)
    const launches = uniqueIndex('pipeline', (r) => r.execution)
    const group = new Map<ActivityRow, ActivityRow[]>()
    const links = new Map<ActivityRow, ActivityRow>()
    function parentOf(row: ActivityRow) {
        let parent: ActivityRow | null | undefined
        // A delegated task can have its own attempt AND an invocation launched by a native SOP step.
        // Keep both edges. Only a unique, non-dispatching parent can own this attempt.
        if (row.kind === 'task' && row.invocation && !row.instance && tasks.get(row.invocation) === row) {
            const call = invocations.get(row.invocation)
            const source = call?.execution ? attempts.get(call.execution) : null
            if (
                call &&
                source &&
                source !== row &&
                !source.invocation &&
                call.project === row.project &&
                (!call.round || (call.round === source.round && call.instance === source.instance))
            )
                parent = source
        }
        if (row.kind === 'thread' && row.execution) {
            const attempt = attempts.get(row.execution)
            if (attempt?.thread === row.thread && attempt?.conversation === row.conversation) parent = attempt
            const launch = launches.get(row.execution)
            if (!parent && launch?.own && launch.thread === row.thread && launch.conversation === row.conversation)
                parent = launch
        }
        if (row.kind === 'invocation' || row.kind === 'service') {
            const exact = row.kind === 'invocation' ? tasks.get(row.id) : null
            parent = exact || (row.execution && attempts.get(row.execution)) || null
            if (!parent && row.execution && !row.instance) parent = jobs.get(row.execution)
        }
        if (parent && parent.project === row.project && (!row.round || row.round === parent.round)) return parent
        const key = roundKey(row)
        const pipeline = key ? pipelines.get(key) : undefined
        return pipeline && pipeline.project === row.project && row !== pipeline ? pipeline : undefined
    }
    for (const row of visible) {
        const parent = parentOf(row)
        if (parent) links.set(row, parent)
    }
    for (const row of visible) {
        let root = row
        while (links.has(root)) root = links.get(root)!
        const branch = group.get(root) ?? []
        branch.push(row)
        group.set(root, branch)
    }
    const matches = (id?: string | null) => !!id && family.has(id)
    // The invocation's caller initiated the dispatch. The matching task attempt
    // records who executed it. An unverified or ambiguous link cannot transfer either role.
    const dispatchOf = (row: ActivityRow) => {
        const task = row.kind === 'invocation' ? links.get(row) : undefined
        return task?.kind === 'task' && task.own && task.linkedInvocation === row.id ? task : undefined
    }
    const branches = Array.from(group, ([root, all]) => {
        const ownsRoot = matches(root.assistant)
        const initiated = new Set<ActivityRow>()
        if (query.assistant) {
            for (const row of all) {
                const task = dispatchOf(row)
                if (task && matches(row.assistant)) {
                    initiated.add(task)
                    initiated.add(row)
                }
            }
        }
        const owner = ownsRoot || initiated.size > 0
        const isExecutor = (r: ActivityRow) => {
            const executor = r.executor ?? dispatchOf(r)?.executor
            return executor ? matches(executor) : r.kind !== 'pipeline' && matches(r.assistant)
        }
        const executing = all.some(isExecutor)
        if (
            query.assistant &&
            (query.role === 'owner' ? !owner : query.role === 'executor' ? !executing : !owner && !executing)
        )
            return null
        const scoped = !!query.assistant && (!ownsRoot || query.role === 'executor')
        const related = scoped
            ? all.filter(
                  (r) =>
                      (query.role !== 'executor' && initiated.has(r)) ||
                      (query.role !== 'owner' &&
                          (isExecutor(r) || (r.kind === 'invocation' && isExecutor(links.get(r) ?? r))))
              )
            : all
        return { root, all, related, scoped }
    }).filter((branch) => branch !== null)
    return { branches, chats, links }
}

// Resolve ownership before fetching evidence. Keep the full graph for links to a
// visible parent, even when an executor can only see one branch of that graph.
export function projectActivity(
    { branches, chats, links }: ReturnType<typeof selectActivity>,
    query: ActivityQuery,
    { assistants, projects }: ActivityAccess,
    now: number
) {
    const label = (id?: string | null) => (id ? assistants.get(id) : undefined)
    const asItem = (row: ActivityRow) => {
        const chat = row.thread ? chats.get(row.thread) : undefined
        const ownLink = query.scope === 'mine' && row.own !== false
        const origin = ownLink && label(row.assistant)
        const chatLink =
            chat && chat.conversation === row.conversation && chat.project === row.project && row.thread === chat.thread
                ? label(chat.assistant)
                : undefined
        return {
            key: row.kind + '/' + row.id,
            kind: row.kind,
            title: row.title,
            provider: row.provider,
            status: activityStatus(row),
            observation: ownLink ? row.observation : undefined,
            attention: row.attention,
            started: row.started,
            updated: row.updated,
            finished: row.finished,
            progress: row.progress,
            attempt: row.attempt,
            assistant: label(row.assistant),
            executor: label(row.executor),
            thread:
                ownLink && row.thread && (chatLink || (origin && ['pipeline', 'thread', 'service'].includes(row.kind)))
                    ? { id: row.thread, conversation: row.conversation, assistant: chatLink || origin }
                    : undefined,
            run: ownLink && row.kind === 'thread' && query.mode === 'current' ? row.execution : undefined,
            invocation: row.kind === 'invocation' && row.coding ? row.id : undefined,
            slow:
                row.kind === 'invocation' &&
                query.mode !== 'history' &&
                row.status === 'running' &&
                !!row.progress &&
                now - row.progress.getTime() > 300000,
            diagnostics: !!row.diagnostics,
            instance: row.kind === 'pipeline' ? row.instance : undefined
        }
    }
    const items = branches.map(({ root, all, related, scoped }) => {
        const selected =
            related.find((r) => r.kind === 'invocation' && r.coding) ??
            related.find((r) => r.kind === 'task') ??
            (scoped ? related[0] : root) ??
            root
        const nodes = related.filter((r) => r !== root).sort((a, b) => a.updated.getTime() - b.updated.getTime())
        const latest = Math.max(0, ...related.map((r) => r.progress?.getTime() ?? r.finished?.getTime() ?? 0))
        const attention =
            (!scoped && !!root.attention) ||
            related.some((r) => problem.has(activityStatus(r)) || r.diagnostics || asItem(r).slow)
        const parentKeys = nodes.map((r) => {
            const parent = links.get(r)
            if (parent && parent.kind !== 'pipeline' && related.includes(parent)) return asItem(parent).key
            return undefined
        })
        const status = activityStatus(scoped ? selected : root)
        const category =
            query.mode === 'history' || ['success', 'error', 'timeout'].includes(status)
                ? 'finished'
                : uncertain.has(status)
                  ? 'unknown'
                  : waiting.has(status) || (!scoped && root.attention)
                    ? 'waiting'
                    : 'running'
        return {
            ...asItem(root),
            ...(scoped ? { observation: undefined } : {}),
            attention: scoped ? undefined : root.attention,
            scoped,
            parentKeys,
            status,
            category,
            needsAttention: attention,
            project: root.project ? { id: root.project, name: projects.get(root.project) } : undefined,
            children: nodes.map(asItem),
            latest: latest ? new Date(latest) : null,
            primary: asItem(selected),
            participants: [
                ...new Set(
                    all
                        .flatMap((r) => [label(r.assistant)?.id, label(r.executor)?.id])
                        .filter((id): id is string => !!id)
                )
            ],
            // Snapshot-local links for loading only authorized details.
            raw: root,
            nodes
        }
    })
    const counts: Record<string, number> = {}
    for (const item of items)
        if (item.category !== 'unknown' && item.category !== 'finished')
            for (const id of item.participants) counts[id] = (counts[id] ?? 0) + 1
    const search = query.search.toLocaleLowerCase()
    const results = items.filter((r) => {
        if (query.filter === 'attention' && !r.needsAttention) return false
        if (
            !['all', 'attention'].includes(query.filter) &&
            query.filter !== r.category &&
            query.filter !== r.kind &&
            !r.children.some((c) => c.kind === query.filter)
        )
            return false
        if (!search) return true
        return [
            r.project?.name,
            ...[r, ...r.children].flatMap((x) => [x.title, x.provider, x.assistant?.name, x.executor?.name])
        ].some((s) => s?.toLocaleLowerCase().includes(search))
    })
    if (query.mode !== 'badges')
        results.sort(
            (a, b) =>
                (query.mode === 'history' ? 0 : Number(b.needsAttention) - Number(a.needsAttention)) ||
                (b.latest ?? b.updated).getTime() - (a.latest ?? a.updated).getTime() ||
                a.key.localeCompare(b.key)
        )
    const offset = (query.page - 1) * pageSize
    const records = query.mode === 'badges' ? [] : results.slice(offset, offset + pageSize)
    const focus = query.selected
        ? results.find((r) =>
              [r, ...r.children].some(
                  (n) =>
                      n.key === query.selected || (n.observation && 'execution/' + n.observation.id === query.selected)
              )
          )
        : undefined
    if (focus && !records.includes(focus) && query.mode !== 'badges') records.unshift(focus)
    return {
        counts,
        total: results.length,
        active: items.filter((r) => r.category !== 'unknown' && r.category !== 'finished').length,
        unknown: items.filter((r) => r.category === 'unknown').length,
        attention: items.filter((r) => r.needsAttention).length,
        pageSize,
        records
    }
}

type Work = ReturnType<typeof projectActivity>['records'][number]
export function publicWork(work: Work, steps: Step[]) {
    const { raw, nodes, participants, scoped, parentKeys, ...summary } = work
    const seen = new Set<string>()
    const tree = steps.filter(
        (step) =>
            raw.kind === 'pipeline' &&
            step.round === raw.round &&
            (!scoped || nodes.some((r) => r.node === step.id || (r.operation && r.operation === step.operation)))
    )
    const link = (row: ActivityRow) =>
        tree.find((s) => s.id === row.node || (s.operation && s.operation === row.operation))?.id
    return {
        ...summary,
        children: summary.children.map((child, i) => ({
            ...child,
            parent: parentKeys[i] ?? link(nodes[i])
        })),
        steps: tree
            .filter((s) => !seen.has(s.id) && seen.add(s.id))
            .map(({ id, title, status, updated }) => ({ key: id, title, status, updated, kind: 'node' }))
    }
}
