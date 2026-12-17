import { XpertSettingsService } from '../../@core/services/xpert-settings.service'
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
  XpertAPIService,
  XpertWorkspaceService
} from '../../@core'
import { CloudSidebarAssistantsComponent, formatConversationUpdatedAt } from './cloud-sidebar-assistants.component'
import {
  type AssistantXpertLike,
  filterAssistantXperts,
  getAssistantBusinessArea,
  getAssistantBusinessAreaInitial,
  getAssistantDescription,
  getAssistantLabel,
  getAssistantName,
  getAssistantRouteId,
  isAssistantRouteActive,
  normalizeAssistantXperts,
  orderAssistantXperts
} from './cloud-sidebar-assistants.utils'

jest.mock('../../@shared/xpert/assistant-profile/assistant-profile.directive', () => {
  const { Directive, Input, Output, EventEmitter } = jest.requireActual('@angular/core')

  @Directive({
    standalone: true,
    selector: '[xpAssistantProfile]',
    exportAs: 'xpAssistantProfile',
    host: { '[attr.data-assistant-profile-trigger]': 'instanceId' }
  })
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
jest.mock(
  './cloud-sidebar-groups.component',
  () => jest.requireActual('./cloud-sidebar-assistants.test-support').groups
)

jest.mock('../../@core/services/xpert-settings.service', () => ({ XpertSettingsService: class {} }))
jest.mock('../../@core/services/plugin-application.service', () => ({ PluginApplicationService: class {} }))

jest.mock('../../@core', () => jest.requireActual('./cloud-sidebar-assistants.test-support').core)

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
    user$: Observable<{ id: string }>
    userId: string
    organizationId: string | null
    selectOrganizationId: jest.Mock
    selectedWorkspace$: Observable<{ id: string } | null>
    featureContextHydrated$: ReturnType<typeof of<boolean>>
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
            view: {},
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
      user$: of({ id: 'user-1' }),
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
        { provide: XpertWorkspaceService, useValue: { getAllMy: jest.fn() } },
        { provide: XpertSettingsService, useValue: { open: jest.fn() } },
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
    }).compileComponents()
  })

  afterEach(() => {
    localStorage.removeItem(ASSISTANT_ORDER_STORAGE_KEY)
    jest.useRealTimers()
    TestBed.resetTestingModule()
    jest.restoreAllMocks()
  })

  it('opens editable Assistant settings in the Dialog without navigating to Studio', () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    const settings = TestBed.inject(XpertSettingsService)
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate')
    const event = new Event('click')
    const stop = jest.spyOn(event, 'stopPropagation')
    fixture.componentInstance.openAssistantSettings(event, { id: 'editable' })
    expect(settings.open).toHaveBeenCalledWith(expect.anything(), 'editable')
    expect(navigate).not.toHaveBeenCalled()
    expect(stop).toHaveBeenCalled()
    store.hasPermission.mockReturnValue(false)
    fixture.componentInstance.openAssistantSettings(event, { id: 'blocked' })
    expect(settings.open).toHaveBeenCalledTimes(1)
  })

  it('filters the sidebar and creation destination without replacing the authoring workspace or Bosi', async () => {
    store.hasPermission.mockReturnValue(true)
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        { id: 'bound-xpert', workspaceId: 'workspace-1' },
        { id: 'one', workspaceId: 'workspace-1' },
        { id: 'two', workspaceId: 'workspace-2' },
        { id: 'shared' }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('embedded', true)
    const component = fixture.componentInstance
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    const host: HTMLElement = fixture.nativeElement
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(host.querySelector('[data-inline-groups]')).not.toBeNull()
    expect(component.filteredXperts().map((item) => item.id)).toEqual(['one', 'two', 'shared'])

    const workspace = { id: 'workspace-2', name: 'Sales', status: 'active' as const, ownerId: 'owner' }
    const capabilities = { canRead: true, canRun: true, canWrite: false, canManage: false }
    component.workspaces.selected.set({ ...workspace, capabilities })
    fixture.detectChanges()
    expect(host.querySelector('[data-assistant-workspace]')?.textContent).toContain('Sales')
    expect(host.querySelector('.cloud-sidebar-assistants__subtitle')?.textContent).toContain('1')
    expect(host.querySelector('[data-inline-groups]')).toBeNull()
    expect(host.querySelector('.cloud-sidebar-assistants__create')).toBeNull()
    expect(component.directoryAssistants('').map((item) => item.id)).toEqual(['two'])
    expect(component.boundXpert()?.id).toBe('bound-xpert')
    expect(component.selectedWorkspace()?.id).toBe('workspace-1')
    component.workspaces.selected.set({ ...workspace, capabilities: { ...capabilities, canWrite: true } })
    fixture.detectChanges()
    host.querySelector<HTMLButtonElement>('.cloud-sidebar-assistants__create')!.click()
    expect(navigate).toHaveBeenCalledWith(['/xpert/w', 'workspace-2', 'xperts'])
    component.workspaces.selected.set(null)
    fixture.detectChanges()
    expect(host.querySelector('[data-inline-groups]')).not.toBeNull()
    expect(component.filteredXperts()).toHaveLength(3)
  })

  it('keeps hidden workspaces in place when reordering filtered assistants', async () => {
    store.hasPermission.mockReturnValue(true)
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        { id: 'first', workspaceId: 'sales' },
        { id: 'hidden', workspaceId: 'other' },
        { id: 'last', workspaceId: 'sales' }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    const component = fixture.componentInstance
    component.workspaces.selected.set({ id: 'sales', name: 'Sales', ownerId: 'owner', status: 'active' })
    component.reorderAssistants(0, 1)
    expect(component.visibleXperts().map((item) => item.id)).toEqual(['last', 'first'])
    component.workspaces.selected.set(null)
    expect(component.visibleXperts().map((item) => item.id)).toEqual(['last', 'hidden', 'first'])
  })

  it('hides the current Bosi assistant from the normal assistant list', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
      item.textContent.trim()
    )
    const descriptions = Array.from(
      fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__description')
    ).map((item) => item.textContent.trim())

    expect(names).toEqual(['Other Assistant'])
    expect(descriptions).toEqual(['General workbench assistant'])
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__subtitle').textContent).toContain('1')
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__filters')).toBeNull()
    expect(assistantBindingService.getAvailableXperts).toHaveBeenCalledWith('user', 'bosi')
  })

  it('attaches the Profile hover trigger only to the Assistant avatar', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const item = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__item')
    const avatar = item.querySelector('emoji-avatar')

    expect(item.hasAttribute('data-assistant-profile-trigger')).toBe(false)
    expect(avatar.getAttribute('data-assistant-profile-trigger')).toBe('other-xpert')
    expect(fixture.nativeElement.querySelector('[aria-label="XP.AssistantProfile.Open"]')).toBeNull()
  })

  it('reloads available assistants after an xpert publish refresh event', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'published-xpert',
          slug: 'published-assistant',
          title: 'Published Assistant',
          businessArea: { name: 'Operations' },
          latest: true
        },
        {
          id: 'bound-xpert',
          slug: 'personal-assistant',
          title: 'Personal Assistant',
          latest: true
        }
      ])
    )

    xpertRefresh$.next()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
      item.textContent.trim()
    )

    expect(names).toEqual(['Operations / Published Assistant'])
    expect(assistantBindingService.getAvailableXperts).toHaveBeenCalledTimes(2)
  })

  it('filters all assistants by a clicked business area and clears the filter from the header tag', async () => {
    assistantBindingService.get.mockReturnValue(of(null))
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'sales-one',
          title: 'Sales One',
          businessAreaId: 'sales',
          businessArea: { id: 'sales', name: '销售' },
          latest: true
        },
        {
          id: 'operations-one',
          title: 'Operations One',
          businessAreaId: 'operations',
          businessArea: { id: 'operations', name: '运营' },
          latest: true
        },
        {
          id: 'sales-two',
          title: 'Sales Two',
          businessAreaId: 'sales',
          businessArea: { id: 'sales', name: '销售' },
          latest: true
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('embedded', true)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
        item.textContent.replace(/\s+/g, ' ').trim()
      )

    expect(names()).toEqual(['销售 / Sales One', '运营 / Operations One', '销售 / Sales Two'])

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__business-area-link').click()
    fixture.detectChanges()

    expect(fixture.componentInstance.activeBusinessAreaFilter()).toEqual({ id: 'sales', name: '销售' })
    expect(names()).toEqual(['销售 / Sales One', '销售 / Sales Two'])
    expect(
      fixture.nativeElement.querySelector('.cloud-sidebar-assistants__business-area-filter').textContent
    ).toContain('销售')
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__subtitle').textContent).toContain('2')

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__business-area-filter').click()
    fixture.detectChanges()

    expect(fixture.componentInstance.activeBusinessAreaFilter()).toBeNull()
    expect(names()).toEqual(['销售 / Sales One', '运营 / Operations One', '销售 / Sales Two'])
  })

  it('renders the latest conversation title in the assistant description row', async () => {
    conversationService.watchUnreadByXperts.mockReturnValue(
      of([
        {
          xpertId: 'other-xpert',
          unreadMessages: 0,
          unreadConversations: 0,
          latestConversationAt: '2026-06-21T00:05:00.000Z',
          latestConversationId: 'conversation-latest',
          latestConversationThreadId: 'thread-latest',
          latestConversationTitle: 'Latest planning chat'
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__description').textContent.trim()).toBe(
      'Latest planning chat'
    )
  })

  it('renders the current bound Bosi card from the existing expert source', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.componentRef.setInput('mode', 'current-card')
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-card')).not.toBeNull()
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-name').textContent.trim()).toBe(
      'Personal Assistant'
    )
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__list')).toBeNull()
    expect(assistantBindingService.get).toHaveBeenCalledWith('bosi', 'user')
    expect(assistantBindingService.getAvailableXperts).toHaveBeenCalledWith('user', 'bosi')
  })

  it('loads tenant-scoped assistants when the active sidebar scope is tenant', async () => {
    store.organizationId = null
    store.selectOrganizationId.mockReturnValue(of(null))
    scopeService.activeScope.set({ level: 'tenant' })
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'tenant-xpert',
          slug: 'tenant-assistant',
          title: 'Tenant Assistant',
          description: 'Tenant-level assistant',
          latest: true
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
      item.textContent.trim()
    )

    expect(fixture.componentInstance.shouldRender()).toBe(true)
    expect(names).toEqual(['Tenant Assistant'])
    expect(assistantBindingService.get).not.toHaveBeenCalled()
    expect(assistantBindingService.getAvailableXperts).toHaveBeenCalledWith('tenant', 'chat_common')
  })

  it('shows setup status and routes setup actions when Bosi is not bound', async () => {
    assistantBindingService.get.mockReturnValue(of(null))
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    const router = TestBed.inject(Router)
    const navigateByUrlSpy = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true)

    fixture.componentRef.setInput('mode', 'current-card')
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const statusText = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-status').textContent
    const actionText = fixture.nativeElement.querySelector(
      '.cloud-sidebar-assistants__current-action--primary'
    ).textContent

    expect(statusText).toContain('XP.Assistant.NotConfigured')
    expect(statusText).not.toContain('XP.Assistant.Online')
    expect(actionText).toContain('XP.Assistant.Configure')
    expect(actionText).not.toContain('XP.Assistant.NewConversation')

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-main').click()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-action--primary').click()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-config').click()

    expect(navigateByUrlSpy).toHaveBeenCalledTimes(3)
    expect(navigateByUrlSpy).toHaveBeenCalledWith('/chat/bosi')
  })

  it('refreshes the current Bosi card after the binding changes', async () => {
    let currentBinding: { assistantId: string } | null = null
    assistantBindingService.get.mockImplementation(() => of(currentBinding))

    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.componentRef.setInput('mode', 'current-card')
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-status').textContent).toContain(
      'XP.Assistant.NotConfigured'
    )

    currentBinding = { assistantId: 'bound-xpert' }
    assistantBindingChanges$.next({ code: 'bosi', scope: 'user' })
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const statusText = fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-status').textContent
    const actionText = fixture.nativeElement.querySelector(
      '.cloud-sidebar-assistants__current-action--primary'
    ).textContent

    expect(statusText).toContain('XP.Assistant.Online')
    expect(statusText).not.toContain('XP.Assistant.NotConfigured')
    expect(actionText).toContain('XP.Assistant.NewConversation')
    expect(assistantBindingService.get).toHaveBeenCalledTimes(2)
  })

  it.each([null, { assistantId: 'missing-xpert' }, { assistantId: 'bound-xpert', enabled: false }])(
    'does not expose a configured Bosi for an unavailable binding: %j',
    async (binding) => {
      assistantBindingService.get.mockReturnValue(of(binding))
      const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
      fixture.detectChanges()
      await fixture.whenStable()
      expect(fixture.componentInstance.isBosiConfigured()).toBe(false)
    }
  )

  it('clears configuration on organization changes and ignores late responses from the previous organization', async () => {
    const organizations = new BehaviorSubject('org-1')
    store.selectOrganizationId.mockReturnValue(organizations)
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    expect(fixture.componentInstance.isBosiConfigured()).toBe(true)

    const staleBinding = new Subject<{ assistantId: string }>()
    assistantBindingService.get.mockReturnValueOnce(staleBinding)
    assistantBindingChanges$.next({ code: 'bosi', scope: 'user' })
    expect(fixture.componentInstance.isBosiConfigured()).toBe(true)

    const nextBinding = new Subject<{ assistantId: string } | null>()
    assistantBindingService.get.mockReturnValueOnce(nextBinding)
    store.organizationId = 'org-2'
    organizations.next('org-2')
    scopeService.activeScope.set({ level: 'organization', organizationId: 'org-2' })
    fixture.detectChanges()
    await fixture.whenStable()
    staleBinding.next({ assistantId: 'bound-xpert' })
    staleBinding.complete()
    expect(fixture.componentInstance.isBosiConfigured()).toBe(false)

    nextBinding.next(null)
    nextBinding.complete()
    fixture.detectChanges()
    expect(fixture.componentInstance.isBosiConfigured()).toBe(false)

    assistantBindingService.get.mockReturnValue(of({ assistantId: 'bound-xpert' }))
    assistantBindingChanges$.next({ code: 'bosi', scope: 'user' })
    fixture.detectChanges()
    await fixture.whenStable()
    expect(fixture.componentInstance.isBosiConfigured()).toBe(true)

    assistantBindingService.get.mockReturnValue(new Subject())
    store.organizationId = 'org-3'
    organizations.next('org-3')
    expect(fixture.componentInstance.isBosiConfigured()).toBe(false)
  })

  it('routes the current Bosi card actions without changing the binding', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    const router = TestBed.inject(Router)
    const navigateSpy = jest.spyOn(router, 'navigate').mockResolvedValue(true)
    const navigateByUrlSpy = jest.spyOn(router, 'navigateByUrl').mockResolvedValue(true)

    fixture.componentRef.setInput('mode', 'current-card')
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-main').click()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-action--primary').click()
    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-config').click()

    expect(
      fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-config z-icon').getAttribute('zType')
    ).toContain('huge-sliders')
    expect(
      fixture.nativeElement.querySelector('.cloud-sidebar-assistants__current-action--primary z-icon')
    ).not.toBeNull()
    expect(navigateSpy).toHaveBeenCalledWith(['/chat/x', 'personal-assistant', 'c'])
    expect(navigateSpy).toHaveBeenCalledWith(['/chat/bosi', 'c'])
    expect(navigateByUrlSpy).toHaveBeenCalledWith('/chat/bosi')
  })

  it('shows only five assistants by default and expands the remaining assistants on demand', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        ...Array.from({ length: 6 }, (_, index) => ({
          id: `assistant-${index + 1}`,
          slug: `assistant-${index + 1}`,
          title: `Assistant ${index + 1}`,
          latest: true
        })),
        {
          id: 'bound-xpert',
          slug: 'personal-assistant',
          title: 'Personal Assistant',
          latest: true
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
        item.textContent.trim()
      )

    expect(names()).toEqual(['Assistant 1', 'Assistant 2', 'Assistant 3', 'Assistant 4', 'Assistant 5'])
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more-count')).toBeNull()
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more-chevron')).toBeNull()
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more').textContent).toContain(
      'XP.Assistant.MoreDigitalExperts'
    )

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more').click()
    fixture.detectChanges()

    expect(names()).toEqual(['Assistant 1', 'Assistant 2', 'Assistant 3', 'Assistant 4', 'Assistant 5', 'Assistant 6'])
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more').textContent).toContain(
      'XP.Assistant.CollapseDigitalExperts'
    )

    fixture.nativeElement.querySelector('.cloud-sidebar-assistants__more').click()
    fixture.detectChanges()

    expect(names()).toEqual(['Assistant 1', 'Assistant 2', 'Assistant 3', 'Assistant 4', 'Assistant 5'])
  })

  it('keeps the trailing drag handle separate from assistant selection and hides it when collapsed', async () => {
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    fixture.componentRef.setInput('embedded', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const host: HTMLElement = fixture.nativeElement
    const handle = host.querySelector<HTMLElement>('.cloud-sidebar-assistants__drag-handle.cdk-drag-handle')
    expect(handle?.classList).toContain('order-last')
    expect(handle?.querySelector('z-icon')?.getAttribute('zType')).toBe('huge-grip-vertical')
    const onRowClick = jest.fn()
    handle?.parentElement?.addEventListener('click', onRowClick)
    handle?.click()
    expect(onRowClick).not.toHaveBeenCalled()

    fixture.componentRef.setInput('collapsed', true)
    fixture.detectChanges()
    expect(host.querySelector('.cloud-sidebar-assistants__drag-handle')).toBeNull()
  })

  it('persists drag ordering in local storage and restores it for the same user scope', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'assistant-1',
          slug: 'assistant-1',
          title: 'Assistant 1',
          latest: true
        },
        {
          id: 'assistant-2',
          slug: 'assistant-2',
          title: 'Assistant 2',
          latest: true
        },
        {
          id: 'assistant-3',
          slug: 'assistant-3',
          title: 'Assistant 3',
          latest: true
        },
        {
          id: 'bound-xpert',
          slug: 'personal-assistant',
          title: 'Personal Assistant',
          latest: true
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.componentInstance.reorderAssistants(0, 2)
    fixture.detectChanges()

    const names = () =>
      Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
        item.textContent.trim()
      )

    expect(names()).toEqual(['Assistant 2', 'Assistant 3', 'Assistant 1'])
    expect(localStorage.getItem(ASSISTANT_ORDER_STORAGE_KEY)).toBe(
      JSON.stringify(['assistant-2', 'assistant-3', 'assistant-1'])
    )

    fixture.destroy()

    const restoredFixture = TestBed.createComponent(CloudSidebarAssistantsComponent)
    restoredFixture.detectChanges()
    await restoredFixture.whenStable()
    restoredFixture.detectChanges()

    expect(
      Array.from(restoredFixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
        item.textContent.trim()
      )
    ).toEqual(['Assistant 2', 'Assistant 3', 'Assistant 1'])
  })

  it('builds category filters from assistant tags', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'other-xpert',
          slug: 'other-assistant',
          title: 'Other Assistant',
          latest: true,
          tags: [{ name: 'Finance' }, { name: 'Support' }],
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
          latest: true,
          tags: [{ name: 'Team' }],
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
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(fixture.componentInstance.categories().map((category) => category.value)).toEqual([
      'all',
      'finance',
      'support'
    ])
    expect(
      Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__filter')).map((item) =>
        item.textContent.trim()
      )
    ).toEqual(['XP.Assistant.CategoryAll', 'Finance', 'Support'])
  })

  it('keeps the assistant section visible when the selected category no longer exists', async () => {
    assistantBindingService.get.mockReturnValue(of(null))
    assistantBindingService.getAvailableXperts.mockReturnValue(of([]))
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.componentInstance.selectCategory('missing-tag')
    fixture.detectChanges()

    expect(fixture.componentInstance.activeCategory()).toBe('all')
    expect(fixture.componentInstance.shouldRender()).toBe(true)
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants')).not.toBeNull()
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__filters')).toBeNull()
  })

  it('does not expose filters that only match the hidden current assistant', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'other-xpert',
          slug: 'other-assistant',
          title: 'Other Assistant',
          latest: true,
          tags: [{ name: 'Finance' }],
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
          latest: true,
          tags: [{ name: 'Team' }],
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
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    fixture.componentInstance.selectCategory('team')
    fixture.detectChanges()

    const names = Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
      item.textContent.trim()
    )

    expect(fixture.componentInstance.activeCategory()).toBe('all')
    expect(names).toEqual(['Other Assistant'])
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__filters')).toBeNull()
    expect(fixture.nativeElement.querySelector('.cloud-sidebar-assistants__empty')).toBeNull()
  })

  it('hides only the bound Bosi from the normal assistant list', async () => {
    assistantBindingService.getAvailableXperts.mockReturnValue(
      of([
        {
          id: 'other-xpert',
          slug: 'other-assistant',
          title: 'Other Assistant',
          latest: true
        },
        {
          id: 'bound-xpert',
          slug: 'personal-assistant',
          title: 'Personal Assistant',
          latest: true
        },
        {
          id: 'builtin-bosi',
          slug: 'bosi',
          title: 'Bosi',
          latest: true
        }
      ])
    )
    const fixture = TestBed.createComponent(CloudSidebarAssistantsComponent)

    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    const names = Array.from(fixture.nativeElement.querySelectorAll('.cloud-sidebar-assistants__name')).map((item) =>
      item.textContent.trim()
    )

    expect(names).toEqual(['Other Assistant', 'Bosi'])
  })
})
