import { Dialog } from '@angular/cdk/dialog'
import { NO_ERRORS_SCHEMA, signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { of } from 'rxjs'
import { McpConsumerOAuthClientService, XpertToolsetService } from '../../../../@core'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertWorkspaceMCPToolsComponent } from './tools.component'

jest.mock('../../../../@core', () => ({
  McpConsumerOAuthClientService: class {},
  XpertToolsetService: class {},
  injectHelpWebsite: () => () => '',
  routeAnimations: {}
}))
jest.mock('../home/home.component', () => ({ XpertWorkspaceHomeComponent: class {} }))
jest.mock('@cloud/app/@shared/mcp', () => ({}))
jest.mock('@cloud/app/@shared/mcp/inspector/inspector.component', () => ({}))
jest.mock('@xpert-ai/headless-ui', () => ({ ZardTableImports: [] }))

describe('Workspace MCP service layout', () => {
  const originalObserver = globalThis.ResizeObserver

  afterEach(() => {
    TestBed.resetTestingModule()
    globalThis.ResizeObserver = originalObserver
  })

  it('keeps the list and inspector in the same layout as the workspace resizes', async () => {
    let resize: (width: number) => void
    globalThis.ResizeObserver = class implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        resize = (width) => callback([{ contentRect: new DOMRect(0, 0, width, 600) } as ResizeObserverEntry], this)
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    const home = {
      workspace: signal({ id: 'ws' }),
      tags: signal([]),
      searchText: signal(''),
      canWriteWorkspace: () => false,
      canManageWorkspace: () => false,
      workspaceService: { canRun: () => true }
    }
    const services = [
      { id: 'one', name: 'First' },
      { id: 'two', name: 'Second' }
    ]
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        provideRouter([]),
        { provide: Dialog, useValue: {} },
        { provide: XpertWorkspaceHomeComponent, useValue: home },
        { provide: McpConsumerOAuthClientService, useValue: {} },
        { provide: XpertToolsetService, useValue: { listMcpServices: () => of(services) } }
      ]
    })
      .overrideComponent(XpertWorkspaceMCPToolsComponent, {
        set: { imports: [TranslateModule], schemas: [NO_ERRORS_SCHEMA], animations: [] }
      })
      .compileComponents()
    const fixture = TestBed.createComponent(XpertWorkspaceMCPToolsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    const host: HTMLElement = fixture.nativeElement
    const inspector = () => host.querySelector('xp-mcp-inspector')
    const layout = (width: number) => {
      resize(width)
      fixture.detectChanges()
    }

    layout(760)
    expect(inspector()?.classList.contains('absolute')).toBe(false)
    expect(fixture.componentInstance.selected()?.item.id).toBe('one')
    layout(671)
    expect(inspector()).toBeNull()
    const second = host.querySelectorAll<HTMLButtonElement>('tbody button')[1]
    second.click()
    fixture.detectChanges()
    expect(inspector()?.classList.contains('absolute')).toBe(true)
    expect(inspector()?.classList.contains('fixed')).toBe(false)
    expect(host.querySelector('table')?.parentElement?.parentElement?.classList).toContain('grid-cols-1')

    layout(672)
    expect(inspector()?.classList.contains('absolute')).toBe(false)
    expect(fixture.componentInstance.selected()?.item.id).toBe('two')
    layout(480)
    inspector()!.dispatchEvent(new Event('closePanel'))
    fixture.detectChanges()
    expect(inspector()).toBeNull()
    expect(document.activeElement).toBe(second)
  })
})
