import { Store } from '../state/store.service'
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { AssistantBindingScope, AssistantCode, IAssistantBinding } from '../types'
import { AssistantBindingService } from './assistant-binding.service'

describe('AssistantBindingService', () => {
  let httpMock: HttpTestingController
  let service: AssistantBindingService

  const store = {
    userId: 'user-a',
    user: { tenantId: 'tenant-a' },
    activeScope: { level: 'organization', organizationId: 'org-a' }
  }

  beforeEach(() => {
    store.activeScope.organizationId = 'org-a'
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [{ provide: Store, useValue: store }]
    })

    httpMock = TestBed.inject(HttpTestingController)
    service = TestBed.inject(AssistantBindingService)
  })

  afterEach(() => {
    httpMock.verify()
  })

  it('emits a binding change after an upsert succeeds', () => {
    const events: Array<{ code: AssistantCode; scope: AssistantBindingScope }> = []
    const subscription = service.changes$.subscribe((event) => events.push(event))

    service
      .upsert({
        code: AssistantCode.CLAWXPERT,
        scope: AssistantBindingScope.USER,
        assistantId: 'xpert-1'
      })
      .subscribe()

    const request = httpMock.expectOne((item) => item.method === 'POST' && item.url.endsWith('/assistant-binding'))
    request.flush({
      code: AssistantCode.CLAWXPERT,
      scope: AssistantBindingScope.USER,
      assistantId: 'xpert-1'
    } satisfies Partial<IAssistantBinding>)

    expect(events).toEqual([
      {
        code: AssistantCode.CLAWXPERT,
        scope: AssistantBindingScope.USER
      }
    ])

    subscription.unsubscribe()
  })
  it('shares concurrent catalog requests and releases them after completion or error', () => {
    const load = () => service.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.CLAWXPERT)
    const first = jest.fn(),
      second = jest.fn()
    load().subscribe(first)
    load().subscribe(second)
    httpMock.expectOne((r) => r.url.endsWith('/xperts')).flush([{ id: 'assistant' }])
    expect(first).toHaveBeenCalledWith([{ id: 'assistant' }])
    expect(second).toHaveBeenCalledWith([{ id: 'assistant' }])
    load().subscribe({ error: () => undefined })
    httpMock.expectOne((r) => r.url.endsWith('/xperts')).flush({}, { status: 500, statusText: 'Failed' })
    load().subscribe()
    httpMock.expectOne((r) => r.url.endsWith('/xperts')).flush([])
  })

  it('keeps pending requests isolated across organizations', () => {
    service.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.CLAWXPERT).subscribe()
    store.activeScope.organizationId = 'org-b'
    service.getAvailableXperts(AssistantBindingScope.USER, AssistantCode.CLAWXPERT).subscribe()
    const pending = httpMock.match((r) => r.url.endsWith('/xperts'))
    expect(pending).toHaveLength(2)
    pending.forEach((request) => request.flush([]))
  })

  it('supports older hosts while preserving denied responses', () => {
    const result = jest.fn()
    service.resolveAvailableXpert('sales').subscribe(result)
    httpMock.expectOne((r) => r.url.endsWith('/resolve/sales')).flush({}, { status: 404, statusText: 'Not found' })
    httpMock.expectOne((r) => r.url.endsWith('/xperts')).flush([{ id: 'a', slug: 'sales' }])
    expect(result).toHaveBeenCalledWith({ id: 'a', slug: 'sales' })
    const denied = jest.fn()
    service.resolveAvailableXpert('sales').subscribe({ error: denied })
    httpMock.expectOne((r) => r.url.endsWith('/resolve/sales')).flush({}, { status: 403, statusText: 'Forbidden' })
    expect(denied).toHaveBeenCalled()
    httpMock.expectNone((r) => r.url.endsWith('/xperts'))
  })
})
