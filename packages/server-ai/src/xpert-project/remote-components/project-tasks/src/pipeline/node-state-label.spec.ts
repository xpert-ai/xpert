import { primaryNodeState } from './node-state-label'
import type { PipelineNode } from './bridge'

type NodeState = PipelineNode['projection']['state']
const ready: NodeState = {
    lifecycle: 'active',
    readiness: 'ready',
    applicability: 'selected',
    freshness: 'current',
    runtime: 'none'
}

it.each(['queued', 'running', 'waiting', 'cancelling', 'failed', 'cancelled', 'unknown'] as const)(
    'shows %s instead of implying that an executing node is ready for another action',
    (runtime) => {
        const state = Object.freeze({ ...ready, runtime })
        expect(primaryNodeState(state)).toBe(runtime)
        expect(state.readiness).toBe('ready')
    }
)

it.each(['completed', 'failed', 'cancelled'] as const)(
    'preserves the business terminal state %s even if execution observations lag',
    (lifecycle) => {
        expect(primaryNodeState({ ...ready, lifecycle, runtime: 'running' })).toBe(lifecycle)
    }
)

it('keeps historical and unresolved branches distinct from the current execution', () => {
    const running: NodeState = { ...ready, runtime: 'running' }
    expect(primaryNodeState({ ...running, freshness: 'superseded' })).toBe('superseded')
    expect(primaryNodeState({ ...running, applicability: 'excluded' })).toBe('excluded')
    expect(primaryNodeState({ ...running, applicability: 'undetermined' })).toBe('undetermined')
})

it('shows readiness before execution and does not treat execution success as business completion', () => {
    expect(primaryNodeState({ ...ready, lifecycle: 'pending' })).toBe('ready')
    expect(primaryNodeState({ ...ready, readiness: 'waiting' })).toBe('waiting')
    expect(primaryNodeState({ ...ready, readiness: 'blocked' })).toBe('blocked')
    expect(primaryNodeState({ ...ready, runtime: 'succeeded' })).toBe('ready')
    expect(primaryNodeState({ ...ready, runtime: 'succeeded', readiness: 'blocked' })).toBe('blocked')
})
