import { getDebugNode } from '@angular/core'
import { AssistantProfileDirective } from '../../@shared/xpert/assistant-profile/assistant-profile.directive'
import { OverlayContainer } from '@angular/cdk/overlay'
import { CloudSidebarHoverPanelDirective } from './cloud-sidebar-hover-panel.directive'
import { Component, signal, type WritableSignal } from '@angular/core'
import { discardPeriodicTasks, fakeAsync, TestBed, tick } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { BehaviorSubject, Observable, of, Subject } from 'rxjs'
import {
  AiFeatureEnum,
  AssistantBindingService,
  ChatConversationService,
  OrderTypeEnum,
  ScopeService,
  Store,
  ViewExtensionApiService,
  XpertAPIService
} from '../../@core'
import { CloudSidebarAssistantsComponent } from './cloud-sidebar-assistants.component'
import type { IChatConversationUnreadXpertSummary, IXpert } from '@xpert-ai/contracts'
jest.mock('../../@shared/xpert/assistant-profile/assistant-profile.directive', () => {
  const { Directive, Input, Output, EventEmitter } = jest.requireActual<typeof import('@angular/core')>('@angular/core')

  @Directive({ standalone: true, selector: '[xpAssistantProfile]', exportAs: 'xpAssistantProfile' })
  class AssistantProfileDirective {
    @Input('xpAssistantProfile') instanceId?: string
    @Input() summary?: unknown
    @Input() zPlacement?: string
    @Output() profileVisibleChange = new EventEmitter<boolean>()
    open = jest.fn()
  }

  return { AssistantProfileDirective }
})

jest.mock('@xpert-ai/headless-ui', () => jest.requireActual('./cloud-sidebar-assistants.test-support').headlessUi)
jest.mock('../chat/workbench-chat/workbench-assistant-menu.component', () => ({
  WorkbenchAssistantMenuComponent: jest.requireActual('./cloud-sidebar-assistants.test-support').AssistantMenuStub
}))

jest.mock('./cloud-sidebar-groups.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'xp-sidebar-groups', template: '<span data-inline-groups></span>' })
  class Groups {
    @Input() query = ''
  }
  return { CloudSidebarGroupsComponent: Groups }
})

jest.mock('../../@core', () => {
  class AssistantBindingService {}
  class ChatConversationService {}
  class Store {}
  class XpertAPIService {}
  class ViewExtensionApiService {}

  return {
    AiFeatureEnum: {
      FEATURE_XPERT: 'FEATURE_XPERT',
      FEATURE_XPERT_BOSI: 'FEATURE_XPERT_BOSI'
    },
    AIPermissionsEnum: {
      XPERT_EDIT: 'XPERT_EDIT'
    },
    AssistantBindingScope: {
      TENANT: 'tenant',
      ORGANIZATION: 'organization',
      USER: 'user'
    },
    AssistantCode: {
      CHAT_COMMON: 'chat_common',
      XPERT_SHARED: 'xpert_shared',
      BOSI: 'bosi'
    },
    RequestScopeLevel: {
      TENANT: 'tenant',
      ORGANIZATION: 'organization'
    },
    OrderTypeEnum: {
      DESC: 'DESC'
    },
    AssistantBindingService,
    ChatConversationService,
    ScopeService: class ScopeService {},
    Store,
    XpertAPIService,
    ViewExtensionApiService
  }
})

jest.mock('../../@shared/avatar/emoji-avatar/avatar.component', () => {
  const { Component, Input } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    // eslint-disable-next-line @angular-eslint/component-selector
    selector: 'emoji-avatar',
    template: '<span data-testid="emoji-avatar"></span>'
  })
  class EmojiAvatarComponent {
    @Input() avatar?: unknown
    @Input() alt?: string
    @Input() fallbackLabel?: string
  }

  return {
    EmojiAvatarComponent
  }
})

@Component({
  standalone: true,
  template: ''
})
class DummyComponent {}

const ASSISTANT_ORDER_STORAGE_KEY = 'xpert.cloud-sidebar.assistant-order:user-1:organization:org-1'

describe('CloudSidebarAssistantsComponent', () => {
  let documentVisibilityState: DocumentVisibilityState
  let assistantBindingService: {
    changes$: ReturnType<Subject<{ code: string; scope: string }>['asObservable']>
    get: jest.Mock
    getAvailableXperts: jest.Mock
  }
  let assistantBindingChanges$: Subject<{ code: string; scope: string }>
  let xpertRefresh$: BehaviorSubject<void>
  let xpertAPI: {
    onRefresh: jest.Mock
  }
  let conversationService: {
    watchUnreadByXperts: jest.Mock
    getSidebarConversations: jest.Mock
    unreadRefresh$: Subject<void>
    sidebarRefresh$: Subject<{ xpertId: string }>
  }
  let viewExtensionApi: {
    getSlotViews: jest.Mock
  }
  let store: {
    user: { id: string }
    userId: string
    organizationId: string | null
    selectOrganizationId: jest.Mock
    selectedWorkspace$: Observable<{ id: string } | null>
    featureContextHydrated$: Observable<boolean>
    featureContextHydrated: boolean
    hasFeatureEnabled: jest.Mock
    userRolePermissions$: BehaviorSubject<unknown[]>
    hasPermission: jest.Mock
  }
  let scopeService: {
    activeScope: WritableSignal<{ level: string; organizationId?: string | null }>
  }

  beforeEach(async () => {
    localStorage.removeItem(ASSISTANT_ORDER_STORAGE_KEY)
    documentVisibilityState = 'visible'
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => documentVisibilityState
    })
    assistantBindingChanges$ = new Subject<{ code: string; scope: string }>()
    xpertRefresh$ = new BehaviorSubject<void>(undefined)
    xpertAPI = {
      onRefresh: jest.fn(() => xpertRefresh$.asObservable())
    }
    assistantBindingService = {
      changes$: assistantBindingChanges$.asObservable(),
      get: jest.fn(() => of({ assistantId: 'bound-xpert' })),
      getAvailableXperts: jest.fn(() =>
        of([
          {
            id: 'other-xpert',
            slug: 'other-assistant',
            title: 'Other Assistant',
            description: 'General workbench assistant',
            latest: true,
            workspaceId: 'workspace-1',
            workspace: {
              capabilities: {
                canRead: true,
                canRun: true,
                canWrite: true,
                canManage: false
              }
            }
          },
          {
            id: 'bound-xpert',
            slug: 'personal-assistant',
            title: 'Personal Assistant',
            description: 'Bound Bosi assistant',
            latest: true,
            workspaceId: 'workspace-1',
            workspace: {
              capabilities: {
                canRead: true,
                canRun: true,
                canWrite: true,
                canManage: false
              }
            }
          }
        ])
      )
    }
    conversationService = {
      watchUnreadByXperts: jest.fn(() => of([])),
      getSidebarConversations: jest.fn(() => of({ items: [], total: 0 })),
      unreadRefresh$: new Subject<void>(),
      sidebarRefresh$: new Subject<{ xpertId: string }>()
    }
    viewExtensionApi = {
      getSlotViews: jest.fn(() =>
        of([
          {
            key: 'sales-orders',
            title: { en_US: 'Open sales orders', zh_Hans: '未清销售订单' },
            icon: { type: 'emoji', value: '📦' },
            hostType: 'agent',
            slot: 'agent.workbench',
            source: { type: 'builtin' },
            view: { type: 'remote_component', component: { isolation: 'iframe' } },
            dataSource: {},
            workbench: {
              fixed: true,
              menu: {
                enabled: true,
                label: { en_US: 'Open sales orders', zh_Hans: '未清销售订单' },
                order: 10
              }
            }
          }
        ])
      )
    }
    store = {
      user: { id: 'user-1' },
      userId: 'user-1',
      organizationId: 'org-1',
      selectOrganizationId: jest.fn(() => of('org-1')),
      selectedWorkspace$: of({ id: 'workspace-1' }),
      featureContextHydrated$: of(true),
      featureContextHydrated: true,
      hasFeatureEnabled: jest.fn((feature: string) =>
        [AiFeatureEnum.FEATURE_XPERT, AiFeatureEnum.FEATURE_XPERT_BOSI].includes(feature as AiFeatureEnum)
      ),
      userRolePermissions$: new BehaviorSubject<unknown[]>([]),
      hasPermission: jest.fn((permission: string) => permission === 'XPERT_EDIT')
    }
    scopeService = {
      activeScope: signal({ level: 'organization', organizationId: 'org-1' })
    }

    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), CloudSidebarAssistantsComponent],
      providers: [
        provideRouter([{ path: '**', component: DummyComponent }]),
        {
          provide: AssistantBindingService,
          useValue: assistantBindingService
        },
        {
          provide: ChatConversationService,
          useValue: conversationService
        },
        {
          provide: ScopeService,
          useValue: scopeService
        },
        {
          provide: Store,
          useValue: store
        },
        {
          provide: XpertAPIService,
          useValue: xpertAPI
        },
        {
          provide: ViewExtensionApiService,
          useValue: viewExtensionApi
        }
      ]
    })
      .overrideComponent(CloudSidebarAssistantsComponent, {
        add: { hostDirectives: [{ directive: CloudSidebarHoverPanelDirective, inputs: ['xpSidebarHoverPanel'] }] }
      })
      .compileComponents()
  })

  afterEach(() => {
    localStorage.removeItem(ASSISTANT_ORDER_STORAGE_KEY)
    jest.useRealTimers()
    TestBed.resetTestingModule()
    jest.restoreAllMocks()
  })

  it('keeps normal assistant rows on the assistant chat route', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const normalAssistantButton = fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__item')[0]
    normalAssistantButton.click()

    expect(navigateSpy).toHaveBeenCalledWith(['/chat/x', 'other-assistant', 'c'])
  })

  it('updates assistant and conversation spinners together for concurrent runs without unread messages', async () => {
    const summaries = new BehaviorSubject<IChatConversationUnreadXpertSummary[]>([])
    conversationService.watchUnreadByXperts.mockReturnValue(summaries)
    conversationService.getSidebarConversations.mockReturnValue(
      of({
        items: ['first', 'second', 'idle'].map((id) => ({
          id,
          threadId: id,
          xpertId: 'other-xpert',
          title: id,
          status: 'busy',
          updatedAt: new Date()
        })),
        total: 3
      })
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item').click()
    fixture.detectChanges()
    await fixture.whenStable()
    const summary: IChatConversationUnreadXpertSummary = {
      xpertId: 'other-xpert',
      unreadMessages: 0,
      unreadConversations: 0,
      hasActiveRuns: true,
      latestConversationStatus: 'idle',
      runningThreads: [
        { threadId: 'first', title: null },
        { threadId: 'second', title: null }
      ]
    }
    summaries.next([summary])
    fixture.detectChanges()
    const overlay = TestBed.inject(OverlayContainer).getContainerElement()
    const assistant = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item')
    expect(assistant.querySelector('[role="status"]')).not.toBeNull()
    expect(overlay.querySelectorAll('[data-conversation-id] [role="status"]')).toHaveLength(2)
    expect(overlay.querySelector('[data-conversation-id="idle"] [role="status"]')).toBeNull()
    summaries.next([{ ...summary, runningThreads: [{ threadId: 'second', title: null }] }])
    fixture.detectChanges()
    expect(assistant.querySelector('[role="status"]')).not.toBeNull()
    expect(overlay.querySelector('[data-conversation-id="first"] [role="status"]')).toBeNull()
    summaries.next([{ ...summary, hasActiveRuns: false, runningThreads: [] }])
    fixture.detectChanges()
    expect(assistant.querySelector('[role="status"]')).toBeNull()
    expect(overlay.querySelectorAll('[data-conversation-id] [role="status"]')).toHaveLength(0)
  })

  it('opens the latest unread history thread when an assistant has unread messages', async () => {
    conversationService.watchUnreadByXperts.mockReturnValue(
      of([
        {
          xpertId: 'other-xpert',
          unreadMessages: 1,
          unreadConversations: 1,
          latestUnreadAt: '2026-06-21T00:00:00.000Z',
          latestUnreadConversationId: 'conversation-unread',
          latestUnreadThreadId: 'thread-unread'
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const normalAssistantButton = fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__item')[0]
    normalAssistantButton.click()

    expect(navigateSpy).toHaveBeenCalledWith(['/chat/x', 'other-assistant', 'c', 'thread-unread'])
    navigateSpy.mockClear()
    const assistant = fixture.componentInstance.listXperts().find((item) => item.id === 'other-xpert')!
    fixture.componentInstance.activateAssistantPanel(assistant)
    fixture.detectChanges()
    fixture.componentInstance.openAssistantMenuItem(new Event('click'), assistant, {
      viewKey: 'sales-orders',
      title: 'Orders',
      icon: null,
      order: 1
    })
    expect(navigateSpy).toHaveBeenCalledWith(
      ['/chat/x', 'other-assistant', 'c'],
      expect.objectContaining({
        queryParams: { view: 'sales-orders', viewLayout: 'maximized' }
      })
    )
  })

  it('shows inline groups and rounded avatar fallbacks in the directory, retaining keyboard assistant switching', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    fixture.componentRef.setInput('embedded', true)
    fixture.componentRef.setInput('collapsed', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    fixture.nativeElement.querySelector('[xpSidebarPanelKey="assistants"]').click()
    fixture.detectChanges()
    const overlay = TestBed.inject(OverlayContainer).getContainerElement()
    expect(overlay.querySelector('[data-inline-groups]')).not.toBeNull()
    const row = overlay.querySelector<HTMLElement>('[role="button"][data-sidebar-panel-title="Other Assistant"]')!
    const avatar = row.querySelector('emoji-avatar')!
    expect(avatar).not.toBeNull()
    expect(getDebugNode(avatar)!.componentInstance.fallbackLabel).toBe('Other Assistant')
    row.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(overlay.querySelector('header h2')?.textContent).toContain('Other Assistant')
    expect(overlay.querySelector('[data-inline-groups]')).toBeNull()
    fixture.destroy()
  })

  it('loads and opens assistant result items from the expandable menu', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const toggle = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item')
    expect(toggle).not.toBeNull()
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    toggle.click()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(navigateSpy).toHaveBeenCalledWith(['/chat/x', 'other-assistant', 'c'])
    expect(viewExtensionApi.getSlotViews).toHaveBeenCalledWith('agent', 'other-xpert', 'agent.workbench')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(TestBed.inject(OverlayContainer).getContainerElement().textContent).toContain(
      'XP.Sidebar.RecentConversations'
    )

    const panel = TestBed.inject(OverlayContainer).getContainerElement().querySelector('[role="region"]')!
    const avatar = panel.querySelector('header button[xpAssistantProfile], header button emoji-avatar')!
    expect(avatar).not.toBeNull()
    const profileButton = panel.querySelector<HTMLButtonElement>('header button')!
    const profile = getDebugNode(profileButton)!.injector.get(AssistantProfileDirective)
    expect(profile.summary).toEqual(expect.objectContaining({ id: 'other-xpert' }))
    expect(panel.querySelectorAll('[aria-label^="XP.AssistantProfile.Title"]')).toHaveLength(1)
    expect(panel.querySelector('.overflow-y-auto')!.textContent).not.toContain('XP.AssistantProfile.Title')
    profileButton.click()
    expect(profile.open).toHaveBeenCalled()

    const child = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLButtonElement>('.cloud-sidebar-assistants__child-item')
    expect(child.textContent).toContain('未清销售订单')
    expect(child.querySelector('.icon-emoji')?.textContent).toContain('📦')
    child.click()

    expect(navigateSpy).toHaveBeenCalledWith(
      ['/chat/x', 'other-assistant', 'c'],
      expect.objectContaining({
        queryParams: { view: 'sales-orders', viewLayout: 'maximized' }
      })
    )

    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__children')).toBeNull()
  })

  it('discovers the authorized Bosi library lazily, without treating other providers or hidden views as the library', async () => {
    const key = 'platform.workspace-files__files'
    const view = { type: 'remote_component', component: { isolation: 'iframe' } }
    viewExtensionApi.getSlotViews.mockReturnValue(
      of([
        { key: 'other__files', title: 'Other', view },
        { key, visible: false, view },
        { key, view, workbench: { menu: { enabled: false } } },
        { key, view, title: 'Library', workbench: { openMode: 'on-demand', menu: { enabled: true } } }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    const sidebar = fixture.componentInstance
    expect(sidebar.bosiViews().items).toHaveLength(0)
    expect(viewExtensionApi.getSlotViews).not.toHaveBeenCalled()
    sidebar.activateBosiPanel()
    fixture.detectChanges()
    await fixture.whenStable()
    expect(viewExtensionApi.getSlotViews).toHaveBeenCalledWith('agent', 'bound-xpert', 'agent.workbench')
    expect(sidebar.bosiViews().items.find((item) => item.viewKey === key)?.title).toBe('Library')
    expect(sidebar.assistantMenuState({ id: 'bound-xpert' }).items).toHaveLength(2)
    scopeService.activeScope.set({ level: 'tenant' })
    fixture.detectChanges()
    expect(sidebar.bosiViews().items).toHaveLength(0)
  })

  it('opens only the authorized Bosi setting in place and rejects stale menu items', async () => {
    const key = 'platform.assistant-settings__settings'
    viewExtensionApi.getSlotViews.mockReturnValue(
      of([{ key, view: { type: 'remote_component', component: { isolation: 'iframe' } } }])
    )
    const router = TestBed.inject(Router)
    await router.navigateByUrl('/chat/bosi/c?view=old&viewProject=stale&viewSelection=stale')
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    const component = fixture.componentInstance
    component.activateBosiPanel()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(component.openBosiView('other__settings')).toBeUndefined()
    await component.openBosiView(key)
    expect(router.url).toBe('/chat/bosi/c?view=platform.assistant-settings__settings&viewLayout=maximized')
    scopeService.activeScope.set({ level: 'tenant' })
    fixture.detectChanges()
    expect(component.openBosiView(key)).toBeUndefined()
  })

  it('opens a menu view in the current Project thread and drops the previous view selection', async () => {
    const router = TestBed.inject(Router)
    const path = '/chat/x/other-assistant/p/project-1/c/thread-1'
    await router.navigateByUrl(path + '?view=previous&viewSelection=old&viewParameters=%7B%7D&viewLayout=split')
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    const assistant = fixture.componentInstance.listXperts().find((item) => item.id === 'other-xpert')!
    const item = { viewKey: 'sales-orders', title: 'Orders', icon: null, order: 1 }
    fixture.componentRef.setInput('recentProjects', [{ id: 'project-1', name: 'Orchid' }])
    fixture.componentInstance.activateAssistantPanel(assistant)
    expect(fixture.componentInstance.libraryProjectLabel('platform.workspace-files__files')).toBe('Orchid')
    expect(fixture.componentInstance.libraryProjectLabel(item.viewKey)).toBeNull()
    fixture.detectChanges()
    fixture.componentInstance.openAssistantMenuItem(new Event('click'), assistant, item)
    await fixture.whenStable()
    expect(router.url).toBe(path + '?view=sales-orders&viewLayout=maximized')
    expect(fixture.componentInstance.isAssistantMenuItemActive(assistant, item)).toBe(true)
  })

  it('marks the assistant menu item matching the current view query as active', async () => {
    const router = TestBed.inject(Router)
    await router.navigateByUrl('/chat/x/other-assistant/c?view=sales-orders')

    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const toggle = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item')
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const child = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLButtonElement>('.cloud-sidebar-assistants__child-item')
    expect(child.classList.contains('is-active')).toBe(true)
    expect(child.getAttribute('aria-current')).toBe('page')

    await router.navigateByUrl('/chat/x/other-assistant/c?view=another-view')
    fixture.detectChanges()

    expect(child.classList.contains('is-active')).toBe(false)
    expect(child.hasAttribute('aria-current')).toBe(false)
  })

  it('loads recent assistant conversations in pages of ten and opens older conversations', async () => {
    const today = new Date().toISOString()
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
    const firstPage = Array.from({ length: 10 }, (_, index) => ({
      id: `conversation-${index + 1}`,
      threadId: `thread-${index + 1}`,
      title: `Conversation ${index + 1}`,
      updatedAt: index < 5 ? today : yesterday,
      xpertId: 'other-xpert'
    }))
    conversationService.getSidebarConversations
      .mockReturnValueOnce(of({ items: firstPage, total: 12 }))
      .mockReturnValueOnce(
        of({
          items: [
            {
              id: 'conversation-11',
              threadId: 'thread-11',
              title: 'Conversation 11',
              updatedAt: yesterday,
              xpertId: 'other-xpert'
            },
            {
              id: 'conversation-12',
              threadId: 'thread-12',
              title: 'Conversation 12',
              updatedAt: yesterday,
              xpertId: 'other-xpert'
            }
          ],
          total: 12
        })
      )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item').click()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(conversationService.getSidebarConversations).toHaveBeenNthCalledWith(1, 'other-xpert', 10, 0)
    expect(
      TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll('xp-sidebar-conversation a')
    ).toHaveLength(10)
    expect(
      Array.from(
        TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll('[data-conversation-group-label]')
      ).map((item: Element) => item.textContent?.trim())
    ).toEqual(['XP.KEY_WORDS.Date_Today', 'XP.KEY_WORDS.Date_Yesterday'])

    TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector<HTMLButtonElement>('.cloud-sidebar-assistants__load-earlier')
      .click()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(conversationService.getSidebarConversations).toHaveBeenNthCalledWith(2, 'other-xpert', 10, 10)
    expect(
      TestBed.inject(OverlayContainer).getContainerElement().querySelectorAll('xp-sidebar-conversation a')
    ).toHaveLength(12)
    expect(
      TestBed.inject(OverlayContainer)
        .getContainerElement()
        .querySelector<HTMLButtonElement>('.cloud-sidebar-assistants__load-earlier')
    ).toBeNull()

    expect(
      TestBed.inject(OverlayContainer)
        .getContainerElement()
        .querySelectorAll('xp-sidebar-conversation a')[10]
        .getAttribute('href')
    ).toBe('/chat/x/other-assistant/c/thread-11')
  })

  it('marks the recent conversation matching the route thread as active', async () => {
    conversationService.getSidebarConversations.mockReturnValue(
      of({
        items: [
          {
            id: 'conversation-active',
            threadId: 'thread-active',
            title: 'Active conversation',
            updatedAt: new Date().toISOString(),
            xpertId: 'other-xpert'
          }
        ],
        total: 1
      })
    )
    const router = TestBed.inject(Router)
    await router.navigateByUrl('/chat/x/other-assistant/c/thread-active')
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)

    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.nativeElement
      .querySelector('.cloud-sidebar-assistants__item')
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const activeConversation = TestBed.inject(OverlayContainer)
      .getContainerElement()
      .querySelector('xp-sidebar-conversation a[aria-current="page"]')
    expect(activeConversation).not.toBeNull()
    expect(activeConversation.textContent).toContain('Active conversation')
    expect(activeConversation.getAttribute('aria-current')).toBe('page')
  })

  it('ignores late view and conversation responses after the scope changes', async () => {
    const oldViews = new Subject<never[]>()
    const oldConversations = new Subject<{ items: never[]; total: number }>()
    viewExtensionApi.getSlotViews.mockReturnValueOnce(oldViews)
    conversationService.getSidebarConversations.mockReturnValueOnce(oldConversations)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item').click()
    fixture.detectChanges()
    expect(fixture.componentInstance.assistantMenuState({ id: 'other-xpert' }).loading).toBe(true)
    scopeService.activeScope.set({ level: 'tenant' })
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    oldViews.next([])
    oldConversations.next({ items: [], total: 99 })
    fixture.detectChanges()
    expect(fixture.componentInstance.assistantMenuState({ id: 'other-xpert' }).loading).toBe(false)
    expect(fixture.componentInstance.assistantConversationState({ id: 'other-xpert' }).loaded).toBe(false)
    expect(fixture.componentInstance.assistantConversationState({ id: 'other-xpert' }).total).toBe(0)
    oldViews.complete()
    oldConversations.complete()
  })

  it('shows the view empty state when an assistant has no fixed views', async () => {
    viewExtensionApi.getSlotViews.mockReturnValue(of([]))
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)

    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item').click()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(
      TestBed.inject(OverlayContainer).getContainerElement().querySelector('.cloud-sidebar-assistants__children-state')
        .textContent
    ).toContain('XP.Sidebar.NoAssistantViews')
  })

  it('routes the standalone settings shortcut through its authorized view', async () => {
    const key = 'platform.assistant-settings__settings'
    viewExtensionApi.getSlotViews.mockReturnValue(
      of([{ key, view: { type: 'remote_component', component: { isolation: 'iframe' } } }])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__settings').click()
    await fixture.whenStable()
    expect(TestBed.inject(Router).url).toBe('/chat/x/other-assistant/c?view=' + key + '&viewLayout=maximized')
  })

  it('routes the create shortcut to the selected workspace digital experts page', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const createButton = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__create')

    expect(createButton).not.toBeNull()
    createButton.click()
    expect(navigateSpy).toHaveBeenCalledWith(['/xpert/w', 'workspace-1', 'xperts'])
  })

  it('hides the create shortcut without xpert edit permission', async () => {
    store.hasPermission.mockReturnValue(false)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__create')).toBeNull()
  })

  it('hides assistant settings when the current user cannot edit the xpert workspace', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'other-xpert',
          slug: 'other-assistant',
          title: 'Other Assistant',
          description: 'Read-only assistant',
          latest: true,
          workspaceId: 'workspace-1',
          workspace: {
            capabilities: {
              canRead: true,
              canRun: true,
              canWrite: false,
              canManage: false
            }
          }
        },
        {
          id: 'bound-xpert',
          slug: 'personal-assistant',
          title: 'Personal Assistant',
          description: 'Bound read-only assistant',
          latest: true,
          workspaceId: 'workspace-1',
          workspace: {
            capabilities: {
              canRead: true,
              canRun: true,
              canWrite: false,
              canManage: false
            }
          }
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__settings')).toHaveLength(0)

    fixture.componentInstance.openAssistantSettings(new MouseEvent('click'), {
      id: 'other-xpert',
      workspaceId: 'workspace-1',
      workspace: {
        capabilities: {
          canRead: true,
          canRun: true,
          canWrite: false,
          canManage: false
        }
      }
    } as any)

    expect(navigateSpy).not.toHaveBeenCalled()
  })

  it('renders assistant status dots only for assistants with unread messages', async () => {
    conversationService.watchUnreadByXperts.mockReturnValue(
      of([
        {
          xpertId: 'other-xpert',
          unreadMessages: 2,
          unreadConversations: 1,
          latestUnreadAt: '2026-06-21T00:00:00.000Z',
          latestUnreadConversationId: 'conversation-unread',
          latestUnreadThreadId: 'thread-unread'
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__status')).toHaveLength(1)
  })

  it('does not reload bindings or cancel unread requests for an equivalent scope recomputation', async () => {
    const pendingUnread = new Subject<never[]>()
    conversationService.watchUnreadByXperts.mockReturnValue(pendingUnread)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const currentRequest = fixture.componentInstance.request()
    const calls = conversationService.watchUnreadByXperts.mock.calls.length

    scopeService.activeScope.set({ ...scopeService.activeScope() })
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.componentInstance.request()).toBe(currentRequest)
    expect(assistantBindingService.getAvailableXperts).toHaveBeenCalledTimes(1)
    expect(conversationService.watchUnreadByXperts).toHaveBeenCalledTimes(calls)
    expect(pendingUnread.observed).toBe(true)
    fixture.destroy()
  })

  it('keeps the list and in-flight unread request while refreshing the same assistant IDs', async () => {
    const pendingUnread = new Subject<never[]>()
    const refreshedItems = new Subject<IXpert[]>()
    conversationService.watchUnreadByXperts.mockReturnValue(pendingUnread)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const currentItems = fixture.componentInstance.xperts()
    const calls = conversationService.watchUnreadByXperts.mock.calls.length

    assistantBindingService.getAvailableXperts.mockReturnValue(refreshedItems)
    xpertRefresh$.next()
    fixture.detectChanges()
    expect(fixture.componentInstance.xperts()).toBe(currentItems)
    expect(pendingUnread.observed).toBe(true)

    refreshedItems.next(currentItems)
    refreshedItems.complete()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(conversationService.watchUnreadByXperts).toHaveBeenCalledTimes(calls)
    expect(pendingUnread.observed).toBe(true)
    fixture.destroy()
  })

  it('keeps one scoped unread subscription instead of scheduling component polling', fakeAsync(() => {
    const pending = new Subject<unknown>()
    conversationService.watchUnreadByXperts.mockReturnValue(pending)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    tick()
    expect(conversationService.watchUnreadByXperts).toHaveBeenCalledTimes(1)
    tick(120_000)
    expect(conversationService.watchUnreadByXperts).toHaveBeenCalledTimes(1)
    fixture.destroy()
    expect(pending.observed).toBe(false)
  }))

  it('normalizes wrapped unread responses and ignores invalid unread payloads', async () => {
    const updates = new Subject<unknown>()
    conversationService.watchUnreadByXperts.mockReturnValue(updates)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('xpSidebarHoverPanel', true)
    fixture.detectChanges()
    await fixture.whenStable()
    updates.next({
      items: [
        {
          xpertId: 'other-xpert',
          unreadMessages: 1,
          unreadConversations: 1,
          latestUnreadAt: '2026-06-21T00:00:00.000Z',
          latestUnreadConversationId: 'conversation-unread',
          latestUnreadThreadId: 'thread-unread'
        }
      ]
    })
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__status')).toHaveLength(1)

    updates.next({})
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__status')).toHaveLength(0)
  })
})
