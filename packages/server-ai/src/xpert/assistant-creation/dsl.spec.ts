import { parse, stringify } from 'yaml'
import { candidate, exportDsl } from './dsl'
import { blankAssistantTemplate } from '../../xpert-template/capabilities/blank-assistant-template'
const fixture = () => parse(blankAssistantTemplate([]).export_data)
const position = { x: 10, y: 10 }
it('round trips protected nodes and credentials without exposing or deleting their values', () => {
    const draft = fixture()
    draft.nodes.push({ type: 'toolset', key: 'hidden', entity: { token: 'redacted-value' } })
    draft.connections.push({ type: 'toolset', key: 'a/b', from: 'Agent_Assistant', to: 'hidden' })
    const yaml = exportDsl(draft)
    expect(yaml).not.toContain('redacted-value')
    expect(candidate(draft, yaml).changes).toEqual([])
    const edit = parse(yaml)
    edit.nodes[0].entity.title = 'Updated'
    const result = candidate(draft, stringify(edit))
    expect(result.draft.nodes[1]).toEqual(draft.nodes[1])
    expect(result.draft.connections).toEqual(draft.connections)
    expect(result.draft.nodes[0].entity).toMatchObject({ title: 'Updated' })
})
it('builds a two-path branch and rejects missing ports, duplicate keys and identity injection', () => {
    const draft = fixture(),
        doc = parse(exportDsl(draft))
    for (const key of ['new_1', 'new_2'])
        doc.nodes.push({ type: 'agent', key, position, entity: { title: key, prompt: 'Execute' } })
    doc.nodes.push({
        type: 'workflow',
        key: 'new_3',
        position,
        entity: {
            title: 'Route',
            config: {
                type: 'if-else',
                cases: [
                    {
                        caseId: 'yes',
                        logicalOperator: 'and',
                        conditions: [
                            { id: 'id', variableSelector: 'human.input', comparisonOperator: 'contains', value: 'yes' }
                        ]
                    }
                ]
            }
        }
    })
    doc.connections.push(
        { from: 'Agent_Assistant', to: 'new_3', type: 'edge' },
        { from: 'new_3/yes', to: 'new_1', type: 'edge' }
    )
    expect(() => candidate(draft, stringify(doc, { aliasDuplicateObjects: false }))).toThrow(/else/)
    doc.connections.push({ from: 'new_3/else', to: 'new_2', type: 'edge' })
    expect(candidate(draft, stringify(doc, { aliasDuplicateObjects: false })).draft.nodes).toHaveLength(4)
    expect(() => candidate(draft, stringify({ ...doc, team: { ...doc.team, id: 'victim' } }))).toThrow()
    doc.nodes[1].key = 'new_2'
    expect(() => candidate(draft, stringify(doc, { aliasDuplicateObjects: false }))).toThrow(/Duplicate/)
})

it('only rechecks changed LLM references and disallows injected model bindings', () => {
    const draft = fixture()
    const doc = parse(exportDsl(draft))
    const choice = { copilotId: 'bb8f554b-0ab4-406e-95c0-8931475095d0', model: 'new-model', modelType: 'llm' }
    const main = doc.nodes[0]
    main.entity.copilotModel = choice
    expect(candidate(draft, stringify(doc)).models).toEqual([
        { node: main.key, copilotId: choice.copilotId, model: choice.model }
    ])
    for (const bad of [{ modelType: 'tts' }, { referencedId: 'another-owner' }, { copilotId: undefined }]) {
        main.entity.copilotModel = { ...choice, ...bad }
        expect(() => candidate(draft, stringify(doc))).toThrow(/available LLM/)
    }
    expect(candidate(draft, exportDsl(draft)).models).toEqual([])
})
