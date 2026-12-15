import { Dialog } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { McpConsumerOAuthClientService, Store, XpertAPIService, XpertToolsetService } from '@cloud/app/@core'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, NEVER, of, Subject } from 'rxjs'
import { MyMcpAuthorizationsComponent } from './my-authorizations.component'

jest.mock('@cloud/app/@core', () => ({
  Store: class {},
  XpertAPIService: class {},
  XpertToolsetService: class {},
  McpConsumerOAuthClientService: class {}
}))
jest.mock('@cloud/app/@shared/mcp/tool-test', () => ({ MCPToolTestDialogComponent: class {} }))

describe('My MCP authorizations', () => {
  const server = { type: 'http', auth: { type: 'oauth', binding: 'user' } }
  const services = [
    {
      id: 'docs',
      workspaceId: 'ws',
      workspaceName: 'Workspace',
      name: 'Docs',
      schema: JSON.stringify({ mcpServers: { ready: server, slow: server } })
    },
    {
      id: 'tasks',
      workspaceId: 'ws',
      workspaceName: 'Workspace',
      name: 'Tasks',
      schema: JSON.stringify({ mcpServers: { '': server } })
    }
  ]

  function setup() {
    const org = new BehaviorSubject<string | null>('org')
    const user = new BehaviorSubject({ id: 'member' })
    const list = jest.fn(() => of(services))
    const status = jest.fn().mockReturnValue(of({ status: 'connected' }))
    TestBed.configureTestingModule({
      imports: [MyMcpAuthorizationsComponent, TranslateModule.forRoot()],
      providers: [
        { provide: Store, useValue: { selectOrganizationId: () => org, user$: user } },
        { provide: XpertToolsetService, useValue: { myMcpAuthorizations: list } },
        { provide: McpConsumerOAuthClientService, useValue: { statusMe: status } },
        { provide: XpertAPIService, useValue: {} },
        { provide: Dialog, useValue: {} }
      ]
    })
    const fixture = TestBed.createComponent(MyMcpAuthorizationsComponent)
    const host: HTMLElement = fixture.nativeElement
    const component = fixture.componentInstance
    const render = () => fixture.detectChanges()
    const toggle = () => {
      host.querySelector('button')?.click()
      render()
    }
    render()
    return { org, user, list, status, component, host, render, toggle }
  }

  it('shows each result immediately and keeps authorization actions hidden while its status loads', () => {
    const { status, toggle, host, render } = setup()
    const slow = new Subject<{ status: string }>()
    status.mockReturnValueOnce(of({ status: 'connected' })).mockReturnValueOnce(slow)
    toggle()
    expect(host.textContent).toContain('XP.MCP.Authorized')
    expect(host.textContent).toContain('XP.MCP.DisconnectOAuth')
    expect(host.textContent).toContain('XP.COMMON.Loading')
    expect(host.textContent).not.toContain('XP.MCP.AuthorizeOAuth')
    slow.next({ status: 'pending' })
    render()
    expect(host.textContent).not.toContain('XP.COMMON.Loading')
    expect(host.textContent).toContain('XP.MCP.WaitingLogin')
    expect(host.textContent).toContain('XP.MCP.AuthorizeOAuth')
    expect(host.textContent).toContain('XP.MCP.Authorized')
  })

  it('isolates a timed-out status and offers a retry', () => {
    jest.useFakeTimers()
    try {
      const { list, status, toggle, host, render } = setup()
      status.mockReturnValueOnce(NEVER)
      toggle()
      jest.advanceTimersByTime(15000)
      render()
      expect(host.textContent).toContain('XP.MCP.StatusError')
      expect(host.textContent).toContain('XP.MCP.Authorized')
      const retry = Array.from(host.querySelectorAll('button')).find((button) =>
        button.textContent.includes('XP.MCP.RefreshOAuthStatus')
      )
      expect(retry).toBeDefined()
      retry.click()
      render()
      expect(list).toHaveBeenCalledTimes(1)
      expect(status).toHaveBeenCalledTimes(3)
      expect(status).toHaveBeenLastCalledWith('ws', 'docs', 'ready')
      expect(host.textContent).not.toContain('XP.MCP.StatusError')
      expect(host.textContent).toContain('XP.MCP.Authorized')
    } finally {
      jest.useRealTimers()
    }
  })

  it('cancels stale status checks and closes when the user or organization changes', () => {
    const { org, user, status, list, toggle, component, render, host } = setup()
    const slow = new Subject<{ status: string }>()
    status.mockReturnValueOnce(slow)
    expect(list).not.toHaveBeenCalled()
    toggle()
    expect(slow.observed).toBe(true)
    component.choose('tasks')
    render()
    expect(slow.observed).toBe(false)
    expect(status).toHaveBeenLastCalledWith('ws', 'tasks', '')
    expect(component.row()?.item.id).toBe('tasks')
    user.next({ id: 'other' })
    render()
    expect(component.open()).toBe(false)
    expect(component.row()).toBeNull()
    toggle()
    expect(component.current()?.id).toBe('docs')
    org.next(null)
    render()
    expect(component.open()).toBe(false)
    expect(component.services()).toEqual([])
    expect(host.textContent).not.toContain('XP.MCP.MemberHint')
  })
})
