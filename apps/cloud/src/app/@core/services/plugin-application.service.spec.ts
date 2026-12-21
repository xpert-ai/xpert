import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { PluginApplicationSetupInput } from '@xpert-ai/contracts'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject } from 'rxjs'
import { Store } from '../state/store.service'
import { IUser } from '../types'
import { PLUGIN_APPLICATION_API, PluginApplicationService } from './plugin-application.service'
import { XpertWorkspaceService } from './xpert-workspace.service'
import { XpertAPIService } from './xpert.service'

describe('PluginApplicationService initialization refresh', () => {
  const input: PluginApplicationSetupInput = {
    pluginName: '@xpert-ai/plugin-bom-lifecycle',
    appName: 'bom-lifecycle'
  }
  let service: PluginApplicationService
  let workspaces: XpertWorkspaceService
  let workspaceRefresh: jest.SpyInstance
  let http: HttpTestingController
  let xpertAPI: { refresh: jest.Mock }

  beforeEach(() => {
    xpertAPI = { refresh: jest.fn() }
    const user = new BehaviorSubject<Partial<IUser> | null>({ id: 'user-1' })
    const organization = new BehaviorSubject<string | null>('org-1')
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        { provide: NGXLogger, useValue: {} },
        { provide: Store, useValue: { user$: user, selectOrganizationId: () => organization } },
        { provide: XpertAPIService, useValue: xpertAPI }
      ]
    })
    service = TestBed.inject(PluginApplicationService)
    workspaces = TestBed.inject(XpertWorkspaceService)
    workspaceRefresh = jest.spyOn(workspaces, 'refresh')
    http = TestBed.inject(HttpTestingController)
  })

  afterEach(() => {
    http.verify()
    jest.restoreAllMocks()
  })

  it('loads lightweight directory cards and the separate marketplace projection without fetching full catalogs', () => {
    service.getCards().subscribe()
    service.getMarketplaceApplications().subscribe()
    http.expectOne({ method: 'GET', url: '/api/plugin-applications/catalog/cards' }).flush([])
    http.expectOne({ method: 'GET', url: '/api/plugin/marketplace/applications/catalog' }).flush({ items: [] })
    expect(workspaceRefresh).not.toHaveBeenCalled()
  })

  it('installs a marketplace package only on its dedicated controller', () => {
    service.ensureMarketplacePlugin('pkg', 'mail').subscribe()
    const request = http.expectOne({ method: 'POST', url: '/api/plugin/marketplace/applications/ensure-plugin' })
    expect(request.request.body).toEqual({ pluginName: 'pkg', appName: 'mail', installationScope: 'organization' })
    request.flush({ success: true })
    expect(workspaceRefresh).not.toHaveBeenCalled()
  })

  it('fetches the cover for one contribution using both its package and app name', () => {
    const images = jest.fn()
    service.getCardImages(input.pluginName, input.appName).subscribe(images)
    const req = http.expectOne(
      (request) => request.method === 'GET' && request.url === '/api/plugin-applications/catalog/images'
    )
    expect(req.request.params.get('pluginName')).toBe(input.pluginName)
    expect(req.request.params.get('appName')).toBe(input.appName)
    const result = { cover: '/screenshots/first.webp', icon: null }
    req.flush(result)
    expect(images).toHaveBeenCalledWith(result)
  })

  it('refreshes workspace and assistant caches when the view reports changes', () => {
    service.refreshResources()
    expect(workspaceRefresh).toHaveBeenCalledTimes(1)
    expect(xpertAPI.refresh).toHaveBeenCalledTimes(1)
  })

  it('prepares configuration without announcing an enabled Assistant or refreshing resource lists', () => {
    const identity = { pluginName: input.pluginName, appName: input.appName }
    service.prepare(identity).subscribe()
    const request = http.expectOne('/api/plugin-applications/prepare')
    expect(request.request.body).toEqual(identity)
    request.flush({ status: 'configuring', workspaceId: 'prepared' })
    expect(workspaceRefresh).not.toHaveBeenCalled()
    expect(xpertAPI.refresh).not.toHaveBeenCalled()
    service.bindToolset({ ...identity, key: 'images', toolsetId: 'saved' }).subscribe()
    http.expectOne('/api/plugin-applications/bind-toolset').flush({ status: 'configuring' })
    expect(xpertAPI.refresh).not.toHaveBeenCalled()
  })
})

describe('PluginApplicationService onboarding endpoint', () => {
  let http: HttpTestingController
  let service: PluginApplicationService
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        PluginApplicationService,
        { provide: PLUGIN_APPLICATION_API, useValue: '/api/system/setup/apps' },
        { provide: XpertWorkspaceService, useValue: { refresh: jest.fn() } },
        { provide: XpertAPIService, useValue: { refresh: jest.fn() } }
      ]
    })
    http = TestBed.inject(HttpTestingController)
    service = TestBed.inject(PluginApplicationService)
  })
  afterEach(() => http.verify())

  it('uses one organization catalog request and never queries the personal catalog', () => {
    service.getCatalog('organization').subscribe()
    http.expectOne('/api/system/setup/apps/catalog?installationScope=organization').flush([])
  })

  it('keeps credential preparation on the guarded onboarding API', () => {
    const input = { pluginName: 'fixture', appName: 'app', installationScope: 'organization' as const }
    service.prepare(input).subscribe()
    const prepare = http.expectOne('/api/system/setup/apps/prepare')
    expect(prepare.request.body).toEqual(input)
    prepare.flush({ status: 'configuring' })
  })
})
