import { HttpClient } from '@angular/common/http'
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { ViewExtensionApiService } from './view-extension-api.service'
import { GroupWorkbenchApiService } from './group-workbench-api.service'
import { fakeAsync, flushMicrotasks, tick, TestBed } from '@angular/core/testing'
import { firstValueFrom } from 'rxjs'
import { PublicProjectSessionService } from './public-project-session.service'

describe('public project request scope', () => {
  const projectId = '00000000-0000-4000-8000-000000000001'
  const otherId = '00000000-0000-4000-8000-000000000002'
  const api = 'http://localhost:3000/api'
  const host = api + '/view-hosts/project/' + projectId
  const view = host + '/views/platform.project-tasks__timeline'
  const sessionUrl = api + '/xpert-project/' + projectId + '/session'
  const overviewUrl = api + '/xpert-project/overview?projectId=' + projectId
  let service: PublicProjectSessionService
  let http: HttpTestingController
  let client: HttpClient
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        PublicProjectSessionService,
        ViewExtensionApiService,
        { provide: GroupWorkbenchApiService, useValue: {} },
        {
          provide: HttpClient,
          useFactory: (session: PublicProjectSessionService) => new HttpClient(session),
          deps: [PublicProjectSessionService]
        }
      ]
    })
    http = TestBed.inject(HttpTestingController)
    service = TestBed.inject(PublicProjectSessionService)
    client = TestBed.inject(HttpClient)
  })
  afterEach(() => http.verify())
  async function issue(marker = 'a', allowedActions: string[] = []) {
    const id = firstValueFrom(service.open(projectId))
    const req = http.expectOne(sessionUrl)
    expect(req.request.method).toBe('POST')
    expect(req.request.body).toEqual({})
    expect(req.request.headers.has('Authorization')).toBe(false)
    req.flush({ client_secret: 'cs-x-' + marker.repeat(64) })
    const overview = http.expectOne(overviewUrl)
    expect(overview.request.method).toBe('GET')
    expect(overview.request.headers.keys()).toEqual(['Authorization'])
    expect(overview.request.headers.get('Authorization')).toBe('Bearer cs-x-' + marker.repeat(64))
    overview.flush({
      project: { id: projectId },
      tasks: { total: 2 },
      automations: { total: 0 },
      activities: [],
      allowedActions,
      views: [
        { viewKey: 'platform.project-tasks__timeline', slot: 'task.management', readActions: ['pipeline-list'] },
        { viewKey: 'platform.workspace-files__files', slot: 'project.files', readActions: ['list', 'read', 'download'] }
      ]
    })
    await expect(id).resolves.toMatchObject({ overview: { project: { id: projectId } } })
  }
  it('binds project list and transcript GETs to the granted project without member credentials', async () => {
    const list = '/api/xpert-project/' + projectId + '/conversations'
    const history = list + '/' + otherId + '/messages'
    await issue()
    await expect(firstValueFrom(client.get(list))).rejects.toThrow()
    await issue('b', ['conversation.read'])
    for (const url of [list, history]) {
      const result = firstValueFrom(
        client.get(url, { headers: { Authorization: 'member', 'organization-id': 'other' } })
      )
      const req = http.expectOne('http://localhost:3000' + url)
      expect(req.request.headers.keys()).toEqual(['Authorization'])
      expect(req.request.headers.get('Authorization')).toBe('Bearer cs-x-' + 'b'.repeat(64))
      req.flush({})
      await result
      await expect(firstValueFrom(client.post(url, {}))).rejects.toThrow()
    }
    for (const url of [
      history.replace(projectId, otherId),
      list + '?all',
      history + '?draft=1',
      history + '/edit',
      list + '/../messages',
      'https://example.org' + list,
      list + '/other/messages',
      '/api/ai/threads'
    ]) {
      await expect(firstValueFrom(client.get(url))).rejects.toThrow()
    }
    service.close()
    expect(service.allowedActions()).toEqual([])
    await expect(firstValueFrom(client.get(history))).rejects.toThrow()
  })

  it('accepts the granted slots and operations without a client-side View catalog', async () => {
    const open = firstValueFrom(service.open(projectId))
    http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + 'a'.repeat(64) })
    const views = ['first', 'second', 'third'].map((key) => ({
      slot: 'extra.' + key,
      viewKey: 'example__' + key,
      readActions: ['lookup']
    }))
    http.expectOne(overviewUrl).flush({ project: { id: projectId }, tasks: {}, automations: {}, views })
    await open
    const url = host + '/views/example__third/actions/'
    await expect(firstValueFrom(client.post(url + 'delete', {}))).rejects.toThrow()
    client.post(url + 'lookup', {}).subscribe()
    http.expectOne(url + 'lookup').flush({})
  })

  it.each([{ slot: '../other' }, { viewKey: '../private' }, { readActions: ['read?write=true'] }])(
    'rejects invalid path segments before sending credentials for %j',
    async (invalid) => {
      const open = firstValueFrom(service.open(projectId))
      http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + 'a'.repeat(64) })
      http.expectOne(overviewUrl).flush({
        project: { id: projectId },
        tasks: {},
        automations: {},
        views: [{ slot: 'task.management', viewKey: 'example__tasks', ...invalid }]
      })
      await expect(open).rejects.toThrow()
      expect(service.views()).toEqual([])
    }
  )

  it('rotates the credential in memory and stops renewing when the project closes', fakeAsync(() => {
    const refresh = jest.fn()
    service.start(projectId, refresh)
    for (const [index, marker] of ['a', 'b'].entries()) {
      if (index) tick(9 * 60_000)
      http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + marker.repeat(64) })
      const overview = http.expectOne(overviewUrl)
      expect(overview.request.headers.get('Authorization')).toBe('Bearer cs-x-' + marker.repeat(64))
      overview.flush({
        project: { id: projectId },
        tasks: { total: index },
        automations: { total: 0 },
        activities: [],
        views: [{ slot: 'task.management', viewKey: 'platform.project-tasks__timeline' }]
      })
      flushMicrotasks()
      expect(service.views()).toHaveLength(1)
      client.get(view + '/data').subscribe()
      const request = http.expectOne(view + '/data')
      expect(request.request.headers.get('Authorization')).toBe('Bearer cs-x-' + marker.repeat(64))
      request.flush({})
    }
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith(expect.objectContaining({ taskTotal: 1 }))
    service.close(false)
    tick(10 * 60_000)
    http.expectNone(sessionUrl)
    expect(service.views()).toHaveLength(0)
    expect(service.unavailable()).toBe(false)
  }))

  it('clears permissions when renewal fails without falling back to a member', fakeAsync(() => {
    service.start(projectId)
    http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + 'a'.repeat(64) })
    http.expectOne(overviewUrl).flush({
      project: { id: projectId },
      tasks: { total: 1 },
      automations: { total: 0 },
      activities: [],
      views: [{ slot: 'task.management', viewKey: 'platform.project-tasks__timeline' }]
    })
    flushMicrotasks()
    tick(9 * 60_000)
    http.expectOne(sessionUrl).flush({}, { status: 404, statusText: 'Not found' })
    expect(service.unavailable()).toBe(true)
    expect(service.views()).toHaveLength(0)
    tick(10 * 60_000)
    http.expectNone(sessionUrl)
  }))

  it('rejects another project in the overview and never reuses a member credential', async () => {
    const result = firstValueFrom(service.open(projectId))
    http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + 'a'.repeat(64) })
    http.expectOne(overviewUrl).flush({
      project: { id: otherId },
      views: [{ viewKey: 'platform.project-tasks__timeline', slot: 'task.management' }]
    })
    await expect(result).rejects.toThrow('Project changed')
    await expect(firstValueFrom(client.get(view + '/data'))).rejects.toThrow()
  })
  it('sends only its ephemeral credential and rotates it on renewal', async () => {
    for (const marker of ['a', 'b']) {
      await issue(marker)
      for (const url of [host + '/slots/task.management/views', view + '/remote-component/entry', view + '/data']) {
        client.get(url, { headers: { Authorization: 'member', 'organization-id': 'private' } }).subscribe()
        const req = http.expectOne(url)
        expect(req.request.headers.keys()).toEqual(['Authorization'])
        expect(req.request.headers.get('Authorization')).toEqual('Bearer cs-x-' + marker.repeat(64))
        req.flush({})
      }
    }
  })
  it('scopes a plugin library to manifest discovery, data, entry and named read actions', async () => {
    const viewKey = 'spaces.views__spaces.workspace'
    const root = host + '/views/' + viewKey
    const open = firstValueFrom(service.open(projectId))
    http.expectOne(sessionUrl).flush({ client_secret: 'cs-x-' + 'a'.repeat(64) })
    http.expectOne(overviewUrl).flush({
      project: { id: projectId },
      tasks: {},
      automations: {},
      views: [{ slot: 'project.content', viewKey, readActions: ['folder.list', 'page.read'] }]
    })
    await open
    const api = TestBed.inject(ViewExtensionApiService)
    api.getSlotViews('project', projectId, 'project.content').subscribe()
    http.expectOne(host + '/slots/project.content/views').flush([])
    client.get(root + '/remote-component/entry').subscribe()
    http.expectOne(root + '/remote-component/entry').flush({})
    api.getViewData('project', projectId, viewKey, { parameters: { search: 'report' } }).subscribe()
    const data = http.expectOne((req) => req.url === root + '/data')
    expect(data.request.params.keys()).toEqual(['parameters'])
    expect(data.request.headers.keys()).toEqual(['Authorization'])
    data.flush({ items: [] })
    for (const key of ['page.read', 'folder.list']) {
      api.executeAction('project', projectId, viewKey, key, { input: {} }).subscribe()
      const req = http.expectOne(root + '/actions/' + key)
      expect(req.request.headers.keys()).toEqual(['Authorization'])
      req.flush({ success: true })
    }
    for (const key of ['document.open', 'library.sync', 'item.create', 'item.edit', 'file.upload/file'])
      await expect(firstValueFrom(client.post(root + '/actions/' + key, {}))).rejects.toThrow()
    await expect(firstValueFrom(client.get(host + '/views/markdown.views__markdown.editor/data'))).rejects.toThrow()
  })

  it('uses the original View service and POST body for scoped read actions', async () => {
    await issue()
    const views = TestBed.inject(ViewExtensionApiService)
    const body = { input: { path: 'notes.md' } }
    const result = firstValueFrom(
      views.executeAction('project', projectId, 'platform.workspace-files__files', 'read', body)
    )
    const req = http.expectOne(host + '/views/platform.workspace-files__files/actions/read')
    expect(req.request.method).toBe('POST')
    expect(req.request.body).toEqual(body)
    expect(req.request.headers.keys()).toEqual(['Authorization'])
    expect(req.request.headers.get('Authorization')).toBe('Bearer cs-x-' + 'a'.repeat(64))
    req.flush({ success: true, data: { title: 'notes' } })
    await expect(result).resolves.toEqual({ success: true, data: { title: 'notes' } })
  })
  it('never falls back to a member request or forwards writes, private Views or unexpected parameters', async () => {
    await expect(firstValueFrom(service.open('invalid'))).rejects.toThrow()
    await expect(firstValueFrom(client.get(view + '/data'))).rejects.toThrow()
    await issue()
    for (const request of [
      client.post(view + '/data', {}),
      client.post(view + '/actions/update', {}),
      client.post(view + '/actions/read', {}),
      client.get(view + '/actions/pipeline-list'),
      client.post(view + '/actions/pipeline-list/file', {}),
      client.post(view + '/actions/pipeline-list', {}, { params: { isDraft: true } }),
      client.post(view.replace(projectId, otherId) + '/actions/pipeline-list', {}),
      client.post(host + '/views/platform.workspace-files__files/actions/delete', {}),
      client.get(view + '/data', { params: { parameters: ['{}', '{}'] } }),
      client.get(view + '/remote-component/entry', { params: { parameters: '{}' } }),
      client.get(view + '/data?isDraft=true'),
      client.get(host + '/views/files/data'),
      client.get(view.replace(projectId, otherId) + '/data'),
      client.get(api + '/xpert-project/' + projectId)
    ]) {
      await expect(firstValueFrom(request)).rejects.toThrow()
    }
  })
  it('permits parameterized reads on granted Views without closing the project on a missing file', async () => {
    await issue()
    const url = host + '/views/platform.workspace-files__files/data'
    client.get(url, { params: { parameters: '{}' } }).subscribe({ error: () => undefined })
    http.expectOne(url + '?parameters=%7B%7D').flush({}, { status: 404, statusText: 'Missing' })
    expect(service.unavailable()).toBe(false)
    client.get(view + '/data').subscribe()
    http.expectOne(view + '/data').flush({})
  })
  it('clears the credential and cancels concurrent reads on revocation', async () => {
    await issue()
    const pending = client.get(view + '/remote-component/entry').subscribe()
    const other = http.expectOne(view + '/remote-component/entry')
    client.get(view + '/data').subscribe({ error: () => undefined })
    http.expectOne(view + '/data').flush({}, { status: 401, statusText: 'Expired' })
    expect(other.cancelled).toBe(true)
    expect(pending.closed).toBe(true)
    expect(service.unavailable()).toBe(true)
    await expect(firstValueFrom(client.get(view + '/data'))).rejects.toThrow()
  })
})
