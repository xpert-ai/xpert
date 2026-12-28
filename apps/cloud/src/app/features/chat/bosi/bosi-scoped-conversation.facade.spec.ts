import { computed, createEnvironmentInjector, EnvironmentInjector, signal } from '@angular/core'
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject } from 'rxjs'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import type { ChatKitControl } from '@xpert-ai/chatkit-angular'
import type { BosiConversationScope, IXpert } from '@xpert-ai/contracts'
import { Store } from '../../../@core/state/store.service'
import type { WorkbenchChatFacade } from '../workbench-chat/workbench-chat.facade'
import { injectFrequentQuestionsStartScreen } from '../workbench-chat/frequent-questions-start-screen'
import { BosiFacade } from './bosi.facade'
import { BosiScopedConversationFacade } from './bosi-scoped-conversation.facade'
import { BosiConversationEntryStore } from './bosi-conversation-entry.store'
import { BOSI_CONVERSATION_SCOPE, BosiActiveThread } from './bosi-conversation-scope'

jest.mock('./bosi.facade', () => ({ BosiFacade: class BosiFacade {} }))

describe('isolated Bosi conversation entries', () => {
  let shared: ReturnType<typeof sharedFacade>
  let router: { url: string; navigateByUrl: jest.Mock }
  let injectors: EnvironmentInjector[]
  const owner = { userId: 'user-1', organizationId: 'org-1', xpertId: 'xpert-1' }

  function sharedFacade() {
    return {
      currentUrl: signal('/chat/bosi/c'),
      organizationId: signal('org-1'),
      userId: signal('user-1'),
      xpertId: signal('xpert-1'),
      currentXpert: signal<IXpert | null>(null),
      assistantId: signal('xpert-1'),
      identity: signal('bosi'),
      viewState: signal('ready'),
      pendingConversationStartId: signal(0),
      beginPendingConversation: jest.fn(async (_id, control) => {
        await control.setThreadId(null)
      }),
      onChatThreadChange: jest.fn(),
      setActiveConversation: jest.fn()
    }
  }

  function facade(scope: BosiConversationScope) {
    const injector = createEnvironmentInjector(
      [BosiScopedConversationFacade, { provide: BOSI_CONVERSATION_SCOPE, useValue: signal(scope) }],
      TestBed.inject(EnvironmentInjector)
    )
    injectors.push(injector)
    const facade = injector.get(BosiScopedConversationFacade)
    TestBed.flushEffects()
    return facade
  }

  function navigate(url: string) {
    router.url = url
    shared.currentUrl.set(url)
    TestBed.flushEffects()
  }

  beforeEach(() => {
    localStorage.clear()
    shared = sharedFacade()
    router = { url: shared.currentUrl(), navigateByUrl: jest.fn(() => Promise.resolve(true)) }
    injectors = []
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule, TranslateModule.forRoot()],
      providers: [
        {
          provide: Store,
          useValue: { organizationId: 'org-1', selectOrganizationId: () => new BehaviorSubject('org-1') }
        },
        { provide: BosiFacade, useValue: shared },
        { provide: Router, useValue: router }
      ]
    })
  })

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify()
    for (const injector of injectors) injector.destroy()
    TestBed.resetTestingModule()
  })

  it('exposes only the active pane and matched thread to the sidebar', () => {
    const active = TestBed.inject(BosiActiveThread)
    const task = facade('task')
    const assistant = facade('assistant')
    navigate('/chat/bosi/c/task-1')
    task.setActiveConversation({ from: 'platform', id: 'one', threadId: 'task-1', projectId: 'project-1' })
    TestBed.flushEffects()
    const first = active.current()
    expect(first).toEqual({ assistantId: 'xpert-1', threadId: 'task-1', projectId: 'project-1' })
    task.patchActiveConversationStatus('busy')
    TestBed.flushEffects()
    expect(active.current()).toBe(first)
    navigate('/chat/bosi/c/task-2')
    expect(active.current()).toBeNull()
    navigate('/chat/bosi/assistant/thread-2')
    assistant.setActiveConversation({ from: 'platform', id: 'two', threadId: 'thread-2' })
    TestBed.flushEffects()
    expect(active.current()).toEqual({ assistantId: 'xpert-1', threadId: 'thread-2', projectId: null })
    navigate('/explore')
    expect(active.current()).toBeNull()
  })

  it.each(['task', 'assistant'] as const)('loads frequent questions through the %s conversation facade', (scope) => {
    const scoped: WorkbenchChatFacade = facade(scope)
    const startScreen = TestBed.runInInjectionContext(() =>
      injectFrequentQuestionsStartScreen({
        xpert: computed(() => scoped.currentXpert?.() ?? null),
        active: computed(() => scoped.viewState() === 'ready' && !scoped.threadId())
      })
    )
    TestBed.flushEffects()
    shared.currentXpert.set({ id: 'xpert-1', features: { frequentQuestions: { enabled: true } } } as IXpert)
    TestBed.flushEffects()
    const http = TestBed.inject(HttpTestingController)
    http
      .expectOne((request) => request.url === '/api/xpert/xpert-1/frequent-questions')
      .flush({ questions: ['How do I export a presentation?'] })
    expect(startScreen()?.prompts).toEqual([
      { label: 'How do I export a presentation?', prompt: 'How do I export a presentation?' }
    ])
    shared.currentXpert.set({ id: 'xpert-1', features: { frequentQuestions: { enabled: false } } } as IXpert)
    TestBed.flushEffects()
    expect(startScreen()).toBeNull()
    http.expectNone((request) => request.url.includes('frequent-questions'))
  })

  it('keeps task and assistant threads independent across route switches', () => {
    navigate('/chat/bosi/c/task-thread')
    const task = facade('task')
    navigate('/chat/bosi/assistant')
    const assistant = facade('assistant')
    expect(assistant.threadId()).toBeNull()
    assistant.onChatThreadChange('assistant-thread')
    expect(router.navigateByUrl).toHaveBeenCalledWith('/chat/bosi/assistant/assistant-thread')
    navigate('/chat/bosi/assistant/assistant-thread')
    navigate('/chat/bosi/c/task-thread')
    expect(task.threadId()).toBe('task-thread')
    expect(assistant.threadId()).toBe('assistant-thread')
    navigate('/chat/bosi/assistant')
    expect(router.navigateByUrl).toHaveBeenLastCalledWith('/chat/bosi/assistant/assistant-thread', {
      replaceUrl: true
    })
    expect(shared.onChatThreadChange).not.toHaveBeenCalled()
  })

  it('restores only the assistant entry persisted for this user, organization and binding', () => {
    TestBed.inject(BosiConversationEntryStore).setAssistantThread(owner, 'saved-assistant')
    navigate('/chat/bosi/assistant')
    expect(facade('assistant').threadId()).toBe('saved-assistant')
    shared.organizationId.set('org-2')
    expect(facade('assistant').threadId()).toBeNull()
  })

  it('remembers a background assistant response without hijacking the task route', () => {
    navigate('/chat/bosi/assistant')
    const assistant = facade('assistant')
    navigate('/chat/bosi/c')
    router.navigateByUrl.mockClear()
    assistant.onChatThreadChange('background-thread')
    expect(assistant.threadId()).toBe('background-thread')
    expect(router.navigateByUrl).not.toHaveBeenCalled()
    expect(TestBed.inject(BosiConversationEntryStore).assistantThread(owner)).toBe('background-thread')
  })

  it('does not reset an initialized blank composer when returning from another entry', async () => {
    const task = facade('task')
    const control = {
      setThreadId: jest.fn(),
      setRuntimeCapabilities: jest.fn(),
      focusComposer: jest.fn()
    } as unknown as ChatKitControl
    await task.ensureConversationEntry(control)
    navigate('/chat/bosi/assistant')
    navigate('/chat/bosi/c')
    await task.ensureConversationEntry(control)
    expect(control.setThreadId).toHaveBeenCalledTimes(1)
  })

  it('applies the explicit new-task action only to the task pane', async () => {
    const task = facade('task')
    navigate('/chat/bosi/assistant')
    const assistant = facade('assistant')
    shared.pendingConversationStartId.set(4)
    navigate('/chat/bosi/c')
    const control = { setThreadId: jest.fn(), setComposerValue: jest.fn() } as unknown as ChatKitControl
    expect(task.pendingConversationStartId()).toBe(4)
    expect(assistant.pendingConversationStartId()).toBe(0)
    await assistant.beginPendingConversation(4, control)
    expect(shared.beginPendingConversation).not.toHaveBeenCalled()
    await task.beginPendingConversation(4, control)
    expect(shared.beginPendingConversation).toHaveBeenCalledWith(4, control)
    expect(control.setComposerValue).toHaveBeenCalledWith({ text: '', reply: '', attachments: [], references: [] })
  })

  it('keeps the assistant thread when its settings dialog opens', () => {
    navigate('/chat/bosi/assistant/existing')
    const assistant = facade('assistant')
    navigate('/chat/bosi/settings')
    expect(assistant.threadId()).toBe('existing')
    expect(assistant.active()).toBe(true)
  })
  it('opens a newly created task thread even when the shared facade is waiting for a blank reset', () => {
    const task = facade('task')
    task.onChatThreadChange('new-task')
    expect(router.navigateByUrl).toHaveBeenCalledWith('/chat/bosi/c/new-task')
    expect(task.threadId()).toBe('new-task')
  })

  it('switches the mounted ChatKit Project and keeps the selected scope after clearing the thread', async () => {
    navigate('/chat/bosi/c/task-thread')
    const task = facade('task')
    task.setActiveConversation({
      from: 'platform',
      id: 'conversation-1',
      threadId: 'task-thread',
      projectId: 'project-1'
    })
    TestBed.flushEffects()
    expect(task.projectId()).toBe('project-1')

    await expect(task.onChatProjectChange(' project-2 ')).resolves.toBe(true)

    expect(task.projectId()).toBe('project-2')
    expect(task.threadId()).toBeNull()
    expect(task.activeConversation()).toBeNull()
    expect(router.navigateByUrl).toHaveBeenLastCalledWith('/chat/bosi/c')
  })

  it('preserves workbench query parameters when the active assistant creates a thread', () => {
    navigate('/chat/bosi/assistant?view=review#details')
    const assistant = facade('assistant')
    assistant.onChatThreadChange('new-assistant')
    expect(router.navigateByUrl).toHaveBeenCalledWith('/chat/bosi/assistant/new-assistant?view=review#details')
  })
})
