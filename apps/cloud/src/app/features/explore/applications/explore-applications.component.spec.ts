import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { BehaviorSubject, Subject, of, throwError } from 'rxjs'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { PluginApplicationService, type ApplicationCard } from '@cloud/app/@core/services/plugin-application.service'
import { MarketplacePluginActivation, type PluginActivation } from './marketplace-plugin-activation'
import { Store } from '@cloud/app/@core/state'
import { ExploreApplicationsComponent } from './explore-applications.component'

jest.mock('@cloud/app/@core', () => ({ resolveI18nText: jest.requireActual('@xpert-ai/contracts').resolveI18nText }))
jest.mock('@cloud/app/@core/providers/translate', () => ({ injectLanguage: () => signal('en') }))
jest.mock('@cloud/app/@shared/avatar', () => ({ IconComponent: class {} }))

describe('Explore application actions', () => {
  async function render(
    permissions = [AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.XPERT_EDIT],
    tenant = false,
    cards: ApplicationCard[] = []
  ) {
    const grants = new BehaviorSubject(permissions)
    const scope = { key: signal('org-a'), isTenant: signal(tenant), organizationName: signal('Acme') }
    const api = {
      getCards: jest.fn(() => of(cards)),
      managementList: jest.fn(() => of({ cards, unavailable: [{ appName: 'old', pluginName: 'plugin' }] })),
      getCardImages: jest.fn(() => of({ cover: '/app/screenshot.webp', icon: null })),
      getMarketplaceApplications: jest.fn(() =>
        of({ items: [{ name: 'pkg', level: 'organization', contributions: [{ name: 'app', type: 'app' }] }] })
      )
    }
    const confirm = jest.fn(() => of(true))
    const progress = signal<Record<string, PluginActivation>>({})
    const setup = {
      progress,
      install: jest.fn(async () => true)
    }
    const store = {
      userRolePermissions$: grants,
      hasPermission: (key: AIPermissionsEnum) => grants.value.includes(key)
    }
    TestBed.configureTestingModule({
      imports: [ExploreApplicationsComponent, TranslateModule.forRoot()],
      providers: [
        { provide: Store, useValue: store },
        { provide: PluginApplicationService, useValue: api },
        { provide: ApplicationScopeService, useValue: scope },
        { provide: ZardAlertDialogService, useValue: { confirm } },
        { provide: Router, useValue: { navigate: jest.fn() } }
      ]
    }).overrideComponent(ExploreApplicationsComponent, {
      set: { imports: [], template: '', providers: [{ provide: MarketplacePluginActivation, useValue: setup }] }
    })
    const fixture = TestBed.createComponent(ExploreApplicationsComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    const component = fixture.componentInstance
    return { fixture, component, api, confirm, setup, scope, grants, router: TestBed.inject(Router) }
  }

  const pluginName = '@xpert-ai/plugin-live-dashboard'
  const appName = 'live-dashboard'
  const id = pluginName + ':' + appName
  const featured: ApplicationCard = {
    hasCardImages: true,
    imageRevision: 'v1',
    application: {
      id,
      pluginName,
      appName,
      displayName: 'Dashboard',
      scope: 'organization',
      config: { scope: 'organization' }
    },
    status: { appId: id, status: 'ready' },
    marketplace: { tags: [] }
  }

  it('checks expert access before opening a ready organization application', async () => {
    const card: ApplicationCard = {
      ...featured,
      status: {
        ...featured.status,
        initializationAccess: 'allowed',
        installationScope: 'organization',
        assistantSlug: 'active'
      }
    }
    const { component, grants, router } = await render(undefined, false, [card])
    const row = component.directory().featured[0]
    expect(component.canReconfigure(row)).toBe(false)
    component.details(row, true)
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', appName], {
      queryParams: { plugin: pluginName, setup: 1, installationScope: 'organization' }
    })
    await component.run(row)
    expect(router.navigate).toHaveBeenLastCalledWith(['/explore/apps', appName], {
      queryParams: { plugin: pluginName, installationScope: 'organization' }
    })
    grants.next([])
    expect(component.canReconfigure(row)).toBe(false)
  })

  it('keeps the exact management scope when switching and opens details without preparing a workspace', async () => {
    const { fixture, component, router, api } = await render(undefined, false, [featured])
    for (const installationScope of ['organization', 'personal']) {
      fixture.componentRef.setInput('installationScope', installationScope)
      fixture.detectChanges()
      await fixture.whenStable()
      expect(api.managementList).toHaveBeenLastCalledWith(installationScope)
      expect(component.unavailable()).toEqual([{ appName: 'old', pluginName: 'plugin' }])
      expect(component.directory().featured).toHaveLength(0)
      const row = component.rows()[0]
      expect(component.action(row)).toBe('XP.Explore.Lifecycle.Manage')
      await component.run(row)
      expect(router.navigate).toHaveBeenLastCalledWith(['/explore/apps', appName], {
        queryParams: { plugin: pluginName, installationScope }
      })
    }
    expect(api.getMarketplaceApplications).toHaveBeenCalledTimes(1)
  })

  it('does not load management data for a tenant scope or after permission loss', async () => {
    const { fixture, component, api, grants } = await render(undefined, true)
    fixture.componentRef.setInput('installationScope', 'organization')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(component.needsOrganization()).toBe(true)
    grants.next([])
    fixture.detectChanges()
    expect(component.management()).toBeNull()
    expect(api.managementList).not.toHaveBeenCalled()
  })

  it('shares the real cover across filters and refreshes it for a new image revision', async () => {
    const { component, api } = await render(undefined, false, [featured])
    const row = component.directory().featured[0]
    const receive = jest.fn()
    expect(api.getCardImages).not.toHaveBeenCalled()
    component.coverFor(row).subscribe(receive)
    expect(receive).toHaveBeenCalledWith('/app/screenshot.webp')
    expect(api.getCardImages).toHaveBeenCalledWith(pluginName, appName)
    component.state.set('ready')
    expect(component.directory().featured).toHaveLength(0)
    component.reset()
    component.coverFor(component.directory().featured[0]).subscribe(receive)
    expect(api.getCardImages).toHaveBeenCalledTimes(1)
    component.coverFor({ ...row, card: { ...featured, imageRevision: 'v2' } }).subscribe(receive)
    expect(api.getCardImages).toHaveBeenCalledTimes(2)
  })

  it('keeps an app accessible when its cover request fails', async () => {
    const { component, api } = await render(undefined, false, [featured])
    api.getCardImages.mockReturnValue(throwError(() => new Error('unavailable')))
    component.coverFor(component.directory().featured[0]).subscribe()
    expect(component.directory().featured).toHaveLength(0)
    expect(component.directory().groups.flatMap((group) => group.rows.map((row) => row.item.id))).toContain(id)
    expect(component.partialFailure()).toBe(false)
  })

  it.each([AIPermissionsEnum.APPLICATION_INSTALL, AIPermissionsEnum.XPERT_EDIT])(
    'does not request the marketplace with just %s',
    async (permission) => {
      const { api, component } = await render([permission])
      expect(api.getCards).toHaveBeenCalledTimes(1)
      expect(api.getMarketplaceApplications).not.toHaveBeenCalled()
      expect(component.rows()).toEqual([])
    }
  )
  it('hides pending initialization after permission loss while keeping ready assistants available', async () => {
    const ready: ApplicationCard = {
      application: {
        id: 'p:assistant',
        pluginName: 'p',
        appName: 'assistant',
        displayName: 'Assistant',
        scope: 'organization',
        config: { scope: 'organization' }
      },
      status: { appId: 'p:assistant', status: 'ready', assistantSlug: 'active' },
      marketplace: { tags: [] }
    }
    const pending: ApplicationCard = {
      ...ready,
      application: { ...ready.application, id: 'p:pending', appName: 'pending' },
      status: { appId: 'p:pending', status: 'not_installed', initializationAccess: 'allowed' }
    }
    const { component, grants, router } = await render(undefined, false, [ready, pending])
    const setupRow = component.rows().find((r) => r.card === pending)
    if (!setupRow) throw new Error('Expected a loaded application requiring setup')
    await component.run(setupRow)
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'pending'], {
      queryParams: { plugin: 'p', setup: 1, installationScope: 'organization' }
    })
    grants.next([])
    expect(component.rows().map((r) => r.item.id)).toEqual(['p:assistant'])
    await component.run(component.rows()[0])
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'assistant'], {
      queryParams: { plugin: 'p', installationScope: 'organization' }
    })
  })

  it('skips the installation directory in tenant scope', async () => {
    const { api } = await render(undefined, true)
    expect(api.getMarketplaceApplications).not.toHaveBeenCalled()
  })
  it('separates plugin confirmation from application setup and prevents duplicate submissions', async () => {
    const { component, confirm, setup, router } = await render()
    const row = component.rows()[0]
    await Promise.all([component.run(row), component.run(row)])
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(setup.install).toHaveBeenCalledTimes(1)
    expect(setup.install).toHaveBeenCalledWith(row.item, expect.any(Function))
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', row.item.appName], {
      queryParams: { plugin: row.item.pluginName, setup: 1 }
    })
  })
  it.each(['cancel', 'switch', 'revoke'])('does not install after %s during confirmation', async (reason) => {
    const { component, confirm, setup, grants, scope } = await render()
    const choice = new Subject<boolean>()
    confirm.mockReturnValue(choice)
    const operation = component.run(component.rows()[0])
    if (reason === 'switch') scope.key.set('org-b')
    if (reason === 'revoke') grants.next([])
    choice.next(reason !== 'cancel')
    await operation
    expect(setup.install).not.toHaveBeenCalled()
    if (reason === 'revoke') expect(component.rows()).toEqual([])
  })
})
