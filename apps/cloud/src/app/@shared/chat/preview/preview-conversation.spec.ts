import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { ChatConversationService } from '@cloud/app/@core/services/chat-conversation.service'
import { Store } from '@cloud/app/@core/state'
import { BehaviorSubject, firstValueFrom, of, throwError } from 'rxjs'
import { loadPreviewConversation } from './preview-conversation'

describe('loadPreviewConversation HTTP requests', () => {
  let http: HttpTestingController
  let service: ChatConversationService

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [{ provide: Store, useValue: { selectOrganizationId: () => of('selected-org') } }]
    })
    http = TestBed.inject(HttpTestingController)
    service = TestBed.inject(ChatConversationService)
  })

  afterEach(() => http.verify())

  it('loads the log preview with a single relation format in the requested organization', async () => {
    const state = firstValueFrom(loadPreviewConversation(service, 'conversation-1', 'preview-org'))
    const detail = http.expectOne((request) => request.url === '/api/chat-conversation/conversation-1')
    expect(detail.request.params.keys().sort()).toEqual(['$relations', 'organizationId'])
    expect(detail.request.params.getAll('$relations')).toEqual(['["xpert","xpert.agent","xpert.agents","executions"]'])
    expect(detail.request.params.get('organizationId')).toBe('preview-org')
    detail.flush({ id: 'conversation-1' })

    const messages = http.expectOne('/api/ai/conversations/conversation-1/messages/search?organizationId=preview-org')
    expect(messages.request.method).toBe('POST')
    messages.flush({ items: [{ id: 'message-1', content: 'hello' }], total: 1 })

    await expect(state).resolves.toEqual({
      conversation: { id: 'conversation-1', messages: [{ id: 'message-1', content: 'hello' }] },
      error: null
    })
  })
})

describe('loadPreviewConversation', () => {
  it('loads only relations that are safe for the generic conversation detail endpoint', async () => {
    const getOneById = jest.fn(() => of({ id: 'conversation-1' }))
    const searchMessages = jest.fn(() =>
      of({ items: [{ id: 'message-1', attachments: [{ id: 'attachment-1' }] }], total: 1 })
    )
    const getThread = jest.fn()

    const state = await firstValueFrom(
      loadPreviewConversation({ getOneById, searchMessages }, 'conversation-1', 'org-1', { getThread })
    )

    expect(getOneById).toHaveBeenCalledWith(
      'conversation-1',
      {
        relations: ['xpert', 'xpert.agent', 'xpert.agents', 'executions']
      },
      'org-1'
    )
    expect(searchMessages).toHaveBeenCalledWith('conversation-1', { threadId: undefined }, 'org-1')
    expect(getThread).not.toHaveBeenCalled()
    expect(state.conversation?.messages).toEqual([{ id: 'message-1', attachments: [{ id: 'attachment-1' }] }])
  })

  it('keeps only the newest sibling when the conversation has no working thread', async () => {
    const getOneById = jest.fn(() => of({ id: 'conversation-1' }))
    const searchMessages = jest.fn(() =>
      of({
        items: [
          { id: 'human-1', role: 'human', parentId: null, createdAt: new Date('2026-01-01T00:00:00.000Z') },
          { id: 'ai-old', role: 'ai', parentId: 'human-1', createdAt: new Date('2026-01-01T00:01:00.000Z') },
          { id: 'ai-new', role: 'ai', parentId: 'human-1', createdAt: new Date('2026-01-01T00:02:00.000Z') }
        ],
        total: 3
      })
    )

    const state = await firstValueFrom(
      loadPreviewConversation({ getOneById, searchMessages }, 'conversation-1', 'org-1')
    )

    expect(state.conversation?.messages?.map((message) => message.id)).toEqual(['human-1', 'ai-new'])
  })

  it('loads visible messages for the working thread and overlays the pause snapshot', async () => {
    const getOneById = jest.fn(() => of({ id: 'conversation-1', threadId: 'thread-b' }))
    const searchMessages = jest.fn(() =>
      of({
        items: [
          { id: 'human-1', role: 'human', content: 'hello' },
          { id: 'ai-1', role: 'ai', content: 'live after pause' },
          { id: 'human-2', role: 'human', content: 'edit branch' }
        ],
        total: 3
      })
    )
    const getThread = jest.fn(() =>
      of({
        thread_id: 'thread-b',
        displayPause: {
          executionId: 'exec-1',
          pauseId: 'pause-1',
          createdAt: '2026-09-21T00:00:00.000Z',
          snapshot: JSON.stringify({
            version: 1,
            messages: [
              { id: 'human-1', type: 'human', content: 'hello' },
              { id: 'ai-1', type: 'ai', content: 'frozen' }
            ]
          })
        }
      })
    )

    const state = await firstValueFrom(
      loadPreviewConversation({ getOneById, searchMessages }, 'conversation-1', 'org-1', { getThread })
    )

    expect(searchMessages).toHaveBeenCalledWith('conversation-1', { threadId: 'thread-b' }, 'org-1')
    expect(getThread).toHaveBeenCalledWith('thread-b')
    expect(state.conversation?.messages?.map((message) => message.id)).toEqual(['human-1', 'ai-1'])
    expect(state.conversation?.messages?.[1]?.content).toBe('frozen')
  })

  it('finishes when organization-scoped readers emit without completing', async () => {
    const state = await firstValueFrom(
      loadPreviewConversation(
        {
          getOneById: jest.fn(() => new BehaviorSubject({ id: 'conversation-1', threadId: 'thread-1' })),
          searchMessages: jest.fn(() => new BehaviorSubject({ items: [], total: 0 }))
        },
        'conversation-1',
        'org-1',
        {
          getThread: jest.fn(() => new BehaviorSubject({ thread_id: 'thread-1' }))
        }
      )
    )
    expect(state.conversation?.id).toBe('conversation-1')
  })

  it('returns a visible error state when the conversation detail request fails', async () => {
    const getOneById = jest.fn(() => throwError(() => new Error('Access denied')))
    const searchMessages = jest.fn(() => of({ items: [], total: 0 }))

    const state = await firstValueFrom(
      loadPreviewConversation({ getOneById, searchMessages }, 'conversation-1', 'org-1')
    )

    expect(state).toEqual({ conversation: null, error: 'Access denied' })
    expect(searchMessages).not.toHaveBeenCalled()
  })
})
