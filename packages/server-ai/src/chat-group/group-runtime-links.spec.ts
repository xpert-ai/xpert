import { randomUUID } from 'node:crypto'
import { outputAnchor, projectsRun, toolExecution } from './group-runtime-links'

describe('group runtime references', () => {
    const member = { id: 'slot', subjectId: 'active', runtimeThreadId: 'thread', runtimeConversationId: 'runtime' }
    const execution = { id: 'run', threadId: 'thread', xpertId: member.subjectId }
    const origin = { id: 'source', executionId: execution.id, conversationId: 'runtime' }

    it('requires a currently owned run for a delivery or a private output', () => {
        expect(projectsRun(member, execution)).toBe(true)
        expect(projectsRun(member, execution, origin)).toBe(true)
        expect(projectsRun(member, undefined)).toBe(false)
        expect(projectsRun(member, { ...execution, xpertId: 'retired' }, origin)).toBe(false)
        expect(projectsRun(member, { ...execution, threadId: 'other' })).toBe(false)
        expect(projectsRun(member, execution, { ...origin, conversationId: 'other' })).toBe(false)
        expect(projectsRun(member, execution, { ...origin, executionId: 'other' })).toBe(false)
    })

    it('distinguishes tool execution IDs from private output references', () => {
        const id = randomUUID()
        expect(outputAnchor('display:' + id)).toBe(id)
        expect(outputAnchor('output:' + id)).toBe(id)
        expect(outputAnchor('tool:' + id + ':1')).toBeUndefined()
        expect(toolExecution('tool:' + id + ':1')).toBe(id)
        expect(toolExecution('display:' + id)).toBeUndefined()
        expect(outputAnchor('display:' + id + ':unexpected')).toBeUndefined()
    })
})
