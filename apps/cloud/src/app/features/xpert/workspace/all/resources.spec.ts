import { WorkflowNodeTypeEnum, SKILLS_MIDDLEWARE_NAME, type IXpert } from '@xpert-ai/contracts'
import { filterResources, keyOf, linkedResources, sortByUpdated, WorkspaceResource } from './resources'

const rows: WorkspaceResource[] = [
  { section: 'xperts', id: '1', name: 'Main', creatorId: 'me', updatedAt: new Date(100) },
  { section: 'xperts', id: '2', name: 'Support', creatorId: 'other', updatedAt: new Date(200) },
  { section: 'knowledges', id: '1', name: 'Docs', creatorId: 'me', tags: ['faq'], description: 'Sample' },
  { section: 'mcp', id: '3', name: 'Tool' },
  { section: 'prompt-workflows', id: '4', name: 'Greeting', associatedXpertIds: ['1'] },
  { section: 'skills', id: '3', name: 'Tool' }
]

describe('Workspace resources', () => {
  it('limits relations to explicit typed bindings in the current catalog and excludes the current assistant', () => {
    const team = {
      id: '1',
      knowledgebases: [{ id: 'foreign' }, { id: '1' }],
      toolsets: [{ id: '3' }],
      executors: [{ id: '1' }, { id: '2' }]
    }
    expect(linkedResources(team as IXpert, rows).map(keyOf)).toEqual([
      'xperts:2',
      'knowledges:1',
      'mcp:3',
      'prompt-workflows:4'
    ])
  })
  it('uses agent references without guessing by names, omitting duplicate and missing ids', () => {
    const team = { id: '2', agent: { knowledgebaseIds: ['1', '1'], toolsetIds: ['3', 'absent'] } } as IXpert
    expect(linkedResources(team, rows).map(keyOf)).toEqual(['knowledges:1', 'mcp:3'])
  })
  it('matches explicit workflow bindings by type, without treating other middleware fields as skill references', () => {
    const team = {
      id: '1',
      graph: {
        nodes: [
          {
            type: 'workflow',
            entity: {
              type: WorkflowNodeTypeEnum.MIDDLEWARE,
              provider: SKILLS_MIDDLEWARE_NAME,
              options: { skills: ['3'] }
            }
          },
          {
            type: 'workflow',
            entity: { type: WorkflowNodeTypeEnum.MIDDLEWARE, provider: 'unrelated', options: { skills: ['4'] } }
          },
          { type: 'workflow', entity: { type: WorkflowNodeTypeEnum.DB_QUERY, tableId: '1' } }
        ]
      }
    } as IXpert
    expect(
      linkedResources(team, [
        ...rows,
        { section: 'database', id: '1', name: 'Table' },
        { section: 'skills', id: '4', name: 'Other' }
      ]).map(keyOf)
    ).toEqual(['prompt-workflows:4', 'skills:3', 'database:1'])
  })
  it('combines scope, tag, search and author filters', () => {
    const filters = { text: ' SAMPLE ', creatorId: 'me', tags: ['faq'], section: 'knowledges' as const }
    expect(filterResources(rows, filters)).toEqual([rows[2]])
    expect(filterResources(rows, { ...filters, creatorId: 'other' })).toEqual([])
    expect(filterResources(rows, { ...filters, section: 'xperts' })).toEqual([])
    expect(filterResources(rows, { ...filters, tags: ['other'] })).toEqual([])
  })
  it('does not mutate the catalog when sorting', () => {
    expect(sortByUpdated(rows).slice(0, 2)).toEqual([rows[1], rows[0]])
    expect(sortByUpdated(rows, false).slice(-2)).toEqual(rows.slice(0, 2))
  })
})
