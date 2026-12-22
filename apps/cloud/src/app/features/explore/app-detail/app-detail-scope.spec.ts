import { Dialog } from '@angular/cdk/dialog'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginApplicationService } from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationDetailComponent } from './app-detail.component'
const mockToastr = { error: jest.fn() }
jest.mock('@cloud/app/@core', () => ({
  injectToastr: () => mockToastr,
  getErrorMessage: (error: Error) => error.message
}))
jest.mock('@cloud/app/@core/state', () => ({
  injectPluginAPI: () => ({ getPluginComponents: () => of({ items: [] }) })
}))
jest.mock('@cloud/app/@core/services/application-scope.service', () => ({ ApplicationScopeService: class {} }))
jest.mock('@cloud/app/@core/services/plugin-application.service', () => ({ PluginApplicationService: class {} }))
jest.mock('@cloud/app/@shared/applications/application-management-host.component', () => ({
  ApplicationManagementHostComponent: class {}
}))
jest.mock('@cloud/app/@shared/applications/app-notifications.component', () => ({
  AppNotificationsComponent: class {}
}))
jest.mock('@cloud/app/@shared/applications/app-connectors.component', () => ({
  ApplicationConnectorsComponent: class {}
}))
jest.mock('@cloud/app/@shared/avatar', () => ({ IconComponent: class {} }))
jest.mock('../../setting/plugins/marketplace/marketplace-mcp-provider.component', () => ({
  PluginMarketplaceMcpProviderComponent: class {}
}))
jest.mock('@cloud/app/@shared/applications/application-detail-host.component', () => ({
  ApplicationDetailHostComponent: class {}
}))
jest.mock('../explore-scope.component', () => ({ ExploreScopeComponent: class {} }))
const detail = {
  application: {
    id: 'plugin:app',
    pluginName: 'plugin',
    appName: 'app',
    scope: 'organization',
    config: { scope: 'organization' }
  },
  status: { status: 'not_installed', initializationAccess: 'allowed' },
  preflight: { canInitialize: true }
}
const tenant = { ...detail, preflight: { reason: 'organization_scope_required' } }
describe('Marketplace detail and shared application host', () => {
  const scope = { isTenant: signal(false), key: signal('one'), organizationName: signal('North'), choose: jest.fn() }
  const dialog = { open: jest.fn() }
  const api = { teamEntry: jest.fn(), getDetail: jest.fn(), managementDetail: jest.fn(), refreshResources: jest.fn() }
  const router = { navigate: jest.fn() }
  const render = async (setup = false, installationScope?: string) => {
    TestBed.configureTestingModule({
      imports: [ApplicationDetailComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              queryParamMap: convertToParamMap({
                plugin: 'plugin',
                installationScope,
                ...(setup ? { setup: '1' } : {})
              }),
              paramMap: convertToParamMap({ appName: 'app' })
            }
          }
        },
        { provide: Router, useValue: router },
        { provide: Dialog, useValue: dialog },
        { provide: ApplicationScopeService, useValue: scope },
        { provide: PluginApplicationService, useValue: api },
        { provide: TranslateService, useValue: { instant: (key: string) => key } }
      ]
    }).overrideComponent(ApplicationDetailComponent, { set: { imports: [], template: '' } })
    const fixture = TestBed.createComponent(ApplicationDetailComponent)
    const settle = async () => {
      fixture.detectChanges()
      // Let the team lookup and the chained detail and management promises settle.
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      fixture.detectChanges()
      await fixture.whenStable()
    }
    await settle()
    return { fixture, view: fixture.componentInstance, settle }
  }
  beforeEach(() => {
    jest.clearAllMocks()
    api.teamEntry.mockReset().mockReturnValue(of({ installed: false }))
    api.getDetail.mockReset().mockReturnValue(of(detail))
    api.managementDetail.mockReset().mockReturnValue(of({ state: 'new', canReset: false }))
    scope.key.set('one')
  })
  afterEach(() => {
    jest.restoreAllMocks()
    TestBed.resetTestingModule()
  })

  it('uses the team dialog without fetching privileged details for an installed organization app', async () => {
    api.teamEntry.mockReturnValueOnce(of({ installed: true }))
    const { view } = await render(false, 'organization')
    expect(view.team()).toEqual({ pluginName: 'plugin', appName: 'app', installationScope: 'organization' })
    expect(api.getDetail).not.toHaveBeenCalled()
    expect(api.managementDetail).not.toHaveBeenCalled()
    expect(view.setupOpen()).toBe(false)
  })

  it('protects team edits during navigation and unload and avoids a second prompt on confirmed close', async () => {
    api.teamEntry.mockReturnValueOnce(of({ installed: true }))
    const { view } = await render(false, 'organization')
    const confirm = jest.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect(view.canLeave()).toBe(true)
    view.dialogEdits = { dirty: true, saving: false }
    expect(view.canLeave()).toBe(false)
    expect(view.canLeave()).toBe(true)
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    view.dialogEdits = { dirty: true, saving: true }
    expect(view.canLeave()).toBe(false)
    view.closeTeam()
    expect(view.canLeave()).toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
  })
  it('directs setup links to a single app and clears the query parameter on finish', async () => {
    const { view } = await render(true)
    expect(view.setupOpen()).toBe(true)
    expect(view.applicationInput()).toEqual({ pluginName: 'plugin', appName: 'app', installationScope: 'organization' })
    await view.closeSetup(true)
    expect(api.refreshResources).toHaveBeenCalledTimes(1)
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { setup: null, installationScope: 'organization' }, replaceUrl: true })
    )
    expect(view.setupOpen()).toBe(false)
  })
  it('opens the installed organization configuration even when the app also supports personal installation', async () => {
    api.getDetail.mockReturnValue(
      of({
        ...detail,
        application: { ...detail.application, config: { scope: ['organization', 'personal'] } },
        status: { ...detail.status, status: 'ready' }
      })
    )
    const { view } = await render(true, 'organization')
    expect(api.getDetail).toHaveBeenCalledWith('plugin', 'app', 'organization')
    expect(view.setupOpen()).toBe(true)
    expect(view.settingsOnly()).toBe(false)
    expect(view.applicationInput().installationScope).toBe('organization')
  })
  it('returns to the existing update action without submitting a reset or starting an upgrade', async () => {
    api.getDetail.mockReturnValueOnce(of({ ...detail, canUpdate: true, status: { ...detail.status, status: 'ready' } }))
    api.managementDetail.mockReturnValueOnce(of({ state: 'bound', canReset: true }))
    const closed = new Subject<string>()
    dialog.open.mockReturnValue({ closed, close: jest.fn() })
    const { view } = await render(false, 'organization')
    const focusUpdate = jest.fn()
    view.previewReset('Orders')
    expect(dialog.open.mock.calls[0][1].data.canUpdate).toBe(true)
    Object.defineProperty(view, 'detailHost', { value: () => ({ focusUpdate }) })
    closed.next('upgrade')
    expect(focusUpdate).toHaveBeenCalledTimes(1)
    expect(api.refreshResources).not.toHaveBeenCalled()
    expect(api.getDetail).toHaveBeenCalledTimes(1)
  })

  it.each(['archived', 'deleted'])('refreshes resources and status after a %s reset', async (outcome) => {
    api.getDetail.mockReturnValueOnce(of({ ...detail, status: { ...detail.status, status: 'ready' } }))
    api.managementDetail
      .mockReturnValueOnce(of({ state: 'bound', canReset: true }))
      .mockReturnValueOnce(of({ state: 'new', canReset: false }))
    const closed = new Subject<string>()
    dialog.open.mockReturnValue({ closed, close: jest.fn() })
    const { view, settle } = await render(false, 'organization')
    view.previewReset('Orders')
    expect(dialog.open.mock.calls[0][1].data).toMatchObject({
      name: 'Orders',
      organization: 'North',
      target: { pluginName: 'plugin', appName: 'app', installationScope: 'organization' }
    })
    closed.next(outcome)
    await settle()
    expect(api.refreshResources).toHaveBeenCalledTimes(1)
    expect(api.getDetail).toHaveBeenCalledTimes(2)
    expect(view.outcome()).toBe(outcome)
    expect(view.status()).toBe('not_installed')
    expect(view.setupOpen()).toBe(false)
  })
  it('honors explicit scope in management links without implicitly starting setup', async () => {
    api.getDetail.mockReturnValue(
      of({ ...detail, application: { ...detail.application, config: { scope: ['personal', 'organization'] } } })
    )
    const { view } = await render(false, 'organization')
    expect(api.getDetail).toHaveBeenCalledTimes(1)
    expect(api.managementDetail).toHaveBeenCalledWith({
      pluginName: 'plugin',
      appName: 'app',
      installationScope: 'organization'
    })
    expect(view.setupOpen()).toBe(false)
  })

  it.each(['archived', 'removed', 'busy', 'conflict'])(
    'prevents a deep link from preparing an installation in state %s',
    async (state) => {
      api.managementDetail.mockReturnValue(of({ state, canReset: false }))
      const { view } = await render(true, 'organization')
      expect(view.setupOpen()).toBe(false)
    }
  )

  it('drops management information that arrives after an organization switch', async () => {
    const late = new Subject()
    api.managementDetail.mockReturnValueOnce(late)
    const { view, settle } = await render(false, 'organization')
    scope.key.set('other')
    await settle()
    late.next({ state: 'bound', canReset: true })
    await settle()
    expect(view.management()).toEqual({ state: 'new', canReset: false })
  })

  it('ignores tenant scope in setup links', async () => {
    await render(true, 'tenant')
    expect(api.getDetail).toHaveBeenCalledWith('plugin', 'app', undefined)
  })
  it('keeps a settings edit separate from the install link and skips refresh on cancellation', async () => {
    const { view } = await render()
    await view.showSetup(true)
    expect(view.settingsOnly()).toBe(true)
    await view.closeSetup(false)
    expect(api.refreshResources).not.toHaveBeenCalled()
    expect(router.navigate).not.toHaveBeenCalled()
  })
  it('prefers personal scope for a dual-scope application and closes the old editor on a scope change', async () => {
    const config = { scope: ['organization', 'personal'] }
    const dual = { ...detail, application: { ...detail.application, config } }
    api.getDetail
      .mockReturnValueOnce(of(dual))
      .mockReturnValueOnce(of({ ...dual, application: { ...dual.application, scope: 'personal' } }))
    const { view, settle } = await render()
    await settle()
    expect(api.getDetail).toHaveBeenCalledWith('plugin', 'app', 'personal')
    await view.primaryAction()
    expect(view.setupOpen()).toBe(true)
    view.selectInstallationScope('organization')
    await settle()
    expect(view.setupOpen()).toBe(false)
    expect(api.getDetail).toHaveBeenLastCalledWith('plugin', 'app', 'organization')
  })
  it('ignores a late reply when switching organizations', async () => {
    const pending = new Subject()
    api.getDetail.mockReturnValueOnce(pending)
    const { view, settle } = await render()
    scope.key.set('two')
    await settle()
    pending.next(tenant)
    await settle()
    expect(view.detail()).toEqual(detail)
  })
  it('does not open setup when organization selection is cancelled', async () => {
    api.getDetail.mockReturnValueOnce(of(tenant))
    scope.choose.mockResolvedValueOnce(false)
    const { view } = await render(true)
    expect(scope.choose).toHaveBeenCalledWith(true)
    expect(view.setupOpen()).toBe(false)
  })
  it('rechecks access after choosing an organization', async () => {
    api.getDetail.mockReturnValueOnce(of(tenant))
    scope.choose.mockResolvedValueOnce(true)
    const { view, settle } = await render(true)
    await settle()
    expect(view.detail()).toEqual(detail)
    expect(view.setupOpen()).toBe(true)
  })
  it('opens the existing assistant for a ready app', async () => {
    api.getDetail.mockReturnValueOnce(of({ ...detail, status: { status: 'ready', assistantSlug: 'agent' } }))
    const { view } = await render()
    await view.primaryAction()
    expect(router.navigate).toHaveBeenCalledWith(['/chat/x', 'agent', 'c'])
    expect(view.setupOpen()).toBe(false)
  })
  it('does not start a setup on a failed detail request', async () => {
    api.getDetail.mockReturnValueOnce(throwError(() => new Error('Unavailable')))
    const { view } = await render(true)
    expect(view.setupOpen()).toBe(false)
    expect(mockToastr.error).toHaveBeenCalledWith('Unavailable')
  })
})
