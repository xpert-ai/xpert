import { Dialog } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { McpConsumerOAuthClientService, XpertAPIService, XpertToolsetService } from '@cloud/app/@core'
import { IXpertToolset, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { of, Subject, throwError } from 'rxjs'
import { McpInspectorComponent } from './inspector.component'
import { describeService, identities } from './mcp-service'

jest.mock('@cloud/app/@core', () => ({
  McpConsumerOAuthClientService: class {},
  XpertAPIService: class {},
  XpertToolsetService: class {}
}))
jest.mock('@xpert-ai/headless-ui', () => ({ ZardSelectImports: [] }))
jest.mock('@cloud/app/@shared/mcp/tool-test', () => ({ MCPToolTestDialogComponent: class {} }))

describe('MCP inspector assistant bindings', () => {
  async function setup(canWrite = true) {
    const api = {
      listMcpBindingTargets: jest.fn().mockReturnValue(
        of([
          { id: 'a', linked: false },
          { id: 'b', linked: false }
        ])
      ),
      bindMcp: jest.fn().mockReturnValue(of({}))
    }
    await TestBed.configureTestingModule({
      providers: [
        { provide: Dialog, useValue: {} },
        { provide: McpConsumerOAuthClientService, useValue: {} },
        { provide: XpertToolsetService, useValue: {} },
        { provide: XpertAPIService, useValue: api }
      ]
    })
      .overrideComponent(McpInspectorComponent, { set: { imports: [], template: '' } })
      .compileComponents()
    const fixture = TestBed.createComponent(McpInspectorComponent)
    const inspector = fixture.componentInstance
    fixture.componentRef.setInput('canWrite', canWrite)
    fixture.componentRef.setInput('canRun', true)
    fixture.componentRef.setInput('canManage', false)
    function select(id: string) {
      const item: IXpertToolset = {
        id,
        name: 'Docs',
        workspaceId: 'ws',
        type: 'http',
        category: XpertToolsetCategoryEnum.MCP,
        schema: JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://example.test' } } }),
        options: { disableToolDefault: true },
        tools: [{ name: 'read', disabled: false }, { name: 'edit', disabled: true }, { name: 'inherited' }]
      }
      fixture.componentRef.setInput('row', describeService(item, identities(item)))
      fixture.detectChanges()
    }
    select('docs')
    await fixture.whenStable()
    return { api, inspector, select }
  }

  it('keeps consecutive successes and only submits explicitly enabled tools once per assistant', async () => {
    const { inspector, api } = await setup()
    for (const id of ['a', 'b', 'a']) {
      inspector.selectTarget(id)
      await inspector.bind()
    }
    expect(api.bindMcp.mock.calls).toEqual([
      ['a', 'ws', 'docs', ['read']],
      ['b', 'ws', 'docs', ['read']]
    ])
    expect(inspector.linked().map((item) => item.id)).toEqual(['a', 'b'])
    expect(inspector.candidates()).toEqual([])
  })

  it('reloads draft-only bindings and reflects subsequent removals on refresh', async () => {
    const { inspector, api, select } = await setup()
    inspector.selectTarget('a')
    await inspector.bind()
    api.listMcpBindingTargets.mockReturnValueOnce(
      of([
        { id: 'a', linked: true },
        { id: 'b', linked: false }
      ])
    )
    select('docs')
    expect(api.listMcpBindingTargets).toHaveBeenLastCalledWith('ws', 'docs')
    expect(inspector.linked().map((item) => item.id)).toEqual(['a'])
    expect(inspector.candidates().map((item) => item.id)).toEqual(['b'])
    expect(inspector.bound()).toEqual([])
    select('docs')
    expect(inspector.linked()).toEqual([])
  })

  it('does not carry a late binding result into another service', async () => {
    const { inspector, api, select } = await setup()
    const pending = new Subject<{ id: string }>()
    api.bindMcp.mockReturnValueOnce(pending)
    inspector.selectTarget('a')
    const saving = inspector.bind()
    select('other')
    pending.next({ id: 'a' })
    await saving
    expect(api.listMcpBindingTargets).toHaveBeenLastCalledWith('ws', 'other')
    expect(inspector.linked()).toEqual([])
  })

  it('distinguishes load failures from an empty list and keeps failed writes retryable', async () => {
    const { inspector, api, select } = await setup()
    api.bindMcp.mockReturnValueOnce(throwError(() => new Error('stale')))
    inspector.selectTarget('a')
    await inspector.bind()
    expect(inspector.error()).toBe('BindFailed')
    expect(inspector.linked()).toEqual([])
    expect(inspector.candidates()).toHaveLength(2)
    api.listMcpBindingTargets.mockReturnValueOnce(throwError(() => new Error('failed')))
    select('docs')
    expect(inspector.assistants()).toBeNull()
  })

  it('never loads or writes assistant bindings for a run-only member', async () => {
    const { inspector, api } = await setup(false)
    inspector.selectTarget('a')
    await inspector.bind()
    expect(api.listMcpBindingTargets).not.toHaveBeenCalled()
    expect(api.bindMcp).not.toHaveBeenCalled()
  })
})
