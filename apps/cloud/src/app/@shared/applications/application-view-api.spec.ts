import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { ViewExtensionRouteService } from '@cloud/app/@core/services/view-extension-route.service'
import { API_PREFIX } from '@cloud/app/@core/state'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { ApplicationViewApi } from './application-view-api'

describe('Application view transport', () => {
  const runtime = { markRequired: jest.fn() }
  let api: ApplicationViewApi, http: HttpTestingController
  const base = API_PREFIX + '/organization/application-views/our-org/setup/'
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        ApplicationViewApi,
        { provide: PluginRuntimeRestartService, useValue: runtime },
        { provide: ViewExtensionRouteService, useValue: {} }
      ]
    })
    http = TestBed.inject(HttpTestingController)
    api = TestBed.inject(ApplicationViewApi)
  })
  afterEach(() => {
    http.verify()
    TestBed.resetTestingModule()
  })
  it('fetches the manifest, isolated document and directory from the same scoped provider', async () => {
    const manifest = firstValueFrom(api.manifest('our-org'))
    const key = 'platform.application-management__setup'
    http.expectOne(base + 'manifest').flush({ key })
    expect((await manifest).key).toBe(key)
    const entry = firstValueFrom(api.getRemoteComponentEntry('organization', 'our-org'))
    http.expectOne(base + 'entry').flush({ key, html: '<main>test</main>' })
    expect(await entry).toBe('<main>test</main>')
    const data = firstValueFrom(api.getViewData('organization', 'our-org'))
    http.expectOne(base + 'data').flush({ items: [], summary: { progress: { revision: 1 } } })
    expect(await data).toMatchObject({ summary: { progress: { revision: 1 } } })
  })
  it('routes discover views and their iframe requests to the discover controller', async () => {
    const discoverBase = API_PREFIX + '/organization/application-views/our-org/discover/'
    const manifest = firstValueFrom(api.manifest('our-org', 'discover'))
    http.expectOne(discoverBase + 'manifest').flush({ key: 'platform.application-management__discover' })
    expect((await manifest).key).toBe('platform.application-management__discover')

    const entry = firstValueFrom(
      api.getRemoteComponentEntry('organization', 'our-org', 'platform.application-management__discover')
    )
    http.expectOne(discoverBase + 'entry').flush({ html: '<main>discover</main>' })
    expect(await entry).toBe('<main>discover</main>')

    const data = firstValueFrom(api.getViewData('organization', 'our-org', 'platform.application-management__discover'))
    http.expectOne(discoverBase + 'data').flush({ items: [] })
    expect(await data).toEqual({ items: [] })

    const action = firstValueFrom(
      api.executeAction('organization', 'our-org', 'platform.application-management__discover', 'overview', {
        input: { pluginName: 'pkg', appName: 'demo', installationScope: 'organization' }
      })
    )
    const post = http.expectOne({ url: discoverBase + 'action', method: 'POST' })
    expect(post.request.body).toEqual({
      actionKey: 'overview',
      input: { pluginName: 'pkg', appName: 'demo', installationScope: 'organization' }
    })
    post.flush({ success: true })
    expect(await action).toEqual({ success: true })
  })
  it.each([
    ['system', '/system/setup/apps/view'],
    ['single', '/plugin-applications/view']
  ])('uses a fixed controller for %s even with an unrelated view key', async (mode, path) => {
    const url = API_PREFIX + path
    const manifest = firstValueFrom(api.manifest('org', mode))
    http.expectOne(url + '/manifest').flush({ key: mode })
    expect((await manifest).key).toBe(mode)
    const detail = firstValueFrom(api.executeAction(mode, 'org', 'setup', 'detail', { input: { appName: 'demo' } }))
    const post = http.expectOne(url + '/action')
    expect(post.request.body).toEqual({ actionKey: 'detail', input: { appName: 'demo' } })
    post.flush({ success: true })
    expect((await detail).success).toBe(true)
  })
  it('tracks a confirmed system installation that needs a manual restart', async () => {
    const result = firstValueFrom(
      api.executeAction('system', 'org', 'system', 'ensure-plugin', { input: { pluginName: 'demo' } })
    )
    http
      .expectOne(API_PREFIX + '/system/setup/apps/view/action')
      .flush({ success: true, data: { success: true, restartRequired: true } })
    await result
    expect(runtime.markRequired).toHaveBeenCalledWith('demo')
  })
  it('never replays a stale write and surfaces revision conflicts', async () => {
    const input = { revision: 1 }
    const result = firstValueFrom(api.executeAction('organization', 'our-org', 'untrusted', 'complete', { input }))
    const post = http.expectOne({ url: base + 'action', method: 'POST' })
    expect(post.request.body).toEqual({ actionKey: 'complete', input })
    post.flush({}, { status: 409, statusText: 'Conflict' })
    await expect(result).rejects.toThrow('conflict')
  })
})
