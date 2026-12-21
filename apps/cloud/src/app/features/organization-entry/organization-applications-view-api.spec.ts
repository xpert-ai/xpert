import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { ViewExtensionRouteService } from '@cloud/app/@core/services/view-extension-route.service'
import { API_PREFIX } from '@cloud/app/@core/state'
import { OrganizationApplicationsViewApi } from './organization-applications-view-api'

describe('Organization application view transport', () => {
  let api: OrganizationApplicationsViewApi, http: HttpTestingController
  const base = API_PREFIX + '/organization/application-views/our-org/setup/'
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        OrganizationApplicationsViewApi,
        { provide: ViewExtensionRouteService, useValue: {} }
      ]
    })
    http = TestBed.inject(HttpTestingController)
    api = TestBed.inject(OrganizationApplicationsViewApi)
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
  it('never replays a stale write and surfaces revision conflicts', async () => {
    const input = { revision: 1 }
    const result = firstValueFrom(api.executeAction('organization', 'our-org', 'untrusted', 'complete', { input }))
    const post = http.expectOne({ url: base + 'action', method: 'POST' })
    expect(post.request.body).toEqual({ actionKey: 'complete', input })
    post.flush({}, { status: 409, statusText: 'Conflict' })
    await expect(result).rejects.toThrow('conflict')
  })
})
