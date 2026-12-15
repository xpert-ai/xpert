import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { XpertConnectorService, XpertWorkspaceService } from '@cloud/app/@core'
import { ExploreConnectorsComponent } from './connectors.component'

jest.mock('@cloud/app/@core', () => ({
  XpertConnectorService: class {},
  XpertWorkspaceService: class {},
  getErrorMessage: (error: Error) => error.message,
  injectToastr: () => ({ error: jest.fn() }),
  resolveI18nText: (text: string) => text
}))

describe('Explore connectors', () => {
  const github = { provider: 'github', label: 'GitHub', description: 'Repositories', authMethods: [] }
  const mail = { provider: 'mail', label: 'Mail', description: 'Messages', authMethods: [] }
  const service = { scopedDefinitions: jest.fn(), listBindings: jest.fn(), bindingAuthorizationStatus: jest.fn() }
  beforeEach(async () => {
    jest.clearAllMocks()
    service.scopedDefinitions.mockReturnValue(of([github, mail]))
    service.listBindings.mockReturnValue(of([{ id: 'active', provider: 'mail', status: 'active' }]))
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ExploreConnectorsComponent],
      providers: [
        { provide: XpertConnectorService, useValue: service },
        {
          provide: XpertWorkspaceService,
          useValue: { canManage: (workspace: { id: string }) => workspace.id === 'one' }
        }
      ]
    }).compileComponents()
  })
  async function setup(id = 'one') {
    const fixture = TestBed.createComponent(ExploreConnectorsComponent)
    const settle = async () => {
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
    }
    fixture.componentRef.setInput('workspace', { id, name: 'Team' })
    await settle()
    return { fixture, host: fixture.nativeElement as HTMLElement, page: fixture.componentInstance, settle }
  }
  it('uses the Explore list, filters in place and opens details without starting authorization', async () => {
    const { fixture, host, page, settle } = await setup()
    expect(service.scopedDefinitions).toHaveBeenCalledWith('workspace', 'one')
    expect(service.listBindings).toHaveBeenCalledWith('workspace', 'one')
    expect(host.querySelectorAll('xp-explore-resource-list li')).toHaveLength(2)
    expect(page.rows().map((row) => row.action)).toEqual(['XP.Xpert.ConnectorConnect', 'XP.Explore.Directory.Details'])
    expect(page.rows()[1].status?.label).toBe('XP.Xpert.ConnectorStatusConnected')
    fixture.componentRef.setInput('search', 'repo')
    await settle()
    expect(page.rows().map((row) => row.title)).toEqual(['GitHub'])
    expect(service.listBindings).toHaveBeenCalledTimes(1)
    host.querySelector<HTMLButtonElement>('li button')!.click()
    await settle()
    expect(document.querySelector('[data-connector-dialog]')?.textContent).toContain('GitHub')
    page.catalog()!.closeConnectorDialog()
    fixture.componentRef.setInput('search', 'absent')
    await settle()
    expect(host.textContent).toContain('XP.Xpert.NoMatchingConnectors')
    const clear = jest.fn()
    page.clearSearch.subscribe(clear)
    host.querySelector<HTMLButtonElement>('div[role=status] button')!.click()
    expect(clear).toHaveBeenCalled()
  })
  it('keeps read-only viewers in details mode', async () => {
    const { page, settle } = await setup('two')
    expect(page.rows().every((row) => row.action === 'XP.Explore.Directory.Details')).toBe(true)
    page.rows()[0].run()
    await settle()
    expect(document.querySelector('[data-connector-action=connect]')).toBeNull()
    expect(document.querySelector('[data-connector-dialog]')?.textContent).toContain('XP.Xpert.ConnectorsReadonly')
  })
  it('clears stale results when changing workspaces and ignores the previous response', async () => {
    const late = new Subject<(typeof github)[]>()
    service.scopedDefinitions.mockReturnValueOnce(late)
    const { fixture, page, settle } = await setup()
    service.scopedDefinitions.mockReturnValueOnce(of([mail]))
    fixture.componentRef.setInput('workspace', { id: 'two', name: 'Other' })
    await settle()
    late.next([github])
    await settle()
    expect(page.rows().map((row) => row.title)).toEqual(['Mail'])
    expect(page.catalog()!.canManageWorkspace()).toBe(false)
  })
  it('updates pending bindings scoped by the current workspace without a legacy workspaceId', async () => {
    const binding = {
      id: 'pending',
      provider: 'github',
      status: 'pending',
      scopeType: 'workspace',
      scope: { type: 'workspace', workspaceId: 'one' }
    }
    service.listBindings.mockReturnValueOnce(of([binding]))
    service.bindingAuthorizationStatus.mockReturnValueOnce(of({ connector: { ...binding, status: 'active' } }))
    service.listBindings.mockReturnValueOnce(of([{ ...binding, status: 'active' }]))
    const { page } = await setup()
    expect(service.bindingAuthorizationStatus).toHaveBeenCalledWith('pending')
    expect(page.rows()[0].status?.label).toBe('XP.Xpert.ConnectorStatusConnected')
  })

  it('shows a retry when loading fails', async () => {
    service.listBindings.mockReturnValueOnce(throwError(() => new Error('Offline')))
    const { host, settle } = await setup()
    expect(host.querySelector('[role=alert]')?.textContent).toContain('Offline')
    host.querySelector<HTMLButtonElement>('[role=alert] button')!.click()
    await settle()
    expect(host.querySelectorAll('li')).toHaveLength(2)
  })
})
