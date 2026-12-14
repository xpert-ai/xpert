import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import type { TXpertTeamDraft } from '@xpert-ai/contracts'
import { XpertSettingsEditor } from '../xpert/assistant-settings/xpert-settings.editor'
import { XpertToolsetService } from '@cloud/app/@core/services/xpert-toolset.service'
import { McpConsumerOAuthClientService } from '@cloud/app/@core/services/mcp-consumer-oauth.service'
import { XpertAPIService } from '@cloud/app/@core/services/xpert.service'
import { of } from 'rxjs'
import { AssistantMcpComponent } from './assistant-mcp.component'

jest.mock('@cloud/app/@core/services/xpert-toolset.service', () => ({ XpertToolsetService: class {} }))
jest.mock('@cloud/app/@core/services/xpert.service', () => ({ XpertAPIService: class {} }))
jest.mock('@cloud/app/@core/services/mcp-consumer-oauth.service', () => ({ McpConsumerOAuthClientService: class {} }))
jest.mock('../xpert/assistant-settings/xpert-settings.editor', () => ({ XpertSettingsEditor: class {} }))
jest.mock('./inspector/inspector.component', () => ({ McpInspectorComponent: class {} }))
jest.mock('@xpert-ai/headless-ui', () => ({}))
describe('Assistant and Bosi MCP settings', () => {
  async function setup() {
    const service = {
      id: 'docs',
      name: 'Docs',
      workspaceId: 'ws',
      tools: [{ name: 'read' }, { name: 'more' }],
      explicitTools: ['more'],
      schema: JSON.stringify({ mcpServers: { docs: { type: 'http', auth: { type: 'oauth', binding: 'user' } } } })
    }
    const agent = { key: 'main', options: { availableTools: { Other: ['keep'] } } }
    const draft = signal<TXpertTeamDraft>({
      team: { workspaceId: 'ws', agent },
      nodes: [{ type: 'agent', key: 'main', entity: agent, position: { x: 2, y: 1 } }],
      connections: []
    })
    const source = { id: 'assistant', draft, update: jest.fn((fn) => draft.update(fn)) }
    const editor = {
      source,
      save: jest.fn().mockResolvedValue(true),
      savingDraft: signal(false),
      publishing: signal(false),
      composing: signal(false)
    }
    const oauth = { statusMe: jest.fn().mockReturnValue(of({ status: 'connected' })) }
    const api = {
      composeMcp: jest.fn().mockReturnValue(
        of({
          agentKey: 'main',
          key: 'Docs',
          enabled: ['read'],
          node: { type: 'toolset', key: 'docs', entity: { id: 'docs', name: 'Docs' } },
          edge: { type: 'toolset', from: 'main', to: 'docs' }
        })
      )
    }
    await TestBed.configureTestingModule({
      providers: [
        { provide: XpertToolsetService, useValue: { listMcpServices: () => of([service]) } },
        { provide: XpertSettingsEditor, useValue: editor },
        { provide: McpConsumerOAuthClientService, useValue: oauth },
        { provide: XpertAPIService, useValue: api }
      ]
    })
      .overrideComponent(AssistantMcpComponent, { set: { imports: [], template: '' } })
      .compileComponents()
    const fixture = TestBed.createComponent(AssistantMcpComponent)
    const component = fixture.componentInstance
    fixture.detectChanges()
    component.toggle('docs')
    fixture.detectChanges()
    await fixture.whenStable()
    return { component, api, editor, oauth, draft }
  }
  it('resolves only the current user identity and saves the selected tool without changing the canvas', async () => {
    const { component, editor, oauth, draft, api } = await setup()
    expect(oauth.statusMe).toHaveBeenCalledWith('ws', 'docs', 'docs')
    expect(component.selection()).toEqual([])
    component.selection.set(['read'])
    await component.apply()
    expect(api.composeMcp).toHaveBeenCalledWith('assistant', 'ws', 'docs', ['read'])
    expect(editor.save).toHaveBeenCalledTimes(2)
    expect(draft().team.agent.options.availableTools).toEqual({ Other: ['keep'], Docs: ['read'] })
    expect(draft().nodes[0].position).toEqual({ x: 2, y: 1 })
    expect(draft().connections).toHaveLength(1)
  })
  it('uses the server selection including existing offline bindings when composing the draft', async () => {
    const { component, draft, api } = await setup()
    const node = {
      type: 'toolset' as const,
      key: 'docs',
      entity: { id: 'docs', name: 'Docs' },
      position: { x: 0, y: 0 }
    }
    const edge = { type: 'toolset' as const, key: 'main/docs', from: 'main', to: 'docs' }
    draft.update((current) => ({
      ...current,
      team: { ...current.team, agent: { key: 'main', options: { availableTools: { Docs: ['read', 'offline'] } } } },
      nodes: [...current.nodes, node],
      connections: [edge]
    }))
    expect(component.selection()).toEqual(['read'])
    api.composeMcp.mockReturnValueOnce(of({ agentKey: 'main', key: 'Docs', enabled: ['more', 'offline'], node, edge }))
    component.selection.set(['more'])
    await component.apply()
    expect(api.composeMcp).toHaveBeenCalledWith('assistant', 'ws', 'docs', ['more'])
    expect(draft().team.agent.options.availableTools.Docs).toEqual(['more', 'offline'])
  })

  it('preserves pending choices across unrelated draft updates but reflects a new binding', async () => {
    const { component, draft } = await setup()
    component.selection.set(['more'])
    draft.update((current) => ({
      ...current,
      team: { ...current.team, agentConfig: { recursionLimit: 500 } }
    }))
    expect(component.selection()).toEqual(['more'])

    draft.update((current) => ({
      ...current,
      connections: [{ type: 'toolset', key: 'main/docs', from: 'main', to: 'docs' }]
    }))
    expect(component.selection()).toEqual(['read'])
  })

  it('reads legacy team selections and locks a binding if any duplicate is protected', async () => {
    const { component, draft, api } = await setup()
    const edge = { type: 'toolset' as const, key: 'main/docs', from: 'main', to: 'docs' }
    draft.set({
      team: { workspaceId: 'ws', agent: { key: 'main', options: { availableTools: { Docs: ['more'] } } } },
      nodes: [{ type: 'agent', key: 'main', entity: { key: 'main', options: {} }, position: { x: 0, y: 0 } }],
      connections: [edge]
    })
    expect(component.selection()).toEqual(['more'])
    draft.update((current) => ({
      ...current,
      connections: [edge, { ...edge, key: 'duplicate', readonly: true }]
    }))
    expect(component.binding(component.item()).locked).toBe(true)
    await component.apply(true)
    expect(api.composeMcp).not.toHaveBeenCalled()
  })
  it('does not compose when the active editor cannot save its pending changes', async () => {
    const { component, editor, api } = await setup()
    editor.save.mockResolvedValue(false)
    component.selection.set(['read'])
    await component.apply()
    expect(api.composeMcp).not.toHaveBeenCalled()
    expect(editor.composing()).toBe(false)
    expect(component.error()).toBe(true)
  })
})
