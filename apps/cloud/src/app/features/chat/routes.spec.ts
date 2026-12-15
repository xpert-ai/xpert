jest.mock('./bosi/bosi-assistant-settings.component', () => ({
  BosiAssistantSettingsComponent: class BosiAssistantSettingsComponent {}
}))

jest.mock('../../@core', () => ({
  AiFeatureEnum: {
    FEATURE_XPERT: 'FEATURE_XPERT',
    FEATURE_XPERT_BOSI: 'FEATURE_XPERT_BOSI'
  },
  AssistantBindingScope: {
    USER: 'user'
  },
  AssistantCode: {
    BOSI: 'bosi'
  },
  AssistantBindingService: class AssistantBindingService {},
  Store: class Store {
    organizationId = 'org-1'
    user$ = {
      pipe: () => ({})
    }

    hasFeatureEnabled() {
      return true
    }
  }
}))

jest.mock('./xpert/xpert.component', () => ({
  ChatXpertComponent: class ChatXpertComponent {}
}))

jest.mock('./xpert-workbench/xpert-workbench.component', () => ({
  ChatXpertWorkbenchComponent: class ChatXpertWorkbenchComponent {}
}))

jest.mock('./bosi/bosi.component', () => ({
  BosiComponent: class BosiComponent {}
}))

jest.mock('./bosi/bosi-overview.component', () => ({
  BosiOverviewComponent: class BosiOverviewComponent {}
}))

jest.mock('./bosi/bosi-conversation-pane.component', () => ({
  BosiConversationRouteComponent: class BosiConversationRouteComponent {}
}))

jest.mock('./tasks/tasks.component', () => ({
  ChatTasksComponent: class ChatTasksComponent {}
}))

jest.mock('./home/home.component', () => ({
  ChatHomeComponent: class ChatHomeComponent {}
}))

jest.mock('@cloud/app/@core/state', () => ({
  CurrentUserHydrationService: class CurrentUserHydrationService {}
}))

import { Injector, runInInjectionContext } from '@angular/core'
import {
  ActivatedRouteSnapshot,
  CanActivateFn,
  convertToParamMap,
  Route,
  Router,
  RouterStateSnapshot,
  UrlSegment,
  UrlSegmentGroup
} from '@angular/router'
import { Observable, firstValueFrom, isObservable, of, throwError } from 'rxjs'
import { ChatGroupService } from '../../@core/services/chat-group.service'
import { CurrentUserHydrationService } from '@cloud/app/@core/state'
import { routes } from './routes'
import { ChatXpertComponent } from './xpert/xpert.component'
import { ChatXpertWorkbenchComponent } from './xpert-workbench/xpert-workbench.component'
import { BosiConversationRouteComponent } from './bosi/bosi-conversation-pane.component'
import { BosiComponent } from './bosi/bosi.component'
import { BosiOverviewComponent } from './bosi/bosi-overview.component'

const { AssistantBindingService, Store } = jest.requireMock('../../@core') as {
  AssistantBindingService: new (...args: any[]) => unknown
  Store: new (...args: any[]) => unknown
}
describe('chat routes', () => {
  const children = routes[0].children ?? []
  let injector: Injector
  let store: {
    organizationId: string | null
    user$: Observable<{ tenant: { featureOrganizations: unknown[] } }>
    hasFeatureEnabled: jest.Mock
  }
  let assistantBindingService: {
    get: jest.Mock
    getAvailableXperts: jest.Mock
  }
  let router: {
    createUrlTree: jest.Mock
    parseUrl: jest.Mock
  }
  let currentUserHydrationService: {
    getFeatureHydration: jest.Mock
  }
  const groups = { list: jest.fn(), conversationRoute: jest.fn() }

  it('redirects old Bosi bookmarks without losing the conversation, query or fragment', async () => {
    const alias = children.find((route) => route.matcher)
    const segments = ['clawxpert', 'assistant', 'thread-1'].map((path) => new UrlSegment(path, {}))
    expect(alias.matcher(segments, new UrlSegmentGroup([], {}), alias)?.consumed).toEqual(segments)
    const guard = alias.canActivate[0] as CanActivateFn
    const result = runInInjectionContext(injector, () =>
      guard(
        {} as ActivatedRouteSnapshot,
        { url: '/chat/clawxpert/assistant/thread-1?onboarding=clawxpert#message' } as RouterStateSnapshot
      )
    )
    expect(await firstValueFrom(result as Observable<string>)).toBe(
      '/chat/bosi/assistant/thread-1?onboarding=clawxpert#message'
    )
  })

  beforeEach(() => {
    store = {
      organizationId: 'org-1',
      user$: of({
        tenant: {
          featureOrganizations: []
        }
      }),
      hasFeatureEnabled: jest.fn(() => true)
    }
    assistantBindingService = {
      get: jest.fn(() => of(null)),
      getAvailableXperts: jest.fn(() => of([]))
    }
    router = {
      parseUrl: jest.fn((value) => value),
      createUrlTree: jest.fn((commands: string[]) => commands[0])
    }
    currentUserHydrationService = {
      getFeatureHydration: jest.fn().mockResolvedValue({ id: 'user-1' })
    }
    groups.list.mockReset().mockReturnValue(of([]))
    groups.conversationRoute.mockReset().mockReturnValue(of(['/chat/x', 'primary', 'c', 'group-thread']))

    injector = Injector.create({
      providers: [
        { provide: Store, useValue: store },
        { provide: AssistantBindingService, useValue: assistantBindingService },
        { provide: Router, useValue: router },
        { provide: ChatGroupService, useValue: groups },
        { provide: CurrentUserHydrationService, useValue: currentUserHydrationService }
      ]
    })
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  it('redirects deprecated /chat/x/common to Bosi', () => {
    const route = children.find((item) => item.path === 'x/common')

    expect(route?.redirectTo).toBe('/chat/bosi')
  })

  it('redirects legacy common conversation urls to Bosi', () => {
    const route = children.find((item) => item.path === 'x/common/c/:id')

    expect(route?.redirectTo).toBe('/chat/bosi')
  })

  it('redirects /chat/x/welcome to Bosi', () => {
    const route = children.find((item) => item.path === 'x/welcome')

    expect(route?.redirectTo).toBe('/chat/bosi')
  })

  it('keeps /chat/c/:id on the legacy chat xpert component', () => {
    const route = children.find((item) => item.path === 'c/:id')

    expect(route?.component).toBe(ChatXpertComponent)
  })

  it('keeps old group URLs as redirects without a page component', () => {
    const route = children.find((item) => item.path === 'groups/:groupId')
    expect(route?.component).toBeUndefined()
    expect(route?.loadComponent).toBeUndefined()
    expect(route?.canActivate).toHaveLength(2)
  })

  async function redirectGroup(path: string, groupId?: string) {
    const route = children.find((item) => item.path === path)
    const guard = route?.canActivate?.[1] as CanActivateFn
    const snapshot = { paramMap: convertToParamMap(groupId ? { groupId } : {}) } as ActivatedRouteSnapshot
    const result = runInInjectionContext(injector, () => guard(snapshot, {} as RouterStateSnapshot))
    return isObservable(result) ? firstValueFrom(result) : result
  }

  it('redirects legacy group links to the shared conversation route', async () => {
    await redirectGroup('groups/:groupId', 'group')
    expect(groups.conversationRoute).toHaveBeenCalledWith('group')
    expect(router.createUrlTree).toHaveBeenCalledWith(['/chat/x', 'primary', 'c', 'group-thread'])
  })

  it('redirects the old groups index to its first accessible unarchived conversation', async () => {
    groups.list.mockReturnValue(
      of([
        { id: 'archived', archived: true },
        { id: 'active', archived: false }
      ])
    )
    await redirectGroup('groups')
    expect(groups.conversationRoute).toHaveBeenCalledWith('active')
  })

  it('does not mount a group when the legacy link is inaccessible', async () => {
    groups.conversationRoute.mockReturnValue(throwError(() => new Error('Membership required')))
    await redirectGroup('groups/:groupId', 'group')
    expect(router.createUrlTree).toHaveBeenCalledWith(['/chat/bosi'])
  })

  it('redirects assistant entry urls to ChatKit while preserving view context and fragments', () => {
    const route = children.find((item) => item.path === 'x/:name')
    const redirect = route?.redirectTo
    if (typeof redirect !== 'function') throw new Error('Expected an assistant entry redirect')
    const queryParams = { view: 'pbom_library', viewSelection: 'pbom-1', viewParameters: '{"tab":"features"}' }

    runInInjectionContext(injector, () =>
      redirect({
        params: { name: 'document-bom-masterdata-v060-20260907' },
        queryParams,
        fragment: 'features',
        routeConfig: route,
        url: [],
        outlet: 'primary',
        data: {},
        title: undefined
      })
    )

    expect(router.createUrlTree).toHaveBeenCalledWith(['/chat/x', 'document-bom-masterdata-v060-20260907', 'c'], {
      queryParams,
      fragment: 'features'
    })
    expect(route?.pathMatch).toBe('full')
    expect(route?.component).toBeUndefined()
  })

  it('routes direct xpert workbench urls to the ChatKit workbench component', () => {
    const route = children.find((item) => item.matcher && item.component === ChatXpertWorkbenchComponent)
    const entryMatch = route?.matcher?.(
      [new UrlSegment('x', {}), new UrlSegment('sales', {}), new UrlSegment('c', {})],
      new UrlSegmentGroup([], {}),
      {} as Route
    )
    const threadMatch = route?.matcher?.(
      [new UrlSegment('x', {}), new UrlSegment('sales', {}), new UrlSegment('c', {}), new UrlSegment('thread-1', {})],
      new UrlSegmentGroup([], {}),
      {} as Route
    )

    expect(route?.component).toBe(ChatXpertWorkbenchComponent)
    expect(route?.canActivate).toHaveLength(2)
    expect(entryMatch?.posParams?.['name']?.path).toBe('sales')
    expect(entryMatch?.posParams?.['threadId']).toBeUndefined()
    expect(threadMatch?.posParams?.['name']?.path).toBe('sales')
    expect(threadMatch?.posParams?.['threadId']?.path).toBe('thread-1')
  })

  it('removes chat project routes from /chat', () => {
    expect(children.some((item) => item.path === 'p')).toBe(false)
    expect(children.some((item) => item.path === 'p/:id')).toBe(false)
  })

  it('routes /chat/bosi to the Bosi page', () => {
    const route = children.find((item) => item.path === 'bosi')
    const conversationRoute = route?.children?.find((item) => !!item.matcher)
    const matchedRoute = conversationRoute?.matcher?.(
      [new UrlSegment('c', {}), new UrlSegment('thread-1', {})],
      new UrlSegmentGroup([], {}),
      {} as Route
    )

    expect(route?.component).toBe(BosiComponent)
    expect(route?.canActivate).toBeUndefined()
    expect(route?.canActivateChild).toHaveLength(1)
    expect(route?.children?.find((item) => item.path === '')?.redirectTo).toBe('c')
    expect(route?.children?.find((item) => item.path === 'settings')?.redirectTo).toBe('c')
    expect(route?.children?.some((item) => item.component === BosiOverviewComponent)).toBe(false)
    expect(conversationRoute?.component).toBe(BosiConversationRouteComponent)
    expect(matchedRoute?.posParams?.threadId?.path).toBe('thread-1')
  })

  it('uses separate assistant routes while the shell owns both conversation panes', () => {
    const route = children.find((item) => item.path === 'bosi')
    expect(route.children.find((item) => item.path === 'assistant')?.component).toBe(BosiConversationRouteComponent)
    expect(route.children.find((item) => item.path === 'assistant/:threadId')?.component).toBe(
      BosiConversationRouteComponent
    )
  })

  it('redirects /chat to the default Bosi conversation when a valid binding exists', async () => {
    assistantBindingService.get.mockReturnValue(of({ assistantId: 'assistant-1' }))
    assistantBindingService.getAvailableXperts.mockReturnValue(of([{ id: 'assistant-1' }]))

    const route = children.find((item) => item.path === '' && item.canActivate?.length)
    const guard = route?.canActivate?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(currentUserHydrationService.getFeatureHydration).toHaveBeenCalledWith({ skipSessionCache: true })
    expect(result).toBe('/chat/bosi/c')
  })

  it('redirects /chat to the Bosi setup page when the binding is missing or orphaned', async () => {
    assistantBindingService.get.mockReturnValue(of({ assistantId: 'assistant-1' }))
    assistantBindingService.getAvailableXperts.mockReturnValue(of([{ id: 'assistant-2' }]))

    const route = children.find((item) => item.path === '' && item.canActivate?.length)
    const guard = route?.canActivate?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(currentUserHydrationService.getFeatureHydration).toHaveBeenCalledWith({ skipSessionCache: true })
    expect(result).toBe('/chat/bosi')
  })

  it('redirects /chat to Bosi even when Bosi availability must be resolved by the child guard', async () => {
    store.hasFeatureEnabled.mockImplementation((feature: string) => feature === 'FEATURE_XPERT')

    const route = children.find((item) => item.path === '' && item.canActivate?.length)
    const guard = route?.canActivate?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(result).toBe('/chat/bosi')
    expect(assistantBindingService.get).not.toHaveBeenCalled()
  })

  it('guards direct Bosi child routes to Explore when the feature is unavailable', async () => {
    store.hasFeatureEnabled.mockImplementation((feature: string) => feature === 'FEATURE_XPERT')

    const route = children.find((item) => item.path === 'bosi')
    const guard = route?.canActivateChild?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(currentUserHydrationService.getFeatureHydration).toHaveBeenCalledWith({ skipSessionCache: true })
    expect(result).toBe('/explore')
  })

  it('guards direct Bosi child routes to Explore when feature hydration fails', async () => {
    currentUserHydrationService.getFeatureHydration.mockRejectedValue(new Error('hydration failed'))

    const route = children.find((item) => item.path === 'bosi')
    const guard = route?.canActivateChild?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(result).toBe('/explore')
  })

  it('guards direct Bosi child routes to Explore when feature hydration stays pending', async () => {
    jest.useFakeTimers()
    currentUserHydrationService.getFeatureHydration.mockReturnValue(new Promise(() => {}))

    const route = children.find((item) => item.path === 'bosi')
    const guard = route?.canActivateChild?.[0] as () => any
    const result = runInInjectionContext(injector, () => firstValueFrom(guard()))

    jest.advanceTimersByTime(3000)

    await expect(result).resolves.toBe('/explore')
  })

  it('redirects /chat to Bosi when feature hydration fails', async () => {
    currentUserHydrationService.getFeatureHydration.mockRejectedValue(new Error('hydration failed'))

    const route = children.find((item) => item.path === '' && item.canActivate?.length)
    const guard = route?.canActivate?.[0] as () => any
    const result = await runInInjectionContext(injector, () => firstValueFrom(guard()))

    expect(result).toBe('/chat/bosi')
    expect(store.hasFeatureEnabled).not.toHaveBeenCalled()
    expect(assistantBindingService.get).not.toHaveBeenCalled()
  })

  it('redirects /chat to Bosi when feature hydration stays pending', async () => {
    jest.useFakeTimers()
    currentUserHydrationService.getFeatureHydration.mockReturnValue(new Promise(() => {}))

    const route = children.find((item) => item.path === '' && item.canActivate?.length)
    const guard = route?.canActivate?.[0] as () => any
    const result = runInInjectionContext(injector, () => firstValueFrom(guard()))

    jest.advanceTimersByTime(3000)

    await expect(result).resolves.toBe('/chat/bosi')
    expect(store.hasFeatureEnabled).not.toHaveBeenCalled()
    expect(assistantBindingService.get).not.toHaveBeenCalled()
  })

  it('redirects unknown chat routes to Bosi', () => {
    const route = children.find((item) => item.path === '**')

    expect(route?.redirectTo).toBe('bosi')
  })
})
