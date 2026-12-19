import { approvalGraphFixture } from './__fixtures__/approval-graph'
import {
    cycleMetrics,
    stageData,
    directTime,
    taskSpan,
    elapsed,
    interval,
    totalTime,
    type Cycle
} from './cycle-metrics'
import { pipelineTexts } from './i18n'
const at = (ms: number) => new Date(ms).toISOString()
const copy = { locale: 'zh-Hans', t: pipelineTexts('zh-Hans') }
describe('pipeline timing', () => {
    it('shows live elapsed time but never extends finished intervals or invents missing timing', () => {
        const clock = { startedAt: at(1500), endedAt: null }
        expect(totalTime(clock, 5000)?.ms).toBe(3500)
        expect(totalTime({ ...clock, endedAt: at(3000) }, 5000)?.ms).toBe(1500)
        expect(interval(at(1), at(0))).toBeNull()
        expect(interval('invalid', at(10))).toBeNull()
        expect(totalTime(null, 999)).toBeNull()
        expect(elapsed(59996, copy)).toBe('1分0秒')
        expect(elapsed(697613, copy)).toBe('11分37.6秒')
    })
    it('separates cycle coverage, delivery rounds and non-completions', () => {
        const make = (id: string, ms: number, rounds: number): Cycle => ({
            id,
            rounds,
            state: 'completed',
            clock: { startedAt: at(0), endedAt: at(ms) }
        })
        const m = cycleMetrics([
            make('a', 20, 2),
            make('b', 30, 1),
            { ...make('c', 500, 1), state: 'cancelled' },
            { ...make('d', 70, 1), clock: null, rounds: null }
        ])
        expect(m).toMatchObject({ completed: 3, mean: 25, p95: 30, first: 0.5, reworked: 1, reworkMean: 0.5 })
        expect(m.timed.map((r) => r.id)).toEqual(['b', 'a'])
        expect(cycleMetrics([])).toMatchObject({ mean: null, first: null, p95: null })
    })
})

it('measures the stage envelope once and identifies only a confirmed retry gap for that task', () => {
    const graph = approvalGraphFixture()
    const node = graph.nodes.find((n) => n.projection.kind === 'work')!
    node.projection.state.applicability = 'selected'
    node.projection.state.freshness = 'current'
    node.taskIds = ['one']
    node.executionIds = ['first', 'second']
    graph.tasks = {
        cursor: 'cursor',
        tasks: [],
        executions: [
            {
                id: 'first',
                taskId: 'one',
                attempt: 1,
                status: 'failed',
                startedAt: at(1000),
                completedAt: at(5000),
                pipelineAttemptKind: 'initial'
            },
            {
                id: 'second',
                taskId: 'one',
                attempt: 2,
                status: 'succeeded',
                startedAt: at(7000),
                completedAt: at(12000),
                runtimeStartedAt: at(7100),
                runtimeCompletedAt: at(11900),
                pipelineAttemptKind: 'technical_retry'
            },
            { id: 'other', taskId: 'one', attempt: 3, status: 'succeeded', startedAt: at(1000), completedAt: at(13000) }
        ]
    }
    const { attempts, stages } = stageData(graph)
    expect(attempts).toHaveLength(2)
    expect(stages[0].span?.ms).toBe(11000)
    expect(stages[0].gap?.ms).toBe(2000)
    expect(directTime(attempts[0])).toBeNull()
    expect(directTime(attempts[1])?.ms).toBe(4800)
    expect(taskSpan(graph.tasks.executions)?.ms).toBe(12000)
    graph.tasks.executions[1].pipelineAttemptKind = undefined
    expect(stageData(graph).stages[0].gap).toBeNull()
})
