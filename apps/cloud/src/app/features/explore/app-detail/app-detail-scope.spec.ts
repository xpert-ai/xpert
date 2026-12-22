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
  const scope = { key: signal('one'), choose: jest.fn() }
  const api = { getDetail: jest.fn(), refreshResources: jest.fn() }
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
        { provide: ApplicationScopeService, useValue: scope },
        { provide: PluginApplicationService, useValue: api },
        { provide: TranslateService, useValue: { instant: (key: string) => key } }
      ]
    }).overrideComponent(ApplicationDetailComponent, { set: { imports: [], template: '' } })
    const fixture = TestBed.createComponent(ApplicationDetailComponent)
    const settle = async () => {
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
      await fixture.whenStable()
    }
    await settle()
    return { fixture, view: fixture.componentInstance, settle }
  }
  beforeEach(() => {
    jest.clearAllMocks()
    api.getDetail.mockReset().mockReturnValue(of(detail))
    scope.key.set('one')
  })
  afterEach(() => TestBed.resetTestingModule())
  it('directs setup links to a single app and clears the query parameter on finish', async () => {
    const { view } = await render(true)
    expect(view.setupOpen()).toBe(true)
    expect(view.applicationInput()).toEqual({ pluginName: 'plugin', appName: 'app', installationScope: 'organization' })
    await view.closeSetup(true)
    expect(api.refreshResources).toHaveBeenCalledTimes(1)
    expect(router.navigate).toHaveBeenCalledWith(
      [],
      expect.objectContaining({ queryParams: { setup: null, installationScope: null }, replaceUrl: true })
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
