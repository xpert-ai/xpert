import type { Node } from './bridge'
import { attemptTimes, buildRows, filteredTasks, initialFilters, isRunning, timelineDomain } from './model'

const task = (id: string, patch: Partial<Node> = {}): Node => ({
    id,
    title: id,
    status: 'todo',
    kind: 'task',
    parentTaskId: null,
    predecessorIds: [],
    providerKey: null,
    sourceKey: null,
    revision: 1,
    plannedStartAt: null,
    plannedEndAt: null,
    estimatedDurationMs: null,
    actualStartAt: null,
    actualEndAt: null,
    diagnostic: null,
    assigneeXpertId: null,
    ...patch
})
describe('generic project task views', () => {
    const tasks = [
        task('parent', { kind: 'summary', status: 'done' }),
        task('child', { title: 'FAQ', parentTaskId: 'parent', status: 'in_progress', assigneeXpertId: 'writer' }),
        task('other', { status: 'blocked' })
    ]
    it('retains ancestors of search matches and reveals children under collapsed parents', () => {
        const rows = buildRows(tasks, { ...initialFilters, search: 'faq' }, 'hierarchy', new Set(['parent']), 'source')
        expect(rows).toEqual([
            expect.objectContaining({ task: tasks[0], contextOnly: true }),
            expect.objectContaining({ task: tasks[1], depth: 1, contextOnly: false })
        ])
        expect(buildRows(tasks, initialFilters, 'hierarchy', new Set(['parent']), 'source')).toHaveLength(2)
    })
    it('combines status, owner, type and search filters without inferring business categories', () => {
        expect(
            filteredTasks(
                tasks,
                { search: 'FAQ', statuses: ['in_progress'], assignee: 'writer', kind: 'task' },
                'source'
            )
        ).toEqual([tasks[1]])
        expect(
            buildRows(
                [task('bid-outline-task', { title: '工程目录', kind: 'milestone' })],
                initialFilters,
                'kind',
                new Set(),
                'source'
            )[0]
        ).toMatchObject({ type: 'group', value: 'milestone' })
    })
    it('keeps unassigned tasks and groups only by explicit assistant identity', () => {
        const rows = buildRows(tasks, initialFilters, 'assignee', new Set(), 'source')
        expect(rows.filter((row) => row.type === 'group')).toEqual([
            expect.objectContaining({ value: 'unassigned', count: 2 }),
            expect.objectContaining({ value: 'writer', count: 1 })
        ])
    })
    it('keeps orphan tasks visible during partial provider refresh', () => {
        expect(
            buildRows([task('orphan', { parentTaskId: 'missing' })], initialFilters, 'hierarchy', new Set(), 'source')
        ).toHaveLength(1)
    })
    it('hides explicitly retired pipeline tasks by default and retains their history on request', () => {
        const entries = [
            task('plain'),
            task('current', { pipelineDisposition: 'active' }),
            task('old-placeholder', { pipelineDisposition: 'removed' }),
            task('old-round', { pipelineDisposition: 'superseded', status: 'done' }),
            task('unselected', { pipelineDisposition: 'excluded' })
        ]
        expect(filteredTasks(entries, initialFilters, 'source').map((item) => item.id)).toEqual(['plain', 'current'])
        expect(
            buildRows(entries, { ...initialFilters, includeInactive: true }, 'hierarchy', new Set(), 'source')
        ).toHaveLength(5)
        expect(entries[2].status).toBe('todo')
    })
    it('retains retired ancestors only as context for matching current children', () => {
        const entries = [
            task('old-parent', { pipelineDisposition: 'superseded' }),
            task('new-child', { parentTaskId: 'old-parent' })
        ]
        expect(buildRows(entries, initialFilters, 'hierarchy', new Set(), 'source')).toEqual([
            expect.objectContaining({ task: entries[0], contextOnly: true }),
            expect.objectContaining({ task: entries[1], contextOnly: false })
        ])
    })
    it('localizes stage group headings without changing group identity', () => {
        const entry = task('review', {
            pipelineInstanceId: 'order-a',
            pipelineInstanceTitle: 'Order',
            pipelineStages: [{ key: 'review', label: { en_US: 'Review', zh_Hans: '审查', zh_Hant: '審查' }, order: 0 }]
        })
        const group = (locale: string) =>
            buildRows([entry], initialFilters, 'pipelineStage', new Set(), 'source', locale).find(
                (row) => row.type === 'group' && row.section === 'stage'
            )
        const english = group('en-US')
        expect(english).toMatchObject({ value: 'Review' })
        expect(group('zh-Hant')).toEqual({ ...english, value: '審查' })
        expect(group('zh-Hans')).toEqual({ ...english, value: '审查' })
    })
    it('orders stages inside each instance and folds only that approval’s receipts', () => {
        const intake = { key: 'intake', label: 'Intake', order: 0 }
        const supply = { key: 'supply', label: 'Supply', order: 2 }
        const order = { pipelineInstanceId: 'order-a', pipelineInstanceTitle: 'Order', pipelineStages: [supply] }
        const entries = [
            task('receipt', { ...order, pipelineApprovalTaskId: 'approve' }),
            task('approve', order),
            task('work', { ...order, pipelineStages: [intake] }),
            task('other-order', { ...order, pipelineInstanceId: 'order-b' }),
            task('shared', { ...order, pipelineStages: [supply, intake] }),
            task('unplaced', { ...order, pipelineStages: undefined }),
            task('ordinary'),
            task('child', { parentTaskId: 'ordinary' }),
            task('old', { ...order, pipelineDisposition: 'superseded' })
        ]
        const rows = (collapsed = new Set<string>(), filters = initialFilters) =>
            buildRows(entries, filters, 'pipelineStage', collapsed, 'source')
        const grouped = rows()
        expect(grouped.filter((r) => r.type === 'group').map((r) => [r.section, r.value, r.count])).toEqual([
            ['instance', 'Order', 5],
            ['stage', 'Intake', 1],
            ['stage', 'Supply', 2],
            ['noStage', '', 1],
            ['sharedStages', '', 1],
            ['instance', 'Order', 1],
            ['stage', 'Supply', 1],
            ['noPipeline', '', 2]
        ])
        expect(grouped.filter((r) => r.type === 'task').map((r) => [r.task.id, r.depth])).toEqual([
            ['work', 2],
            ['approve', 2],
            ['receipt', 3],
            ['unplaced', 2],
            ['shared', 2],
            ['other-order', 2],
            ['ordinary', 1],
            ['child', 2]
        ])
        const firstSupply = grouped.find((r) => r.type === 'group' && r.value === 'Supply')
        if (firstSupply?.type !== 'group') throw Error('missing stage')
        expect(
            rows(new Set([firstSupply.id]))
                .filter((r) => r.type === 'task')
                .map((r) => r.task.id)
        ).toContain('other-order')
        expect(
            rows(new Set(['approve']))
                .filter((r) => r.type === 'task')
                .map((r) => r.task.id)
        ).not.toContain('receipt')
        expect(
            rows(new Set(['approve']), { ...initialFilters, search: 'receipt' }).filter((r) => r.type === 'task')
        ).toMatchObject([
            { task: { id: 'approve' }, contextOnly: true },
            { task: { id: 'receipt' }, depth: 3 }
        ])
        expect(
            rows(new Set(), { ...initialFilters, includeInactive: true }).filter((r) => r.type === 'task')
        ).toHaveLength(entries.length)
    })
    it('uses actual runtime timestamps, never lease timestamps, for linked attempts', () => {
        const attempt = {
            id: 'attempt',
            taskId: 'child',
            attempt: 1,
            status: 'running',
            agentExecutionId: 'run',
            startedAt: '2026-09-29T00:00:00Z',
            runtimeStatus: 'success',
            runtimeStartedAt: '2026-09-29T01:00:00Z',
            runtimeCompletedAt: '2026-09-29T01:10:00Z'
        }
        expect(attemptTimes(attempt)).toEqual({ start: attempt.runtimeStartedAt, end: attempt.runtimeCompletedAt })
        expect(isRunning(attempt)).toBe(false)
        expect(attemptTimes({ ...attempt, runtimeStartedAt: null }).start).toBeNull()
    })
    it('bounds long timelines and ignores invalid dates without inventing task dates', () => {
        const domain = timelineDomain(['2020-01-01T00:00:00Z', '2030-01-01T00:00:00Z', 'invalid'], 'hour', Date.now())
        expect(domain.ticks).toBeLessThanOrEqual(122)
        expect(domain.start).toBeLessThanOrEqual(Date.parse('2020-01-01T00:00:00Z'))
        expect(domain.end).toBeGreaterThan(Date.parse('2030-01-01T00:00:00Z'))
        expect(timelineDomain([], 'hour', 0).ticks).toBeGreaterThanOrEqual(6)
    })
    it('uses service observations and preserves explicit unknown historical runtime facts', () => {
        const attempt = {
            id: 'service-attempt',
            taskId: 'work',
            attempt: 1,
            status: 'running',
            runtimeStatus: 'succeeded',
            startedAt: '2026-10-19T00:00:00Z',
            completedAt: '2026-10-19T00:10:00Z',
            runtimeStartedAt: '2026-10-19T00:01:00Z',
            runtimeCompletedAt: '2026-10-19T00:02:00Z'
        }
        expect(attemptTimes(attempt)).toEqual({ start: attempt.runtimeStartedAt, end: attempt.runtimeCompletedAt })
        expect(isRunning(attempt)).toBe(false)
        const historical = { ...attempt, runtimeStatus: 'unknown', runtimeStartedAt: null, runtimeCompletedAt: null }
        expect(attemptTimes(historical)).toEqual({ start: null, end: null })
        expect(isRunning(historical)).toBe(false)
    })
    it('uses Invocation status and actual timestamps for delegated attempts', () => {
        const attempt = {
            id: 'attempt',
            taskId: 'child',
            attempt: 1,
            invocationId: 'invocation',
            invocationStatus: 'succeeded' as const,
            status: 'running',
            startedAt: '2026-10-06T01:00:00Z',
            runtimeStartedAt: null,
            runtimeCompletedAt: '2026-10-06T01:10:00Z'
        }
        expect(attemptTimes(attempt)).toEqual({ start: null, end: attempt.runtimeCompletedAt })
        expect(isRunning(attempt)).toBe(false)
        expect(isRunning({ ...attempt, invocationStatus: 'running' })).toBe(true)
        expect(isRunning({ ...attempt, invocationStatus: 'waiting' })).toBe(false)
    })
    it('matches instance names and filters instances with identical names by identity', () => {
        const instance = { id: 'first', title: 'Inspection 104' }
        const entries = [
            task('a', { title: 'Prepare', pipelineInstanceId: instance.id, pipelineInstanceTitle: instance.title }),
            task('b', { title: 'Prepare', pipelineInstanceId: 'second', pipelineInstanceTitle: instance.title }),
            task('c', { title: 'Prepare' })
        ]
        expect(filteredTasks(entries, { ...initialFilters, search: 'INSPECTION 10' }, 'source')).toEqual(
            entries.slice(0, 2)
        )
        const filters = { ...initialFilters, search: 'prepare', pipelineInstance: instance }
        expect(filteredTasks(entries, filters, 'source')).toEqual([entries[0]])
        expect(filteredTasks(entries, { ...filters, statuses: ['done'] }, 'source')).toEqual([])
        expect(buildRows(entries, filters, 'hierarchy', new Set(), 'source')).toHaveLength(1)
    })
})
