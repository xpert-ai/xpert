import { TranslateModule } from '@ngx-translate/core'
import { TestBed } from '@angular/core/testing'
import { DefaultUrlSerializer, NavigationEnd, Router, type UrlTree } from '@angular/router'
import { SettingsNavigationService } from '../setting/settings-navigation.service'
import { Store } from '@cloud/app/@core/state'
import { BehaviorSubject, Subject } from 'rxjs'
import { CloudSidebarMenuComponent } from './cloud-sidebar-menu.component'
import { CloudMenuItem } from './cloud-sidebar-menu.types'
import { BosiConversationStartIntentService } from '../chat/bosi/bosi-conversation-start-intent.service'

describe('CloudSidebarMenuComponent workspace navigation', () => {
  const router = {
    events: new Subject(),
    url: '/chat/bosi/c/thread-1',
    isActive: jest.fn(() => false),
    createUrlTree: jest.fn(([path]: string[], options: { queryParams: object }) => {
      const tree = new DefaultUrlSerializer().parse(path)
      tree.queryParams = options.queryParams
      return tree
    }),
    navigateByUrl: jest.fn((_url: string | UrlTree) => Promise.resolve(true))
  }
  const store = {
    userRolePermissions$: new BehaviorSubject([]),
    hasPermission: () => true,
    selectedWorkspace$: new BehaviorSubject({ id: 'workspace-1' }),
    workspaceId$: new BehaviorSubject('workspace-1')
  }

  beforeEach(() => {
    router.navigateByUrl.mockClear()
    router.url = '/chat/bosi/c/thread-1'

    TestBed.configureTestingModule({
      imports: [CloudSidebarMenuComponent, TranslateModule.forRoot()],
      providers: [
        { provide: SettingsNavigationService, useValue: { groups: () => [{ items: [{ path: 'account/profile' }] }] } },
        { provide: Router, useValue: router },
        { provide: Store, useValue: store }
      ]
    }).overrideComponent(CloudSidebarMenuComponent, {
      set: {
        imports: [],
        template: ''
      }
    })
  })

  it.each([
    ['evolution', '/agent-evolution/overview'],
    ['plugins', '/plugins?category=plugins'],
    ['mcp', '/operations?section=services'],
    ['models', '/copilot/basic'],
    ['approvals', '/xpert-access-requests'],
    ['settings', '/settings/account/profile']
  ] as const)('opens the default authorized page for the %s primary menu', async (panel, expected) => {
    const component = TestBed.createComponent(CloudSidebarMenuComponent).componentInstance
    const item: CloudMenuItem = { title: panel, link: '/unused', data: { panel } }
    component.openPrimaryMenu(new MouseEvent('click'), item)
    await Promise.resolve()
    const target = router.navigateByUrl.mock.calls.at(-1)?.[0]
    expect(typeof target === 'string' ? target : new DefaultUrlSerializer().serialize(target!)).toBe(expected)
    router.navigateByUrl.mockClear()
    component.openPrimaryMenu(new MouseEvent('click'), { ...item, hidden: true })
    expect(router.navigateByUrl).not.toHaveBeenCalled()
  })

  it.each([
    ['skills', '/xpert/w/workspace-1/bosi-skills'],
    ['connectors', '/explore?tab=connectors&workspaceId=workspace-1'],
    ['files', '/xpert/w/workspace-1/files'],
    ['knowledges', '/xpert/w/workspace-1/bosi-knowledges']
  ] as const)('navigates the %s entry to its own destination', async (section, expectedUrl) => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    const component = fixture.componentInstance
    const item = {
      title: section,
      link: '/chat/bosi/c/thread-1',
      data: { workspaceSection: section }
    } as CloudMenuItem
    const event = new MouseEvent('click')
    const preventDefault = jest.spyOn(event, 'preventDefault')

    component.onMenuClick(event, item)
    await Promise.resolve()

    expect(preventDefault).toHaveBeenCalled()
    expect(router.navigateByUrl).toHaveBeenCalledWith(expectedUrl)
  })

  it('marks the settings View instead of the current task and ignores unavailable shortcuts', () => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    fixture.componentRef.setInput('menus', [])
    const component = fixture.componentInstance
    const item: CloudMenuItem = {
      title: 'Assistant settings',
      data: { viewKey: 'platform.assistant-settings__settings' }
    }
    router.url = '/chat/bosi/c/thread-1?view=platform.assistant-settings__settings'
    router.events.next(new NavigationEnd(1, router.url, router.url))
    expect(component.routerLinkFor(item)).toBeNull()
    expect(component.isActive(item)).toBe(true)
    expect(component.bosiActive()).toBe(true)
    expect(
      component.isActive({ title: 'New task', link: '/chat/bosi/c', data: { action: 'newBosiConversation' } })
    ).toBe(false)
    component.onChildClick(new MouseEvent('click'), item)
    expect(router.navigateByUrl).not.toHaveBeenCalled()
  })

  it.each([
    '/chat/bosi/c?view=platform.workspace-files__files&viewLayout=maximized',
    '/chat/bosi/c/thread-1?view=spaces.views__spaces.workspace',
    '/xpert/w/workspace-2/files',
    '/xpert/w?section=files'
  ])('marks Bosi and the library, never a new task or workspace, for %s', (url) => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    fixture.componentRef.setInput('menus', [])
    const component = fixture.componentInstance
    router.url = url
    router.events.next(new NavigationEnd(1, url, url))
    expect(component.bosiActive()).toBe(true)
    expect(component.isActive({ title: 'Library', data: { viewKey: 'platform.workspace-files__files' } })).toBe(true)
    expect(
      component.isActive({ title: 'New task', link: '/chat/bosi/c', data: { action: 'newBosiConversation' } })
    ).toBe(false)
    expect(component.isActive({ title: 'Workspace', link: '/xpert', data: { sidebarSection: 'workspaces' } })).toBe(
      false
    )
  })

  it.each(['knowledgebase_workbench', 'knowledgebase_workbench__knowledgebase_workbench'])(
    'keeps the Bosi knowledge entry active for %s, including citation links',
    (key) => {
      const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
      fixture.componentRef.setInput('menus', [])
      const component = fixture.componentInstance
      router.url = `/chat/bosi/c/thread-1?view=${key}&viewLayout=maximized`
      router.events.next(new NavigationEnd(1, router.url, router.url))
      expect(
        component.isActive({
          title: 'Knowledgebase',
          data: { viewKey: 'knowledgebase_workbench__knowledgebase_workbench' }
        })
      ).toBe(true)
      expect(
        component.isActive({ title: 'New task', link: '/chat/bosi/c', data: { action: 'newBosiConversation' } })
      ).toBe(false)
      expect(component.isActive({ title: 'Library', data: { viewKey: 'platform.workspace-files__files' } })).toBe(false)
    }
  )

  it('opens Explore without a tab or workspace redirect', async () => {
    const component = TestBed.createComponent(CloudSidebarMenuComponent).componentInstance
    component.openPrimaryMenu(new MouseEvent('click'), {
      title: 'Explore',
      link: '/explore',
      data: { sidebarSection: 'explore', panel: 'explore' }
    })
    await Promise.resolve()
    expect(router.navigateByUrl).toHaveBeenCalledWith('/explore')
  })

  it.each([
    ['/explore?catalog=applications&search=test', false],
    ['/chat/bosi/c', true]
  ] as const)('keeps the current page when opening the Explore panel from %s (mobile=%s)', (url, mobile) => {
    router.url = url
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    fixture.componentRef.setInput('isMobile', mobile)
    fixture.componentInstance.openPrimaryMenu(new MouseEvent('click'), {
      title: 'Explore',
      link: '/explore',
      data: { sidebarSection: 'explore', panel: 'explore' }
    })
    expect(router.navigateByUrl).not.toHaveBeenCalled()
  })

  it.each([
    ['/explore?tab=skills', 'Explore'],
    ['/explore/templates/123#details', 'Explore'],
    ['/explore/apps/assistant', 'Explore'],
    ['/xpert/w?section=connectors', 'Explore'],
    ['/xpert/w/workspace-1/bosi-skills', 'Explore'],
    ['/xpert/w/workspace-1/bosi-connectors?search=github', 'Explore'],
    ['/xpert/w/workspace-1/skills', 'Workspace'],
    ['/xpert/w/workspace-1/connectors', 'Workspace'],
    ['/xpert/w/workspace-1', 'Workspace']
  ])('keeps only the owning primary destination active on %s', (url, title) => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    const component = fixture.componentInstance
    const items: CloudMenuItem[] = [
      { title: 'Explore', link: '/explore', data: { sidebarSection: 'explore', panel: 'explore' } },
      { title: 'Workspace', link: '/xpert', pathMatch: 'prefix', data: { sidebarSection: 'workspaces' } }
    ]
    fixture.componentRef.setInput('menus', [
      ...items,
      { title: 'New task', link: '/chat/bosi/c', data: { action: 'newBosiConversation' } }
    ])
    router.url = url
    router.events.next(new NavigationEnd(1, url, url))
    router.isActive.mockReturnValue(url.startsWith('/xpert/'))
    expect(items.filter((item) => component.isActive(item)).map((item) => item.title)).toEqual([title])
    expect(component.bosiActive()).toBe(false)
    router.isActive.mockReturnValue(false)
  })

  it('marks an explicit new conversation before navigating away from an existing thread', async () => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    const component = fixture.componentInstance
    const intent = TestBed.inject(BosiConversationStartIntentService)
    const requestId = intent.requestId()
    const event = new MouseEvent('click')

    component.onMenuClick(event, {
      title: 'New task',
      link: '/chat/bosi/c',
      data: { action: 'newBosiConversation' }
    } as CloudMenuItem)
    await Promise.resolve()

    expect(intent.requestId()).toBe(requestId + 1)
    expect(router.navigateByUrl).toHaveBeenCalledWith('/chat/bosi/c')
  })
  it('selects only the owning entry for task, assistant and settings routes', () => {
    const fixture = TestBed.createComponent(CloudSidebarMenuComponent)
    const component = fixture.componentInstance
    const task = {
      title: 'New task',
      link: '/chat/bosi/c',
      data: { action: 'newBosiConversation' }
    } satisfies CloudMenuItem
    const assistant = {
      title: 'Assistant',
      link: '/chat/bosi/assistant',
      data: { activePathPrefixes: ['/chat/bosi/assistant', '/chat/bosi/settings'] }
    } satisfies CloudMenuItem
    for (const [url, taskActive] of [
      ['/chat/bosi/c', true],
      ['/chat/bosi/c/thread-1', true],
      ['/chat/bosi/assistant', false],
      ['/chat/bosi/assistant/thread-2', false],
      ['/chat/bosi/settings', false]
    ] as const) {
      router.url = url
      router.events.next(new NavigationEnd(1, url, url))
      expect(component.isActive(task)).toBe(taskActive)
      expect(component.isActive(assistant)).toBe(!taskActive)
    }
  })
})
