import { policy, createInput, safeGraph, privateSpace } from './policy'
import { blankAssistantTemplate } from '../../xpert-template/capabilities/blank-assistant-template'
import { parse } from 'yaml'
it('defaults to simple draft-only and rejects model-supplied privilege changes and embedded credentials', () => {
    expect(policy.parse({})).toEqual({ mode: 'simple', personalPublish: false, autonomous: false })
    for (const patch of [
        { mode: 'advanced' },
        { template: 'capabilities~forged' },
        { workspaceId: 'other' },
        { userId: 'other' },
        { yaml: 'team' },
        { instructions: 'api_key=abc' },
        { capabilities: ['assistant-creation'] }
    ])
        expect(createInput.safeParse({ instructions: 'summarize', title: 'test', ...patch }).success).toBe(false)
})
it('allows independent clarification and planning choices without duplicates', () => {
    const input = { instructions: 'summarize', title: 'test' }
    for (const capabilities of [[], ['request-user-input'], ['plan-mode'], ['request-user-input', 'plan-mode']]) {
        expect(createInput.parse({ ...input, capabilities }).capabilities).toEqual(capabilities)
    }
    expect(createInput.safeParse({ ...input, capabilities: ['plan-mode', 'plan-mode'] }).success).toBe(false)
})
it('denies automatic publication for unclassified nodes and shared spaces', () => {
    const draft = parse(blankAssistantTemplate([]).export_data)
    expect(safeGraph(draft)).toBe(true)
    draft.nodes.push({ type: 'workflow', entity: { type: 'trigger' } })
    expect(safeGraph(draft)).toBe(false)
    expect(
        privateSpace(
            {
                name: 'test',
                status: 'active',
                ownerId: 'a',
                members: [{ id: 'member' }],
                settings: { system: { kind: 'user-default', userId: 'a' } }
            },
            'a'
        )
    ).toBe(false)
})
