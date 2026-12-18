import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { EventStatus, EventSubscriptionService } from './event-subscription.service'

jest.mock('../providers/url', () => ({ injectApiBaseUrl: () => '' }))

const target = {
  adapter: 'alerts',
  sourceBindingRef: 'source',
  plugin: 'tasks',
  assistant: 'lead',
  group: true,
  project: 'project',
  label: 'Alerts'
}
const source = { adapter: target.adapter, plugin: target.plugin, sourceBindingRef: target.sourceBindingRef }
const grant = {
  groupId: 'team',
  audience: 'a'.repeat(64),
  recipients: ['first', 'second'],
  objective: 'Check exceptions'
}
const draft: EventStatus = { state: 'draft', revision: 0 }
const enabled: EventStatus = { state: 'enabled', bindingId: 'binding', revision: 1 }
const active = { ...enabled, capture: true, group: { ...grant, revision: 1 } }
const base = '/api/agent-event/assistants/lead'
const current = () => true

describe('Event subscription consent', () => {
  let api: EventSubscriptionService
  let http: HttpTestingController
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] })
    api = TestBed.inject(EventSubscriptionService)
    http = TestBed.inject(HttpTestingController)
  })
  afterEach(() => http.verify())

  it('accepts the direct acknowledgement for the selected group without further requests', async () => {
    const result = api.apply(target, draft, grant, current)
    http.expectOne(base + '/bindings').flush(enabled)
    await Promise.resolve()
    http.expectOne('/api/ai/groups/team/event-bindings/binding').flush({ state: 'enabled', revision: 1 })
    expect(await result).toEqual({ confirmed: true, status: enabled })
  })

  it('bounds stalled writes and performs a single read without a compensating pause', async () => {
    jest.useFakeTimers()
    try {
      const result = api.apply(target, draft, grant, current)
      http.expectOne(base + '/bindings').flush(enabled)
      await Promise.resolve()
      const route = http.expectOne('/api/ai/groups/team/event-bindings/binding')
      await jest.advanceTimersByTimeAsync(30_000)
      expect(route.cancelled).toBe(true)
      http.expectOne(base + '/subscription').flush(enabled)
      expect(await result).toEqual({ confirmed: false, status: enabled })
    } finally {
      jest.useRealTimers()
    }
  })

  it('does not attach a route to a replaced subscription', async () => {
    const result = api.apply(target, { ...draft, state: 'paused', revision: 2, bindingId: 'original' }, grant, current)
    http.expectOne(base + '/bindings').flush({ ...enabled, revision: 3 })
    await Promise.resolve()
    http.expectOne(base + '/subscription').flush(active)
    expect(await result).toEqual({ confirmed: false, status: active })
  })

  async function lostReply() {
    const result = api.apply(target, draft, grant, current)
    const change = http.expectOne({ method: 'POST', url: base + '/bindings' })
    expect(change.request.body).toEqual({ ...source, projectId: 'project', expectedRevision: 0, enabled: true })
    change.flush(enabled)
    await Promise.resolve()
    const routing = http.expectOne({ method: 'POST', url: '/api/ai/groups/team/event-bindings/binding' })
    expect(routing.request.body).toEqual({
      revision: 1,
      shareWithGroup: true,
      audience: grant.audience,
      objective: grant.objective,
      recipients: grant.recipients
    })
    routing.error(new ProgressEvent('timeout'))
    await Promise.resolve()
    const read = http.expectOne({ method: 'POST', url: base + '/subscription' })
    expect(read.request.body).toEqual(source)
    return { result, read }
  }

  it('recognizes a committed grant after a lost response only from complete read-back evidence', async () => {
    const { result, read } = await lostReply()
    read.flush(active)
    expect(await result).toEqual({ confirmed: true, status: active })
  })
  it.each([
    ['missing route', { ...active, group: undefined }],
    ['paused', { ...active, state: 'paused' }],
    ['revoked capture', { ...active, capture: false }],
    ['unknown capture', { ...active, capture: undefined }],
    ['other binding', { ...active, bindingId: 'other' }],
    ['new generation', { ...active, revision: 2 }],
    ['stale route', { ...active, group: { ...active.group, revision: 0 } }],
    ['other group', { ...active, group: { ...active.group, groupId: 'elsewhere' } }],
    ['other audience', { ...active, group: { ...active.group, audience: 'b'.repeat(64) } }],
    ['other objective', { ...active, group: { ...active.group, objective: 'Different' } }],
    ['other recipients', { ...active, group: { ...active.group, recipients: ['second', 'first'] } }],
    ['missing recipient', { ...active, group: { ...active.group, recipients: ['first'] } }]
  ])('never pauses or repeats an unconfirmed grant with %s', async (_reason, status) => {
    const { result, read } = await lostReply()
    read.flush(status)
    expect(await result).toEqual({ confirmed: false, status })
  })
  it('leaves both writes untouched when status cannot be verified', async () => {
    const { result, read } = await lostReply()
    read.flush(null, { status: 503, statusText: 'Unavailable' })
    await expect(result).rejects.toMatchObject({ status: 503 })
  })
  it('uses only one read when the first write fails, without assuming ownership of a concurrent grant', async () => {
    const result = api.apply(target, draft, grant, current)
    http.expectOne(base + '/bindings').error(new ProgressEvent('timeout'))
    await Promise.resolve()
    http.expectOne(base + '/subscription').flush(active)
    expect(await result).toEqual({ confirmed: false, status: active })
  })
  it.each([
    { ...enabled, revision: 2 },
    { ...enabled, state: 'paused' },
    { ...enabled, bindingId: undefined }
  ])('does not route an invalid change response %#', async (response) => {
    const result = api.apply(target, draft, grant, current)
    http.expectOne(base + '/bindings').flush(response)
    await Promise.resolve()
    http.expectOne(base + '/subscription').flush(draft)
    expect(await result).toEqual({ confirmed: false, status: draft })
  })
  it('requires a valid group receipt or a matching read after a stale reply', async () => {
    const result = api.apply(target, draft, grant, current)
    http.expectOne(base + '/bindings').flush(enabled)
    await Promise.resolve()
    http.expectOne('/api/ai/groups/team/event-bindings/binding').flush({ state: 'enabled', revision: 2 })
    await Promise.resolve()
    http.expectOne(base + '/subscription').flush(enabled)
    expect(await result).toEqual({ confirmed: false, status: enabled })
  })
  it('stops before routing or reading in another organization', async () => {
    let valid = true
    const result = api.apply(target, draft, grant, () => valid)
    valid = false
    http.expectOne(base + '/bindings').flush(enabled)
    await expect(result).rejects.toThrow('scope_changed')
  })
  it('accepts individual activation and explicit pause without a group write', async () => {
    const individual = api.apply({ ...target, group: false }, draft, undefined, current)
    http.expectOne(base + '/bindings').flush(enabled)
    expect(await individual).toEqual({ confirmed: true, status: enabled })
    const pause = api.apply(target, enabled, undefined, current)
    const req = http.expectOne(base + '/bindings')
    expect(req.request.body).toMatchObject({ expectedRevision: 1, enabled: false })
    const paused = { ...enabled, state: 'paused', revision: 2 }
    req.flush(paused)
    expect(await pause).toEqual({ confirmed: true, status: paused })
  })
})
