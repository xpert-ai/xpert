import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { Store } from '@cloud/app/@core/state'
import { BehaviorSubject, take } from 'rxjs'
import { ChatConversationService } from './chat-conversation.service'

describe('ChatConversationService detail requests', () => {
  let http: HttpTestingController
  let service: ChatConversationService
  let organization: BehaviorSubject<string>
  const url = '/api/chat-conversation/conversation-1'

  beforeEach(() => {
    organization = new BehaviorSubject('org-1')
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [{ provide: Store, useValue: { selectOrganizationId: () => organization } }]
    })
    http = TestBed.inject(HttpTestingController)
    service = TestBed.inject(ChatConversationService)
  })

  afterEach(() => http.verify())

  describe.each(['getById', 'getOneById'] as const)('%s', (method) => {
    it('sends relations through one query format and preserves column selection', () => {
      const next = jest.fn()
      service[method]('conversation-1', { relations: ['xpert', 'executions'], select: ['id', 'title'] })
        .pipe(take(1))
        .subscribe(next)

      const request = http.expectOne((request) => request.url === url)
      expect(request.request.params.keys().sort()).toEqual(['$relations', '$select'])
      expect(request.request.params.getAll('$relations')).toEqual(['["xpert","executions"]'])
      expect(request.request.params.get('$select')).toBe('["id","title"]')
      request.flush({ id: 'conversation-1', title: 'Conversation' })
      expect(next).toHaveBeenCalledWith({ id: 'conversation-1', title: 'Conversation' })
    })

    it('omits absent relation options', () => {
      service[method]('conversation-1').pipe(take(1)).subscribe()
      const request = http.expectOne(url)
      expect(request.request.params.keys()).toEqual([])
      request.flush({ id: 'conversation-1' })
    })

    it('preserves an explicit empty relation array', () => {
      service[method]('conversation-1', { relations: [] }).pipe(take(1)).subscribe()
      const request = http.expectOne((request) => request.url === url)
      expect(request.request.params.keys()).toEqual(['$relations'])
      expect(request.request.params.get('$relations')).toBe('[]')
      request.flush({ id: 'conversation-1' })
    })
  })

  it('cancels the previous detail request when the selected organization changes', () => {
    const subscription = service.getOneById('conversation-1', { relations: ['xpert'] }).subscribe()
    const previous = http.expectOne((request) => request.url === url)
    organization.next('org-2')
    expect(previous.cancelled).toBe(true)
    http.expectOne((request) => request.url === url).flush({ id: 'conversation-1' })
    subscription.unsubscribe()
  })
})
