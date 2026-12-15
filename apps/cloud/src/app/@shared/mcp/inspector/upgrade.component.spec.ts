import { TestBed } from '@angular/core/testing'
import { of, Subject, throwError } from 'rxjs'
import { XpertToolsetService } from '@cloud/app/@core'
import { McpUpgradeComponent } from './upgrade.component'
import type { McpToolChanges } from '@cloud/app/@core/services/xpert-toolset.service'

jest.mock('@cloud/app/@core', () => ({ XpertToolsetService: class {} }))
jest.mock('@xpert-ai/headless-ui', () => ({}))
describe('MCP upgrade inspector', () => {
  const report: McpToolChanges = {
    unavailable: [],
    explicit: [],
    changes: [
      { name: 'write', kind: 'added', affected: [] },
      { name: 'old', kind: 'missing', affected: [] }
    ]
  }
  async function setup() {
    const api = {
      upgradeMcpTools: jest.fn().mockReturnValue(of({ unavailable: ['old'], explicit: ['write'] })),
      checkMcpTools: jest.fn().mockReturnValue(of(report)),
      watchMcp: jest.fn().mockReturnValue(of({ supported: false, changed: false }))
    }
    await TestBed.configureTestingModule({ providers: [{ provide: XpertToolsetService, useValue: api }] })
      .overrideComponent(McpUpgradeComponent, { set: { imports: [], template: '' } })
      .compileComponents()
    const fixture = TestBed.createComponent(McpUpgradeComponent)
    function select(id: string) {
      fixture.componentRef.setInput('item', { id, workspaceId: 'ws' })
      fixture.componentRef.setInput('status', { unavailable: [], explicit: [] })
      fixture.detectChanges()
    }
    select('docs')
    return { api, component: fixture.componentInstance, select }
  }
  it('upgrades directly and ignores double clicks until the response arrives', async () => {
    const { api, component } = await setup()
    const done = new Subject<{ unavailable: string[]; explicit: string[] }>()
    api.upgradeMcpTools.mockReturnValueOnce(done)
    const saved = jest.spyOn(component.saved, 'emit')
    component.upgrade()
    component.upgrade()
    component.check()
    expect(component.busy()).toBe('upgrade')
    expect(api.upgradeMcpTools).toHaveBeenCalledTimes(1)
    expect(api.checkMcpTools).not.toHaveBeenCalled()
    done.next({ unavailable: ['old'], explicit: ['write'] })
    expect(component.busy()).toBeNull()
    expect(saved).toHaveBeenCalledTimes(1)
    expect(component.status().explicit).toEqual(['write'])
  })
  it('discards late results when switching services', async () => {
    const { api, component, select } = await setup()
    const delayed = new Subject<McpToolChanges>()
    api.checkMcpTools.mockReturnValueOnce(delayed)
    component.check()
    select('other')
    delayed.next(report)
    expect(component.busy()).toBeNull()
    expect(component.result()).toBeNull()
  })
  it('keeps change detection read-only and supports retrying a failed upgrade', async () => {
    const { api, component } = await setup()
    component.check()
    expect(api.upgradeMcpTools).not.toHaveBeenCalled()
    api.upgradeMcpTools.mockReturnValueOnce(throwError(() => new Error('offline')))
    component.upgrade()
    expect(component.error()).toBe(true)
    expect(component.result()).toEqual(report)
    expect(component.upgraded()).toBe(false)
    component.upgrade()
    expect(component.result()).toBeNull()
    expect(component.upgraded()).toBe(true)
  })
})
