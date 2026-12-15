jest.mock('../state', () => ({ Store: class Store {}, API_PREFIX: '/api' }))

import { provideHttpClient } from '@angular/common/http'
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import type { IOrganization, OrganizationOnboardingContext } from '@xpert-ai/contracts'
import { RequestScopeLevel } from '@xpert-ai/contracts'
import { Store } from '../state'
import { OrganizationEntryOnboardingService } from './organization-entry-onboarding.service'

function snapshot(organizationId = 'org-a'): OrganizationOnboardingContext {
  return {
    organization: { id: organizationId } as IOrganization,
    enabled: true,
    canManageApplications: true,
    canCreateBosi: true,
    applications: { status: 'not_started', revision: 0, selectedApplications: [], currentApplication: null },
    bosiState: 'not_started',
    personal: {
      revision: 0,
      applicationsDeferred: false,
      bosi: { step: 'intro', capabilities: [], modelId: null, deferred: false },
      menu: { status: 'not_started', currentStep: null, deferred: false }
    }
  }
}

describe('organization entry scoped persistence client', () => {
  let api: OrganizationEntryOnboardingService, http: HttpTestingController
  const store = {
    user: { id: 'user-a', tenantId: 'tenant' },
    activeScope: { level: RequestScopeLevel.ORGANIZATION, organizationId: 'org-a' },
    organizationId: 'org-a'
  }
  const url = '/api/organization-onboarding'
  async function load() {
    const result = api.refresh()
    http.expectOne(url).flush(snapshot(store.organizationId))
    await result
  }
  beforeEach(() => {
    store.user.id = 'user-a'
    store.activeScope.organizationId = 'org-a'
    store.organizationId = 'org-a'
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: Store, useValue: store }]
    })
    api = TestBed.inject(OrganizationEntryOnboardingService)
    http = TestBed.inject(HttpTestingController)
  })
  afterEach(() => {
    http.verify()
    TestBed.resetTestingModule()
  })

  it('does not apply a late read from a previously selected organization', async () => {
    const oldLoad = api.refresh()
    const old = http.expectOne(url)
    store.organizationId = 'org-b'
    store.activeScope.organizationId = 'org-b'
    await load()
    old.flush(snapshot('org-a'))
    expect(await oldLoad).toBeNull()
    expect(api.context().organization.id).toBe('org-b')
  })
  it('keeps a late personal save from a previous user out of the next user context', async () => {
    await load()
    const saved = api.saveMenu({ status: 'completed', currentStep: 'account', deferred: false })
    const rejected = expect(saved).rejects.toThrow('Onboarding scope changed')
    await Promise.resolve()
    const old = http.expectOne(`${url}/personal`)
    store.user.id = 'user-b'
    await load()
    old.flush({
      ...snapshot().personal,
      revision: 1,
      menu: { status: 'completed', currentStep: 'account', deferred: false }
    })
    await rejected
    expect(api.context().personal.menu.status).toBe('not_started')
  })
  it('stops a completion chain when the organization changes during a save', async () => {
    await load()
    const finishing = api.saveApplications([], null).then(() => api.completeApplications())
    const rejected = expect(finishing).rejects.toThrow('Onboarding scope changed')
    await Promise.resolve()
    const old = http.expectOne(`${url}/progress`)
    store.organizationId = 'org-b'
    store.activeScope.organizationId = 'org-b'
    await load()
    old.flush({ ...snapshot().applications, revision: 1, status: 'in_progress' })
    await rejected
    http.expectNone(`${url}/complete`)
    expect(api.context().organization.id).toBe('org-b')
    expect(api.context().applications.status).toBe('not_started')
  })
  it('ignores old writes and queued actions even after switching back to the original organization', async () => {
    await load()
    const saved = api.saveMenu({ status: 'completed', currentStep: 'account', deferred: false })
    const queued = api.defer('bosi')
    const rejectedSave = expect(saved).rejects.toThrow('Onboarding scope changed')
    const rejectedQueue = expect(queued).rejects.toThrow('Onboarding scope changed')
    await Promise.resolve()
    const old = http.expectOne(`${url}/personal`)
    store.organizationId = 'org-b'
    store.activeScope.organizationId = 'org-b'
    await load()
    store.organizationId = 'org-a'
    store.activeScope.organizationId = 'org-a'
    await load()
    old.flush({
      ...snapshot().personal,
      revision: 1,
      menu: { status: 'completed', currentStep: 'account', deferred: false }
    })
    await Promise.all([rejectedSave, rejectedQueue])
    http.expectNone(`${url}/defer`)
    expect(api.context().personal.revision).toBe(0)
    expect(api.context().personal.menu.status).toBe('not_started')
  })
  it('serializes personal changes using the last successful revision', async () => {
    await load()
    const first = api.saveBosi({ step: 'capabilities', capabilities: ['search'], modelId: 'model', deferred: false })
    const second = api.saveMenu({ status: 'in_progress', currentStep: 'workspace', deferred: false })
    await Promise.resolve()
    const firstRequest = http.expectOne(`${url}/personal`)
    expect(firstRequest.request.body.revision).toBe(0)
    const personal = { ...snapshot().personal, revision: 1, bosi: firstRequest.request.body.progress }
    firstRequest.flush(personal)
    await first
    await Promise.resolve()
    const secondRequest = http.expectOne(`${url}/personal`)
    expect(secondRequest.request.body.revision).toBe(1)
    secondRequest.flush({ ...personal, revision: 2, menu: secondRequest.request.body.progress })
    await second
    expect(api.context().personal.bosi.modelId).toBe('model')
    expect(api.context().personal.menu.currentStep).toBe('workspace')
  })
  it('does not let an older refresh undo a successful save', async () => {
    await load()
    const refreshing = api.refresh(true)
    const read = http.expectOne(url)
    const saved = api.saveMenu({ status: 'completed', currentStep: 'account', deferred: false })
    await Promise.resolve()
    http.expectOne(`${url}/personal`).flush({
      ...snapshot().personal,
      revision: 1,
      menu: { status: 'completed', currentStep: 'account', deferred: false }
    })
    await saved
    read.flush(snapshot())
    await refreshing
    expect(api.context().personal.menu.status).toBe('completed')
    expect(api.context().personal.revision).toBe(1)
  })
  it('reloads authoritative progress after a stale-revision conflict instead of overwriting another administrator', async () => {
    await load()
    const pending = api.saveApplications([], null)
    const rejected = expect(pending).rejects.toMatchObject({ status: 409 })
    await Promise.resolve()
    http.expectOne(`${url}/progress`).flush({}, { status: 409, statusText: 'Conflict' })
    await Promise.resolve()
    await Promise.resolve()
    const latest = snapshot()
    latest.applications.revision = 4
    latest.applications.status = 'completed'
    http.expectOne(url).flush(latest)
    await rejected
    expect(api.context().applications.status).toBe('completed')
  })

  const step = { status: 'in_progress', currentStep: 'models', deferred: false } as const
  async function conflict() {
    await Promise.resolve()
    http.expectOne(`${url}/personal`).flush({}, { status: 409, statusText: 'Conflict' })
    await Promise.resolve()
    await Promise.resolve()
    return http.expectOne(url)
  }

  it('retries a menu step once with a fresh revision when only another personal task changed', async () => {
    await load()
    const saved = api.saveMenu(step)
    const current = snapshot()
    current.personal.revision = 1
    current.personal.applicationsDeferred = true
    const refresh = await conflict()
    refresh.flush(current)
    for (let i = 0; i < 6; i++) await Promise.resolve()
    const retry = http.expectOne(`${url}/personal`)
    expect(retry.request.body).toEqual({ task: 'menu', progress: step, revision: 1 })
    retry.flush({ ...current.personal, menu: step, revision: 2 })
    await saved
    expect(api.context().personal.applicationsDeferred).toBe(true)
    expect(api.context().personal.menu).toEqual(step)
  })

  it('accepts a concurrent menu completion without reopening the menu or writing an older step', async () => {
    await load()
    const saved = api.saveMenu(step)
    const current = snapshot()
    current.personal.revision = 1
    current.personal.menu = { ...step, status: 'completed', currentStep: 'account' }
    const refresh = await conflict()
    refresh.flush(current)
    await saved
    await api.saveMenu(step)
    expect(api.context().personal.menu.status).toBe('completed')
    http.expectNone(`${url}/personal`)
  })

  it('preserves another tab’s different menu step on conflict', async () => {
    await load()
    const failed = expect(api.saveMenu(step)).rejects.toMatchObject({ status: 409 })
    const current = snapshot()
    current.personal.revision = 1
    current.personal.menu = { ...step, currentStep: 'account' }
    const refresh = await conflict()
    refresh.flush(current)
    await failed
    http.expectNone(`${url}/personal`)
    expect(api.context().personal.menu.currentStep).toBe('account')
  })
})
