import {
    channelName,
    XpertParameterTypeEnum,
    WorkflowNodeTypeEnum as Kind,
    type TXpertTeamDraft
} from '@xpert-ai/contracts'
import { applyOrchestration } from './operations'
import { projectOrchestration } from './graph-projection'
import { graphChange } from '../settings.schema'
const position = { x: 10, y: 20 }
const branch = {
    caseId: 'case_1',
    logicalOperator: 'and',
    conditions: [{ id: 'c', comparisonOperator: 'not-empty', variableSelector: 'human.input' }]
}
function graph(): TXpertTeamDraft {
    const entities = [
        { id: 'if', key: 'if', type: Kind.IF_ELSE, cases: [branch] },
        { id: 'out', key: 'out', type: Kind.ANSWER, promptTemplate: 'Hi' },
        { id: 'tool', key: 'tool', type: Kind.AGENT_WORKFLOW, toolName: 'go' },
        { id: 'end', key: 'end', type: Kind.END },
        { id: 'http', key: 'http', type: Kind.HTTP },
        { id: 'bad', key: 'bad', type: Kind.IF_ELSE, cases: [] }
    ]
    return {
        team: { agent: { key: 'a' } },
        nodes: [
            { key: 'a', type: 'agent', position, entity: { key: 'a' } },
            ...entities.map((entity) => ({ key: entity.key, type: 'workflow' as const, entity, position }))
        ],
        connections: []
    }
}
function patch(draft: TXpertTeamDraft, ...operations: object[]) {
    const input = graphChange.parse({ kind: 'orchestration', operations })
    if (input.kind !== 'orchestration') throw Error()
    return applyOrchestration(draft, input.operations)
}
const connect = (from: string, to: string, port?: string) => ({ type: 'connectWorkflow', from, to, port })
it('uses stable case ports, failure paths and tool entry semantics and preserves edge metadata on reconnect', () => {
    const draft = patch(
        graph(),
        connect('a', 'tool'),
        connect('tool', 'if'),
        connect('if', 'out', 'case_1'),
        connect('if', 'end', 'else'),
        connect('a', 'out', 'fail')
    )
    expect(draft.connections.map((c) => [c.type, c.from])).toEqual([
        ['workflow', 'a'],
        ['edge', 'tool'],
        ['edge', 'if/case_1'],
        ['edge', 'if/else'],
        ['edge', 'a/fail']
    ])
    draft.connections[2].required = true
    const next = patch(
        draft,
        { type: 'reconnectWorkflow', key: 'if/case_1/out', from: 'if', to: 'end', port: 'case_1' },
        { type: 'disconnectWorkflow', key: 'if/else/end' },
        { type: 'moveWorkflow', key: 'end', position: { x: 2, y: 3 } }
    )
    expect(next.connections[2]).toMatchObject({ from: 'if/case_1', key: 'if/case_1/end', required: true })
    expect(projectOrchestration(next, 'r').routes.every((c) => !c.readonly)).toBe(true)
    expect(draft.connections).toHaveLength(5)
})
it.each([
    ['a', 'a'],
    ['a', 'http'],
    ['bad', 'out'],
    ['if', 'out'],
    ['if', 'out', 'wrong'],
    ['end', 'a'],
    ['a', 'tool', 'fail'],
    ['if', 'tool', 'else'],
    ['out', 'a', 'fail'],
    ['a', 'out', 'fake']
])('rejects invalid ports %s %s %s', (a, b, p = undefined) => {
    expect(() => patch(graph(), connect(a, b, p))).toThrow()
})
it('prevents writes to protected, duplicate and cross-scope links', () => {
    const draft = patch(graph(), connect('a', 'if'))
    expect(() => patch(draft, connect('a', 'if'))).toThrow()
    draft.connections[0].readonly = true
    expect(() => patch(draft, { type: 'disconnectWorkflow', key: 'a/if' })).toThrow()
    draft.nodes[1].parentId = 'parent'
    expect(() => patch(draft, connect('if', 'out', 'else'))).toThrow()
    expect(() => patch(draft, { type: 'moveWorkflow', key: 'if', position })).toThrow()
})

const create = (key: string, config: object) => ({ type: 'createWorkflow', key, title: key, position, config })
it('round trips six workflow types and resolves forward references to real channels, including templates', () => {
    const draft = graph()
    draft.team.agentConfig = {
        stateVariables: [{ name: 'summary', type: XpertParameterTypeEnum.STRING, default: 'private-default' }]
    }
    const next = patch(
        draft,
        create('new_1', {
            type: 'agent-workflow',
            toolName: 'lookup',
            returnSource: { type: 'variable', variableSelector: 'new_4_channel.message' }
        }),
        create('new_2', { type: 'if-else', cases: [branch] }),
        create('new_3', {
            type: 'template',
            code: '{{query}}',
            inputParams: [{ name: 'query', variable: 'human.input' }]
        }),
        create('new_4', { type: 'answer', promptTemplate: 'new_3 {{ new_3_channel.output }}' }),
        create('new_5', {
            type: 'assigner',
            assigners: [
                {
                    id: 'assign',
                    operation: 'overwrite',
                    variableSelector: 'summary',
                    inputType: 'variable',
                    value: 'new_4_channel.message'
                }
            ]
        }),
        create('new_6', { type: 'end' }),
        connect('a', 'new_1'),
        connect('new_1', 'new_2'),
        connect('new_2', 'new_3', 'case_1'),
        connect('new_2', 'new_6', 'else'),
        connect('new_3', 'new_4'),
        connect('new_4', 'new_5'),
        connect('new_5', 'new_6')
    )
    const result = projectOrchestration(next, 'r')
    const added = result.workflows.slice(-6)
    expect(added.map((n) => n.kind)).toEqual(['agent-workflow', 'if-else', 'template', 'answer', 'assigner', 'end'])
    expect(added.every((n) => !n.readonly)).toBe(true)
    expect(added[3].config).toMatchObject({ promptTemplate: 'new_3 {{ ' + channelName(added[2].key) + '.output }}' })
    expect(added[0].config).toMatchObject({
        returnSource: { variableSelector: channelName(added[3].key) + '.message' }
    })
    expect(added[4].config).toMatchObject({ assigners: [{ value: channelName(added[3].key) + '.message' }] })
    expect(JSON.stringify(result)).not.toContain('private-default')
    expect(next.connections.some((c) => c.from.startsWith('new_') || c.to.startsWith('new_'))).toBe(false)
    expect(next.nodes.slice(0, draft.nodes.length)).toEqual(draft.nodes)
    expect(next.team).toEqual(draft.team)
})
it('preserves extra metadata and rejects subtype changes, removed wired cases and protected deletions', () => {
    const draft = patch(graph(), connect('if', 'out', 'case_1'))
    const entity = draft.nodes[2].entity
    Object.assign(entity, { description: 'unchanged', metadata: { token: 'hidden' } })
    const update = {
        type: 'updateWorkflow',
        key: 'out',
        title: 'Result',
        config: { type: 'answer', promptTemplate: 'OK' }
    }
    const next = patch(draft, update)
    expect(next.nodes[2].entity).toMatchObject({
        description: 'unchanged',
        metadata: { token: 'hidden' },
        promptTemplate: 'OK'
    })
    expect(JSON.stringify(projectOrchestration(next, 'r'))).not.toContain('hidden')
    expect(() => patch(next, { ...update, config: { type: 'end' } })).toThrow()
    expect(() =>
        patch(next, { ...update, key: 'if', config: { type: 'if-else', cases: [{ ...branch, caseId: 'other' }] } })
    ).toThrow()
    expect(() => patch(next, { type: 'removeWorkflow', key: 'out' })).toThrow()
    expect(() => patch(next, { type: 'removeWorkflow', key: 'http' })).toThrow()
    expect(
        patch(
            next,
            { type: 'disconnectWorkflow', key: 'if/case_1/out' },
            { type: 'removeWorkflow', key: 'out' }
        ).nodes.some((n) => n.key === 'out')
    ).toBe(false)
})
it('rejects invalid variables, invalid targets, extra data and dangling referenced nodes atomically', () => {
    const draft = graph()
    for (const variableSelector of ['__proto__.polluted', 'human.input', 'not_declared'])
        expect(() =>
            patch(
                draft,
                create('new_1', {
                    type: 'assigner',
                    assigners: [
                        { id: 'row', operation: 'overwrite', variableSelector, inputType: 'constant', value: 'one' }
                    ]
                })
            )
        ).toThrow()
    expect(() =>
        patch(draft, create('new_2', { type: 'answer', promptTemplate: '{{new_9_channel.output}}' }))
    ).toThrow()
    expect(() => patch(draft, create('new_2', { type: 'answer', promptTemplate: 'hello', options: {} }))).toThrow()
    const next = patch(draft, create('new_1', { type: 'answer', promptTemplate: '{{out_channel.message}}' }))
    expect(() => patch(next, { type: 'removeWorkflow', key: 'out' })).toThrow()
    expect(draft.nodes.length).toBe(7)
})

it('can rewire and remove a case atomically, and rejects unparseable templates', () => {
    const draft = patch(graph(), connect('if', 'out', 'case_1'))
    const next = patch(
        draft,
        {
            type: 'updateWorkflow',
            key: 'if',
            title: 'Branch',
            config: { type: 'if-else', cases: [{ ...branch, caseId: 'case_2' }] }
        },
        { type: 'reconnectWorkflow', key: 'if/case_1/out', from: 'if', port: 'case_2', to: 'out' }
    )
    expect(next.connections[0].from).toBe('if/case_2')
    expect(() => patch(graph(), create('new_1', { type: 'template', code: '{{#if bad}}' }))).toThrow()
})
