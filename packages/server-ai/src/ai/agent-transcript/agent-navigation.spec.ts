import type { TChatAgentRunSummary } from '@xpert-ai/contracts'
import { agentNavigation } from './agent-navigation'
import { callFor } from './agent-transcript'

describe('delegation navigation', () => {
    const outer: TChatAgentRunSummary = {
        id: 'outer',
        invocationKind: 'external_assistant',
        parentId: 'root',
        sourceToolCallId: 'dispatch'
    }
    const leaf: TChatAgentRunSummary = { id: 'leaf', invocationKind: 'sub_agent', parentId: 'internal' }
    const runs = [outer, { id: 'internal', parentId: 'outer' }, leaf]
    it('skips internal steps and uses the actual top-level call, even for a grandchild', () => {
        const nested = { ...leaf, id: 'nested', parentId: 'leaf' }
        const nav = agentNavigation(
            [...runs, nested],
            [
                { id: 'wrong', content: [callFor(leaf), { ...callFor(outer), executionId: 'foreign' }] },
                { id: 'right', content: [callFor(outer)] }
            ],
            'root'
        )
        expect(nav.get('leaf')).toEqual({ parentRunId: 'outer', rootRunId: 'outer', anchorMessageId: 'right' })
        expect(nav.get('nested')).toEqual({ parentRunId: 'leaf', rootRunId: 'outer', anchorMessageId: 'right' })
        expect(nav.has('internal')).toBe(false)
    })
    it('does not fabricate links for broken paths, cycles or ambiguous replies', () => {
        expect(agentNavigation([leaf], [{ id: 'm' }], 'root').size).toBe(0)
        expect(agentNavigation([{ ...outer, parentId: leaf.id }, ...runs.slice(1)], [{ id: 'm' }], 'root').size).toBe(0)
        expect(agentNavigation(runs, [{ id: 'a' }, { id: 'b' }], 'root').get('leaf')).toEqual({
            parentRunId: 'outer',
            rootRunId: 'outer'
        })
    })
})
