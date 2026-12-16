import { activityQuery } from './activity.schema'
import { projectActivity, publicWork, selectActivity } from './activity.projection'
import type { ActivityRow } from './activity.sources'

const now = Date.parse('2026-01-01T01:00:00Z')
const date = new Date(now - 360000)
const owner = '10000000-0000-4000-8000-000000000001'
const worker = '10000000-0000-4000-8000-000000000002'
const reviewers = [owner, worker, 'sibling']
const access = {
    assistants: new Map(reviewers.map((id) => [id, { id, slug: id, name: 'same title' }])),
    projects: new Map([['p', 'project']]),
    family: new Set([worker])
}
function row(kind: ActivityRow['kind'], id: string, values: Partial<ActivityRow> = {}): ActivityRow {
    return {
        kind,
        id,
        status: 'running',
        title: 'job',
        assistant: owner,
        project: 'p',
        started: date,
        updated: date,
        ...values
    }
}
const pipeline = row('pipeline', 'run', {
    status: 'active',
    instance: 'delivery',
    round: 'v1',
    thread: 'origin',
    own: true
})
const attempt = row('task', 'attempt', {
    instance: 'delivery',
    round: 'v1',
    node: 'implement',
    executor: worker,
    assistant: null,
    execution: 'exec',
    thread: 'child',
    conversation: 'work'
})
const coding = row('invocation', 'cli', {
    execution: 'exec',
    provider: 'codex',
    assistant: worker,
    coding: true,
    progress: date
})
const chat = row('thread', 'child', { execution: 'exec', thread: 'child', conversation: 'work', assistant: worker })
const service = row('service', 'preview', { execution: 'exec', assistant: worker })
function read(rows: ActivityRow[], query: Record<string, unknown> = {}) {
    const parsed = activityQuery.parse(query)
    return projectActivity(selectActivity(rows, parsed, access), parsed, access, now)
}
describe('activity discovery', () => {
    it('merges an explicitly owned attempt, thread, CLI and preview once, regardless of row order', () => {
        const result = read([coding, service, chat, pipeline, attempt])
        expect(result).toMatchObject({ total: 1, active: 1, attention: 1, counts: { [worker]: 1, [owner]: 1 } })
        const work = publicWork(result.records[0], [
            { id: 'implement', title: 'implementation', status: 'active', updated: date, round: 'v1' }
        ])
        expect(work.primary).toMatchObject({ key: 'invocation/cli', slow: true })
        expect(work.children.find((x) => x.key === 'invocation/cli')?.parent).toEqual('task/attempt')
        expect(work.children.find((x) => x.key === 'task/attempt')?.parent).toEqual('implement')
        expect(work).not.toHaveProperty('raw')
        expect(work).not.toHaveProperty('participants')
    })
    it('retains the SOP parent when the same provider call also has its own dispatched attempt', () => {
        const dispatch = row('task', 'dispatch', { invocation: 'cli', executor: worker, assistant: null })
        const result = read([dispatch, coding, attempt, pipeline])
        expect(result.total).toBe(1)
        const item = publicWork(result.records[0], [])
        expect(item.children.find((c) => c.key === 'task/dispatch')?.parent).toBe('task/attempt')
        expect(item.children.find((c) => c.key === 'invocation/cli')?.parent).toBe('task/dispatch')
        expect(read([pipeline, attempt, dispatch, { ...coding, execution: 'unknown' }]).total).toBe(2)
        expect(read([pipeline, attempt, dispatch, { ...coding, round: 'old' }]).total).toBe(3)
    })
    it('shows an authorized task call without exposing the caller outside the host catalog', () => {
        const dispatch = row('task', 'dispatch', {
            invocation: 'cli',
            linkedInvocation: 'cli',
            own: true,
            executor: worker,
            assistant: null
        })
        const outside = { ...coding, assistant: 'unlisted' }
        const result = read([dispatch, outside, { ...chat, assistant: 'unlisted' }, { ...outside, id: 'other' }])
        expect(result.total).toBe(1)
        const item = publicWork(result.records[0], [])
        expect(item.primary.invocation).toBe('cli')
        expect(item.children).toHaveLength(1)
        expect(JSON.stringify(item)).not.toContain('unlisted')
        expect(read([{ ...dispatch, linkedInvocation: null }, outside]).records[0].children).toEqual([])
        expect(read([{ ...dispatch, own: false }, outside]).records[0].children).toEqual([])
        expect(read([dispatch, outside], { scope: 'projects' }).records[0].children).toEqual([])
    })
    it('never uses matching names, same project, old attempt or shared conversation to infer ancestry', () => {
        expect(
            read([
                pipeline,
                { ...attempt, round: 'v0' },
                coding,
                { ...chat, execution: 'other' },
                row('pipeline', 'other', { instance: 'other', round: 'v2' })
            ]).total
        ).toBe(4)
        expect(read([pipeline, attempt, { ...coding, round: 'v0', instance: 'delivery' }]).total).toBe(2)
    })
    it('distinguishes the CLI caller from the assigned executor on an exact dispatch', () => {
        const dispatch = row('task', 'dispatch', {
            assistant: null,
            executor: owner,
            own: true,
            invocation: 'cli',
            linkedInvocation: 'cli'
        })
        const caller = read([dispatch, coding], { assistant: worker, role: 'owner' })
        expect(caller.total).toBe(1)
        expect(caller.records[0].primary.invocation).toBe('cli')
        expect(read([dispatch, coding], { assistant: worker, role: 'executor' }).total).toBe(0)
        const recipient = { ...dispatch, executor: worker }
        const foreignCall = { ...coding, assistant: owner }
        expect(read([recipient, foreignCall], { assistant: worker, role: 'owner' }).total).toBe(0)
        const executed = read([recipient, foreignCall], { assistant: worker, role: 'executor' })
        expect(executed.records[0].primary.invocation).toBe('cli')
        expect(
            read([{ ...dispatch, linkedInvocation: null }, coding], { assistant: worker, role: 'owner' }).total
        ).toBe(0)
        expect(read([{ ...dispatch, own: false }, coding], { assistant: worker, role: 'owner' }).total).toBe(0)
    })
    it('keeps unrelated steps private when only a nested dispatch was initiated by the host', () => {
        const dispatch = { ...attempt, invocation: 'cli', linkedInvocation: 'cli', executor: owner, own: true }
        const peer = { ...attempt, id: 'peer', execution: 'peer', executor: 'sibling', title: 'hidden peer' }
        const result = read([pipeline, dispatch, peer, coding], { assistant: worker, role: 'owner' })
        expect(result.records[0].children.map((n) => n.key)).toEqual(['task/attempt', 'invocation/cli'])
        expect(JSON.stringify(publicWork(result.records[0], []))).not.toContain('hidden peer')
    })
    it('limits the executor view to its own branch and its matching steps', () => {
        const other = {
            ...attempt,
            id: 'peer',
            node: 'review',
            executor: 'sibling',
            execution: 'parallel',
            title: 'hidden peer'
        }
        const joined = [pipeline, attempt, coding, other]
        const result = read(joined, { assistant: worker, role: 'executor', search: 'codex' })
        expect(result.total).toBe(1)
        expect(read(joined, { assistant: worker, role: 'owner' }).total).toBe(0)
        const work = publicWork(result.records[0], [
            { id: 'review', round: 'v1', title: 'hidden peer', status: 'pending', updated: date }
        ])
        expect(JSON.stringify(work)).not.toContain('hidden peer')
        expect(read(joined, { assistant: worker, search: 'hidden peer' }).total).toBe(0)
    })
    it('hides private thread navigation, calls and inaccessible project content in shared results', () => {
        const rows = [
            { ...pipeline, own: false },
            attempt,
            chat,
            coding,
            row('task', 'secret', { project: 'restricted', title: 'secret' })
        ]
        const visible = read(rows, { scope: 'projects' })
        expect(visible.total).toBe(1)
        const serialized = JSON.stringify(publicWork(visible.records[0], []))
        for (const text of ['secret', 'origin', 'cli', '"child"', 'exec"']) expect(serialized).not.toContain(text)
        expect(read(rows, { scope: 'projects', search: 'secret' }).total).toBe(0)
    })
    it('keeps unknown and finished jobs out of activity badges, and never invents a progress timestamp', () => {
        const unknown = row('service', 'lost', { status: 'lost', project: null, assistant: null })
        const live = read([unknown, { ...coding, status: 'waiting', progress: null }])
        expect(live).toMatchObject({ active: 1, unknown: 1, attention: 1 })
        expect(live.records[1].latest).toBeNull()
        expect(read([unknown], { mode: 'badges' })).toMatchObject({ active: 0, records: [], counts: {} })
        expect(read([{ ...coding, status: 'failed' }], { mode: 'history' })).toMatchObject({ active: 0, counts: {} })
    })
    it('keeps the native assessment separate from thread activity, CLI progress and controls', () => {
        const observation = {
            id: 'exec',
            status: 'running' as const,
            activity: {
                lastEventAt: null,
                lastToolStartedAt: null,
                lastToolCompletedAt: null,
                lastActivityAt: date.toISOString(),
                coverage: 'partial' as const,
                waitState: null
            },
            assessment: { state: 'suspected_stale' as const, endAt: date.toISOString() }
        }
        const busy = { ...chat, nativeId: 'exec', status: 'busy', updated: new Date(now), observation, progress: date }
        const stale = read([busy], { selected: 'execution/exec' })
        expect(stale).toMatchObject({ active: 0, unknown: 1, attention: 1, counts: {} })
        expect(publicWork(stale.records[0], [])).toMatchObject({ status: 'suspected_stale', slow: false, observation })
        expect(read([{ ...busy, observation: undefined }]).records[0].status).toBe('unverified')
        expect(read([{ ...busy, status: 'paused' }]).records[0].status).toBe('paused')
        expect(
            read([
                {
                    ...busy,
                    observation: { ...observation, assessment: { state: 'running', endAt: date.toISOString() } }
                }
            ])
        ).toMatchObject({ active: 1, attention: 0 })
        const shared = read([{ ...attempt, own: true, nativeId: 'exec', observation }], { scope: 'projects' })
        expect(publicWork(shared.records[0], []).observation).toBeUndefined()
        expect(read([{ ...busy, status: 'succeeded' }], { mode: 'history' }).records[0].run).toBeUndefined()
    })
    it('orders consistently, supports off-page selection and returns no rows for badges', () => {
        const many = Array.from({ length: 65 }, (_, i) => row('task', 'work-' + String(i).padStart(2, '0')))
        expect(read(many, { page: 2 }).records).toHaveLength(30)
        expect(read(many, { selected: 'task/work-64' }).records[0].key).toBe('task/work-64')
        expect(read(many, { mode: 'badges' })).toMatchObject({ active: 65, records: [] })
    })
    it('forbids mixing assistant and global scopes and rejects arbitrary parameters', () => {
        for (const query of [
            { scope: 'organization', assistant: worker },
            { assistant: 'Bosi' },
            { page: -1 },
            { userId: 'bypass' },
            { search: 'a'.repeat(161) }
        ])
            expect(activityQuery.safeParse(query).success).toBe(false)
    })
})
