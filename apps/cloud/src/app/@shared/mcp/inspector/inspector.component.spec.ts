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
      mcpToolVersion: jest.fn().mockReturnValue(of({ unavailable: [], explicit: [] })),
      listMcpBindingTargets: jest.fn().mockReturnValue(
        of([
          { id: 'a', linked: false },
          { id: 'b', linked: false }
        ])
      ),
      bindMcp: jest.fn().mockReturnValue(of({})),
      unbindMcp: jest.fn().mockReturnValue(of({}))
    }
    await TestBed.configureTestingModule({
      providers: [
        { provide: Dialog, useValue: {} },
        { provide: McpConsumerOAuthClientService, useValue: {} },
        { provide: XpertToolsetService, useValue: api },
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
    function select(id: string, extra: string[] = []) {
      const item: IXpertToolset = {
        id,
        name: 'Docs',
        workspaceId: 'ws',
        type: 'http',
        category: XpertToolsetCategoryEnum.MCP,
        schema: JSON.stringify({ mcpServers: { docs: { type: 'http', url: 'https://example.test' } } }),
        options: { disableToolDefault: true },
        tools: [
          { name: 'read', disabled: false },
          { name: 'edit', disabled: true },
          { name: 'inherited' },
          ...extra.map((name) => ({ name, disabled: false }))
        ]
      }
      fixture.componentRef.setInput('row', describeService(item, identities(item)))
      fixture.detectChanges()
    }
    select('docs')
    await fixture.whenStable()
    return { api, inspector, select, fixture }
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

  it('allows editing a newly added draft and prevents selection of an unavailable tool', async () => {
    const { inspector, api } = await setup()
    inspector.selectTarget('a')
    await inspector.bind()
    inspector.editBinding('a')
    expect(inspector.selection()).toEqual(['read'])
    inspector.toolVersion.set({ unavailable: ['read'], explicit: [] })
    expect(inspector.available()).toEqual([])
    await inspector.bind()
    expect(api.bindMcp).toHaveBeenCalledTimes(1)
  })

  it('loads the selection policy for a non-manager and never opts a legacy binding into new tools', async () => {
    const { api, inspector, select } = await setup()
    api.listMcpBindingTargets.mockReturnValueOnce(of([{ id: 'a', linked: true }]))
    api.mcpToolVersion.mockReturnValueOnce(of({ unavailable: ['gone'], explicit: ['write'] }))
    select('docs', ['more', 'write', 'gone'])
    expect(inspector.canManage()).toBe(false)
    expect(api.mcpToolVersion).toHaveBeenLastCalledWith(inspector.item())
    inspector.editBinding('a')
    expect(inspector.available().map((t) => t.name)).toEqual(['read', 'more', 'write'])
    expect(inspector.selection()).toEqual(['read', 'more'])
    inspector.selection.set(['read'])
    await inspector.bind()
    expect(api.bindMcp).toHaveBeenCalledWith('a', 'ws', 'docs', ['read'])
  })

  it('does not auto-select a single explicit tool for a new binding', async () => {
    const { api, inspector, select } = await setup()
    api.mcpToolVersion.mockReturnValueOnce(of({ unavailable: [], explicit: ['read'] }))
    select('docs')
    inspector.selectTarget('a')
    expect(inspector.selection()).toEqual([])
    await inspector.bind()
    expect(api.bindMcp).not.toHaveBeenCalled()
    inspector.selection.set(['read'])
    await inspector.bind()
    expect(api.bindMcp).toHaveBeenCalledWith('a', 'ws', 'docs', ['read'])
  })

  it('blocks saves on pending or failed status and ignores stale responses after a switch', async () => {
    const { api, inspector, select, fixture } = await setup()
    fixture.componentRef.setInput('canManage', true)
    const pending = new Subject<{ unavailable: string[]; explicit: string[] }>()
    api.mcpToolVersion.mockReturnValueOnce(pending).mockReturnValueOnce(throwError(() => new Error('offline')))
    select('pending')
    expect(inspector.version.ready()).toBe(false)
    expect(inspector.available()).toEqual([])
    inspector.selectTarget('a')
    inspector.selection.set(['read'])
    await inspector.bind()
    select('failed')
    pending.next({ unavailable: [], explicit: [] })
    expect(inspector.toolVersion()).toBeNull()
    expect(inspector.version.ready()).toBe(false)
    inspector.selectTarget('a')
    inspector.selection.set(['read'])
    await inspector.bind()
    expect(api.bindMcp).not.toHaveBeenCalled()
    select('failed')
    expect(inspector.version.ready()).toBe(true)
    expect(inspector.target()).toBe('')
  })

  it('preserves manual changes on checks, pruning only unavailable tools and resetting for another target', async () => {
    const { inspector, select } = await setup()
    select('docs', ['write', 'more'])
    inspector.toolVersion.set({ unavailable: [], explicit: ['write'] })
    inspector.selectTarget('a')
    inspector.selection.set(['read', 'write'])
    inspector.toolVersion.set({ unavailable: [], explicit: ['write'] })
    expect(inspector.selection()).toEqual(['read', 'write'])
    inspector.toolVersion.set({ unavailable: ['read'], explicit: ['write'] })
    expect(inspector.selection()).toEqual(['write'])
    inspector.selectTarget('b')
    expect(inspector.selection()).toEqual([])
  })

  it('keeps unchanged bindings with offline tools intact and permits explicit unlink', async () => {
    const { api, inspector, select } = await setup()
    api.listMcpBindingTargets.mockReturnValueOnce(of([{ id: 'a', linked: true, enabled: ['read', 'gone', 'edit'] }]))
    api.mcpToolVersion.mockReturnValueOnce(of({ unavailable: ['gone'], explicit: [] }))
    select('docs', ['gone'])
    inspector.editBinding('a')
    expect(inspector.selection()).toEqual(['read'])
    expect(inspector.canSave()).toBe(false)
    await inspector.bind()
    expect(api.bindMcp).not.toHaveBeenCalled()
    await inspector.bind(true)
    expect(api.unbindMcp).toHaveBeenCalledWith('a', 'ws', 'docs')
  })

  it('excludes locked candidates and keeps existing locked bindings read-only', async () => {
    const { api, inspector, select } = await setup()
    api.listMcpBindingTargets.mockReturnValueOnce(
      of([
        { id: 'a', linked: false, locked: true },
        { id: 'b', linked: true, locked: true },
        { id: 'c', linked: false }
      ])
    )
    select('docs')
    expect(inspector.candidates().map((a) => a.id)).toEqual(['c'])
    expect(inspector.linked().map((a) => a.id)).toEqual(['b'])
    inspector.editBinding('b')
    expect(inspector.binding()).toBe(false)
    inspector.selectTarget('a')
    await inspector.bind()
    expect(api.bindMcp).not.toHaveBeenCalled()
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
    expect(api.mcpToolVersion).not.toHaveBeenCalled()
    expect(api.listMcpBindingTargets).not.toHaveBeenCalled()
    expect(api.bindMcp).not.toHaveBeenCalled()
  })
})
