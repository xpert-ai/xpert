import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { PluginApplicationInitializeInput, PluginApplicationStatusSummary } from '@xpert-ai/contracts'
import { NGXLogger } from 'ngx-logger'
import { BehaviorSubject, Subscription } from 'rxjs'
import { Store } from '../state/store.service'
import { IUser, IXpertWorkspace, OrderTypeEnum } from '../types'
import { PLUGIN_APPLICATION_API, PluginApplicationService } from './plugin-application.service'
import { XpertWorkspaceService } from './xpert-workspace.service'
import { XpertAPIService } from './xpert.service'

describe('PluginApplicationService initialization refresh', () => {
  const input: PluginApplicationInitializeInput = {
    pluginName: '@xpert-ai/plugin-bom-lifecycle',
    appName: 'bom-lifecycle',
    operationId: 'operation-1'
  }
  const ready: PluginApplicationStatusSummary = {
    appId: `${input.pluginName}:${input.appName}`,
    status: 'ready',
    workspaceId: 'bom-workspace',
    xpertId: 'bom-assistant',
    assistantSlug: 'bom-assistant'
  }
  let service: PluginApplicationService
  let workspaces: XpertWorkspaceService
  let workspaceRefresh: jest.SpyInstance
  let http: HttpTestingController
  let subscriptions: Subscription[]
  let xpertAPI: { refresh: jest.Mock }

  beforeEach(() => {
    subscriptions = []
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
    subscriptions.forEach((subscription) => subscription.unsubscribe())
    http.verify()
    jest.restoreAllMocks()
  })

  it('loads only the current organization’s role grants and pages through human and group candidates', () => {
    const result = jest.fn()
    const user = { id: 'u1', firstName: 'Review', email: 'review@example.invalid' }
    const group = { id: 'g1', name: 'Finance reviewers' }
    service.roleSharing(input).subscribe(result)
    const state = http.expectOne((req) => req.url === '/api/plugin-applications/role-sharing')
    expect(state.request.method).toBe('GET')
    expect(state.request.params.get('installationScope')).toBe('organization')
    expect(state.request.params.get('pluginName')).toBe(input.pluginName)
    expect(state.request.params.get('appName')).toBe(input.appName)
    state.flush({
      canManage: true,
      canUseGroups: true,
      rows: { key: { users: [user], groups: [group], revision: 'v1' } }
    })
    const users = [{ value: user.id, label: 'Review · review@example.invalid' }]
    const groups = [{ value: group.id, label: group.name }]
    expect(result).toHaveBeenCalledWith({
      canManage: true,
      canUseGroups: true,
      rows: { key: { users, groups, revision: 'v1' } }
    })
    for (const kind of ['users', 'groups'] as const) {
      service.roleSharingCandidates(input, kind, 'review', 30).subscribe(result)
      const request = http.expectOne((req) => req.url === '/api/plugin-applications/role-sharing/' + kind)
      expect(request.request.params.get('installationScope')).toBe('organization')
      expect(request.request.params.get('skip')).toBe('30')
      expect(request.request.params.get('search')).toBe('review')
      request.flush({ items: kind === 'users' ? [user] : [group], total: 31 })
      expect(result).toHaveBeenLastCalledWith({ items: kind === 'users' ? users : groups, total: 31 })
    }
  })

  it('sends the access delta with initialization and refreshes available Assistants only on success', () => {
    const sharing = { 'assistant:primary': { userIds: ['reviewer'], groupIds: ['finance'], revision: null } }
    service.initialize(input, sharing).subscribe()
    const request = http.expectOne({ method: 'POST', url: '/api/plugin-applications/initialize-with-sharing' })
    expect(request.request.body).toEqual({ initialization: input, sharing })
    expect(xpertAPI.refresh).not.toHaveBeenCalled()
    request.flush(ready)
    expect(workspaceRefresh).toHaveBeenCalledTimes(1)
    expect(xpertAPI.refresh).toHaveBeenCalledTimes(1)
  })

  it('loads lightweight directory cards and the separate marketplace projection without fetching full catalogs', () => {
    service.getCards().subscribe()
    service.getMarketplaceApplications().subscribe()
    http.expectOne({ method: 'GET', url: '/api/plugin-applications/catalog/cards' }).flush([])
    http.expectOne({ method: 'GET', url: '/api/plugin/marketplace/applications/catalog' }).flush({ items: [] })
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

  function listRequest() {
    return http.expectOne((request) => request.url === '/api/xpert-workspace/my')
  }

  it('invalidates cached workspace lists and notifies the Assistant sidebar after initialization is ready', () => {
    const sidebar = jest.fn()
    const workspacePage = jest.fn()
    const options = { order: { updatedAt: OrderTypeEnum.DESC } }
    subscriptions.push(workspaces.getAllMy(options, { purpose: 'authoring' }).subscribe(sidebar))
    subscriptions.push(workspaces.getAllMy(options, { purpose: 'authoring' }).subscribe(workspacePage))
    listRequest().flush({ items: [] })

    const initialized = jest.fn()
    service.initialize(input).subscribe(initialized)
    const request = http.expectOne('/api/plugin-applications/initialize')
    expect(request.request.method).toBe('POST')
    expect(request.request.body).toEqual(input)
    expect(workspaceRefresh).not.toHaveBeenCalled()
    expect(xpertAPI.refresh).not.toHaveBeenCalled()

    request.flush(ready)

    const items: IXpertWorkspace[] = [{ id: 'bom-workspace', name: 'BOM workspace', ownerId: 'user-1' }]
    listRequest().flush({ items })
    expect(sidebar).toHaveBeenLastCalledWith({ items })
    expect(workspacePage).toHaveBeenLastCalledWith({ items })
    expect(workspaceRefresh).toHaveBeenCalledTimes(1)
    expect(xpertAPI.refresh).toHaveBeenCalledTimes(1)
    expect(initialized).toHaveBeenCalledWith(ready)
  })

  it.each<PluginApplicationStatusSummary['status']>(['initializing', 'failed', 'degraded'])(
    'does not refresh resource lists while initialization reports %s',
    (status) => {
      const initialized = jest.fn()
      service.initialize(input).subscribe(initialized)
      const result: PluginApplicationStatusSummary = { appId: ready.appId, status }
      http.expectOne('/api/plugin-applications/initialize').flush(result)

      expect(initialized).toHaveBeenCalledWith(result)
      expect(workspaceRefresh).not.toHaveBeenCalled()
      expect(xpertAPI.refresh).not.toHaveBeenCalled()
    }
  )

  it('preserves initialization errors without refreshing resource lists', () => {
    const failed = jest.fn()
    service.initialize(input).subscribe({ error: failed })
    http
      .expectOne('/api/plugin-applications/initialize')
      .flush({ message: 'Initialization failed' }, { status: 500, statusText: 'Server error' })

    expect(failed).toHaveBeenCalledTimes(1)
    expect(workspaceRefresh).not.toHaveBeenCalled()
    expect(xpertAPI.refresh).not.toHaveBeenCalled()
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

  it('keeps shared configuration and initialization on the guarded onboarding API', () => {
    const input = { pluginName: 'fixture', appName: 'app', installationScope: 'organization' as const }
    service.prepare(input).subscribe()
    const prepare = http.expectOne('/api/system/setup/apps/prepare')
    expect(prepare.request.body).toEqual(input)
    prepare.flush({ status: 'configuring' })
    service.organizationSettings(input).subscribe()
    http
      .expectOne(
        (request) =>
          request.url === '/api/system/setup/apps/organization-settings' &&
          request.params.get('installationScope') === 'organization'
      )
      .flush({})
    service.initialize({ ...input, operationId: 'operation' }).subscribe()
    const initialize = http.expectOne('/api/system/setup/apps/initialize')
    expect(initialize.request.body.installationScope).toBe('organization')
    initialize.flush({ status: 'ready' })
  })
})
