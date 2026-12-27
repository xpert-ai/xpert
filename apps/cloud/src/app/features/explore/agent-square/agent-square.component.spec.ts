import { Dialog } from '@angular/cdk/dialog'
import { signal, WritableSignal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import { of, Subject } from 'rxjs'

jest.mock('@cloud/app/@core', () => {
  class XpertMarketplaceService {}
  class PluginApplicationService {}
  class XpertTemplateService {}

  return {
    getPluginApplicationScopes: jest.requireActual('@xpert-ai/contracts').getPluginApplicationScopes,
    getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : `${error}`),
    injectToastr: () => ({ error: jest.fn(), success: jest.fn() }),
    resolveI18nText: (value: unknown) => {
      if (typeof value === 'string') return value
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const englishUs = Reflect.get(value, 'en-US')
        const english = Reflect.get(value, 'en')
        const chinese = Reflect.get(value, 'zh-Hans')
        return [englishUs, english, chinese].find((item): item is string => typeof item === 'string') ?? null
      }
      return null
    },
    XpertMarketplaceBusinessCategories: ['sales', 'business-operations'],
    XpertMarketplaceCollaborationModes: ['single-agent', 'multi-agent', 'human-in-loop'],
    XpertMarketplaceTechnicalCategories: ['knowledge-retrieval', 'tool-calling', 'workflow'],
    PluginApplicationService,
    XpertMarketplaceService,
    XpertTemplateService,
    XpertTypeEnum: { Agent: 'agent', Copilot: 'copilot' }
  }
})

jest.mock('@cloud/app/@shared/avatar', () => ({
  EmojiAvatarComponent: class EmojiAvatarComponent {},
  IconComponent: class IconComponent {}
}))

jest.mock('@xpert-ai/headless-ui', () => ({
  linkedModel: (options: { compute: () => unknown; update: (value: unknown) => void }) => {
    const state = signal(options.compute())
    const setState = state.set.bind(state)
    state.set = (value: unknown) => {
      setState(value)
      options.update(value)
    }
    return state
  },
  ZardMenuImports: [],
  ZardCardImports: [],
  ZardTableImports: [],
  ZardButtonComponent: class ZardButtonComponent {},
  ZardIconComponent: class ZardIconComponent {}
}))

jest.mock('ngxtension/inject-query-params', () => ({
  injectQueryParams: () => signal(null)
}))

jest.mock('../../xpert/xpert', () => ({
  XpertNewBlankComponent: class XpertNewBlankComponent {}
}))

jest.mock('@cloud/app/@core/services/application-scope.service', () => ({
  ApplicationScopeService: class ApplicationScopeService {}
}))
jest.mock('../directory/directory.component', () => ({ ExploreDirectoryComponent: class ExploreDirectoryComponent {} }))

jest.mock('./access-request-dialog.component', () => ({
  AgentSquareAccessRequestDialogComponent: class AgentSquareAccessRequestDialogComponent {}
}))

jest.mock('./review-requests-dialog.component', () => ({
  AgentSquareReviewRequestsDialogComponent: class AgentSquareReviewRequestsDialogComponent {}
}))

jest.mock('./expert-catalog-host.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({ standalone: true, selector: 'xp-expert-catalog-host', template: '' })
  class ExpertCatalogHostComponent {}

  return { ExpertCatalogHostComponent }
})

jest.mock('./template-catalog-host.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({ standalone: true, selector: 'xp-template-catalog-host', template: '' })
  class TemplateCatalogHostComponent {}

  return { TemplateCatalogHostComponent }
})

jest.mock('../all-catalog-host.component', () => {
  const { Component } = jest.requireActual('@angular/core')

  @Component({ standalone: true, selector: 'xp-all-catalog-host', template: '' })
  class AllCatalogHostComponent {}

  return { AllCatalogHostComponent }
})

import {
  IXpertMarketplaceItem,
  IXpertMarketplaceListResponse,
  PluginApplicationCatalogItem,
  PluginApplicationService,
  TXpertMarketplaceAccessStatus,
  TXpertTemplate,
  XpertMarketplaceService,
  XpertTemplateService,
  XpertTypeEnum
} from '@cloud/app/@core'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { XpertNewBlankComponent } from '../../xpert/xpert'
import { AgentSquareAccessRequestDialogComponent } from './access-request-dialog.component'
import { normalizeAgentSquareCatalog } from '../explore-navigation'
import { ExploreAgentSquareComponent } from './agent-square.component'

const EMPTY_RESPONSE: IXpertMarketplaceListResponse = {
  items: [],
  recommendedTemplates: [],
  total: 0,
  reviewableCount: 0
}

function createTemplate(
  id: string,
  options: Partial<Pick<TXpertTemplate, 'type' | 'source' | 'application' | 'category'>> = {}
): TXpertTemplate {
  return {
    id,
    name: `Template ${id}`,
    title: `Template ${id}`,
    description: `Description ${id}`,
    category: 'Productivity',
    copyright: '',
    export_data: '',
    avatar: {},
    type: XpertTypeEnum.Agent,
    ...options
  }
}

function createPublished(
  id: string,
  accessStatus: TXpertMarketplaceAccessStatus = 'not_requested'
): IXpertMarketplaceItem {
  return {
    xpert: {
      id,
      slug: id,
      name: `Published ${id}`,
      type: XpertTypeEnum.Agent
    },
    marketplace: { summary: `Summary ${id}`, capabilityTags: [] },
    accessStatus,
    canReview: false
  }
}

function createApplication(
  id: string,
  status: PluginApplicationCatalogItem['status']['status'] = 'not_installed'
): PluginApplicationCatalogItem {
  return {
    application: {
      id: `@acme/plugin:${id}`,
      pluginName: '@acme/plugin',
      appName: id,
      displayName: `Application ${id}`,
      scope: 'organization',
      assistantTemplateKey: `${id}-assistant`,
      config: {
        scope: 'organization',
        assistantTemplateKey: `${id}-assistant`,
        workspace: { mode: 'dedicated', name: `Workspace ${id}`, sharing: 'organization' }
      }
    },
    marketplace: {
      category: 'business-operations',
      tags: ['factory'],
      featured: true
    },
    status: {
      appId: `@acme/plugin:${id}`,
      status,
      initializationAccess: 'allowed'
    }
  }
}

describe('ExploreAgentSquareComponent', () => {
  let fixture: ComponentFixture<ExploreAgentSquareComponent>
  let marketplaceService: { findMarketplace: jest.Mock; findMarketplaceCards: jest.Mock; requestAccess: jest.Mock }
  let applicationService: { getCatalog: jest.Mock }
  let templateService: { getSummaries: jest.Mock }
  let dialog: { open: jest.Mock }
  let router: { navigate: jest.Mock }
  let scope: {
    key: WritableSignal<string>
    isTenant: WritableSignal<boolean>
    activeScope: jest.Mock
    choose: jest.Mock
  }

  beforeEach(async () => {
    scope = {
      key: signal('user:tenant:org-1'),
      isTenant: signal(false),
      activeScope: jest.fn(() => ({ level: 'tenant', organizationId: null })),
      choose: jest.fn().mockResolvedValue(true)
    }
    marketplaceService = {
      findMarketplace: jest.fn(() => of(EMPTY_RESPONSE)),
      findMarketplaceCards: jest.fn(() => of(EMPTY_RESPONSE)),
      requestAccess: jest.fn(() => of({}))
    }
    applicationService = { getCatalog: jest.fn(() => of([])) }
    templateService = { getSummaries: jest.fn(() => of([])) }
    dialog = { open: jest.fn(() => ({ closed: of(null) })) }
    router = { navigate: jest.fn() }
    await TestBed.configureTestingModule({
      imports: [ExploreAgentSquareComponent],
      providers: [
        { provide: ApplicationScopeService, useValue: scope },
        { provide: XpertMarketplaceService, useValue: marketplaceService },
        { provide: PluginApplicationService, useValue: applicationService },
        { provide: XpertTemplateService, useValue: templateService },
        { provide: Dialog, useValue: dialog },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: {} },
        {
          provide: TranslateService,
          useValue: {
            currentLang: 'en-US',
            onLangChange: new Subject(),
            instant: (_key: string, params?: Record<string, unknown>) =>
              `${params?.['Default'] ?? _key}`.replace(
                /\{\{(\w+)\}\}/g,
                (_match, key: string) => `${params?.[key] ?? ''}`
              )
          }
        }
      ]
    })
      .overrideComponent(ExploreAgentSquareComponent, { set: { imports: [], template: '' } })
      .compileComponents()

    fixture = TestBed.createComponent(ExploreAgentSquareComponent)
    fixture.detectChanges()
    await Promise.resolve()
    marketplaceService.findMarketplaceCards.mockClear()
    marketplaceService.findMarketplace.mockClear()
  })

  afterEach(() => {
    if (fixture && !fixture.componentRef.hostView.destroyed) {
      fixture.destroy()
    }
    jest.useRealTimers()
    TestBed.resetTestingModule()
    jest.clearAllMocks()
  })

  it('normalizes catalog deep links and falls back to experts', () => {
    expect(normalizeAgentSquareCatalog('applications')).toBe('applications')
    expect(normalizeAgentSquareCatalog('apps')).toBe('applications')
    expect(normalizeAgentSquareCatalog('templates')).toBe('templates')
    expect(normalizeAgentSquareCatalog('unsupported')).toBe('experts')
  })

  it('keeps App-bound and project templates out of the Assistant template catalog', () => {
    const builtin = createTemplate('builtin')
    const plugin = createTemplate('plugin', { source: 'plugin', type: XpertTypeEnum.Copilot })
    const appTemplate = createTemplate('app', {
      source: 'plugin',
      application: createApplication('app').application
    })
    const project = createTemplate('project', { type: 'project' })

    fixture.componentInstance.templates.set([builtin, plugin, appTemplate, project])

    expect(fixture.componentInstance.assistantTemplates()).toEqual([builtin, plugin])
  })

  it('separates source counts and keeps source/category filters in the requested order', () => {
    const component = fixture.componentInstance
    component.templates.set([
      createTemplate('builtin', { source: 'builtin', category: 'writing' }),
      createTemplate('native', { source: 'plugin', category: 'engineering' }),
      createTemplate('shared', { source: 'shared', category: 'assistant' }),
      createTemplate('agent', { source: 'agent-plugin', category: 'operations' })
    ])
    expect(component.filteredTemplates().map((item) => item.id)).toEqual(['agent', 'native', 'builtin', 'shared'])
    expect(component.templateSourceGroups()).toEqual(
      ['agent-plugin', 'plugin', 'builtin', 'shared'].map((source) => ({ source, count: 1 }))
    )
    expect(component.templateCategories()).toEqual(['operations', 'engineering', 'writing', 'assistant'])
    component.toggleTemplateSource('agent-plugin')
    expect(component.filteredTemplates().map((item) => item.id)).toEqual(['agent'])
    expect(component.templateCategories()).toEqual(['operations'])
    expect(component.templateCategoryCount('operations')).toBe(1)
    expect(component.templateSourceGroups()).toHaveLength(4)
  })

  it('renders legacy JSON-string i18n descriptions as localized catalog text', () => {
    const template = createTemplate('localized')
    template.description = JSON.stringify({ 'en-US': 'Localized summary', 'zh-Hans': '本地化简介' })

    expect(fixture.componentInstance.templateSummary(template)).toBe('Localized summary')
  })

  it('does not label a plugin template as built in when its display name is missing', () => {
    const template = createTemplate('plugin-provider', { source: 'plugin' })

    expect(fixture.componentInstance.templateProvider(template)).toBe('Plugin provided')
  })

  it('filters App catalog entries by category, tags, status and scope', () => {
    const application = createApplication('factory')
    fixture.componentInstance.applications.set([application])

    fixture.componentInstance.selectedApplicationCategories.set(['business-operations'])
    fixture.componentInstance.selectedApplicationTags.set(['factory'])
    fixture.componentInstance.selectedApplicationStatuses.set(['not_installed'])
    fixture.componentInstance.selectedApplicationScopes.set(['organization'])

    expect(fixture.componentInstance.filteredApplications()).toEqual([application])
    fixture.componentInstance.selectedApplicationStatuses.set(['ready'])
    expect(fixture.componentInstance.filteredApplications()).toEqual([])
  })

  it('marks the top ranked expert inline without inserting an extra result', () => {
    const page = fixture.componentInstance
    page.experts.set([createPublished('one', 'accessible'), createPublished('two')])
    expect(page.catalogRows().map((row) => row.featured)).toEqual([true, false])
    expect(page.catalogRows()[0].action).toBe('XP.Explore.Directory.Start')
    expect(page.catalogRows()[1].action).toBe('Request access')
    page.toggleBusinessCategory('sales')
    expect(page.catalogRows().every((row) => !row.featured)).toBe(true)
  })

  it('keeps real featured metadata while suppressing the default pick after sorting or searching', () => {
    const page = fixture.componentInstance
    const highlighted = createPublished('featured')
    highlighted.marketplace.featured = true
    page.experts.set([createPublished('ordinary'), highlighted])
    page.setExpertSort('updated')
    expect(page.catalogRows().map((row) => row.featured)).toEqual([false, true])
    page.setExpertSort('match')
    fixture.componentRef.setInput('search', 'filtered')
    expect(page.catalogRows().map((row) => row.featured)).toEqual([false, true])
  })

  it('keeps the details and primary actions distinct in application rows', () => {
    const page = fixture.componentInstance
    page.catalog.set('applications')
    const application = createApplication('factory', 'ready')
    page.applications.set([application])
    const row = page.catalogRows()[0]
    row.details?.()
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'factory'], {
      queryParams: { plugin: '@acme/plugin' }
    })
    expect(row.title).toBe('Application factory')
    expect(row.disabled).toBe(false)
  })

  it('keeps template categories independent from expert and App categories', () => {
    const matchingApplication = createApplication('factory')
    const otherApplication = createApplication('sales')
    otherApplication.marketplace.category = 'sales'
    const matchingTemplate = createTemplate('factory-template', { category: 'business-operations' })
    const otherTemplate = createTemplate('sales-template', { category: 'sales' })

    fixture.componentInstance.applications.set([matchingApplication, otherApplication])
    fixture.componentInstance.templates.set([matchingTemplate, otherTemplate])
    fixture.componentInstance.selectedBusinessCategories.set(['business-operations'])

    expect(fixture.componentInstance.filteredApplications()).toEqual([matchingApplication])
    expect(fixture.componentInstance.filteredTemplates()).toEqual([matchingTemplate, otherTemplate])
    fixture.componentInstance.toggleTemplateCategory('sales')
    expect(fixture.componentInstance.filteredTemplates()).toEqual([otherTemplate])
    fixture.componentInstance.toggleTemplateCategory('business-operations')
    expect(fixture.componentInstance.filteredTemplates()).toEqual([matchingTemplate])
    fixture.componentInstance.toggleTemplateCategory('business-operations')
    expect(fixture.componentInstance.filteredTemplates()).toEqual([matchingTemplate, otherTemplate])
  })

  it('keeps the shared business category rail single-select', () => {
    fixture.componentInstance.toggleBusinessCategory('sales')
    expect(fixture.componentInstance.selectedBusinessCategories()).toEqual(['sales'])

    fixture.componentInstance.toggleBusinessCategory('business-operations')
    expect(fixture.componentInstance.selectedBusinessCategories()).toEqual(['business-operations'])

    fixture.componentInstance.toggleBusinessCategory('business-operations')
    expect(fixture.componentInstance.selectedBusinessCategories()).toEqual([])
  })

  it('keeps expert totals and review actions available on non-expert catalogs', async () => {
    fixture.componentInstance.catalog.set('applications')
    marketplaceService.findMarketplaceCards.mockReturnValueOnce(
      of({ ...EMPTY_RESPONSE, total: 129, reviewableCount: 3, items: [createPublished('featured')] })
    )

    await fixture.componentInstance.loadReviewCount()

    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith({ sort: 'updated', take: 1 })
    expect(marketplaceService.findMarketplace).not.toHaveBeenCalled()
    expect(fixture.componentInstance.expertTotal()).toBe(129)
    expect(fixture.componentInstance.reviewableCount()).toBe(3)
  })

  it('opens the digital expert wizard for a reusable Assistant template', () => {
    const template = createTemplate('template-1')

    fixture.componentInstance.openTemplate(template)

    expect(dialog.open).toHaveBeenCalledWith(
      XpertNewBlankComponent,
      expect.objectContaining({
        disableClose: true,
        data: expect.objectContaining({ initialTemplateId: template.id, skipTemplateSelectionStep: true })
      })
    )
  })

  it('requests access for a published expert that is not yet accessible', async () => {
    const published = createPublished('published-1')
    dialog.open.mockReturnValue({ closed: of('Need access') })

    await fixture.componentInstance.handleExpertAction(published)

    expect(dialog.open).toHaveBeenCalledWith(AgentSquareAccessRequestDialogComponent, {
      data: { item: published },
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)'
    })
    expect(marketplaceService.requestAccess).toHaveBeenCalledWith('published-1', { reason: 'Need access' })
  })

  it('opens an accessible expert directly from the catalog card', async () => {
    const published = createPublished('published-2', 'accessible')

    await fixture.componentInstance.handleExpertAction(published)

    expect(router.navigate).toHaveBeenCalledWith(['/chat/x', 'published-2', 'c'])
    expect(dialog.open).not.toHaveBeenCalled()
  })

  it('requests one ranked card page and keeps the returned tags, counts and business areas', async () => {
    fixture.destroy()
    const expert = createPublished('support', 'accessible')
    expert.marketplace.capabilityTags = ['reports']
    marketplaceService.findMarketplaceCards.mockReturnValueOnce(
      of({
        items: [expert],
        total: 61,
        reviewableCount: 3,
        businessAreas: [{ id: 'finance', name: 'Finance' }]
      })
    )
    fixture = TestBed.createComponent(ExploreAgentSquareComponent)
    fixture.detectChanges()
    await fixture.whenStable()
    const page = fixture.componentInstance
    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledTimes(1)
    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith(
      expect.objectContaining({ sort: 'match', take: 60 })
    )
    expect(marketplaceService.findMarketplace).not.toHaveBeenCalled()
    expect(page.expertTotal()).toBe(61)
    expect(page.reviewableCount()).toBe(3)
    expect(page.groups()[0][0].tags).toEqual(['reports'])
    expect(page.businessAreas()).toEqual([{ id: 'finance', name: 'Finance' }])
  })

  it('combines business domains and marketplace categories and resets both filters', async () => {
    fixture.componentInstance.selectedBusinessCategories.set(['sales'])
    fixture.componentInstance.toggleBusinessArea('area-sales')

    await fixture.componentInstance.loadExperts()

    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith({
      search: '',
      businessAreaIds: ['area-sales'],
      businessCategories: ['sales'],
      sort: 'match',
      take: 60
    })
    expect(fixture.componentInstance.activeExpertFilterCount()).toBe(2)
    fixture.componentInstance.resetExpertFilters()
    expect(fixture.componentInstance.selectedBusinessAreaIds()).toEqual([])
    expect(fixture.componentInstance.activeExpertFilterCount()).toBe(0)
  })

  it('combines capabilities and scenes but clears each independently', async () => {
    const page = fixture.componentInstance
    page.toggleBusinessArea('area-sales')
    page.selectedCapability.set('workflow')
    await page.loadExperts()

    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith(
      expect.objectContaining({ businessAreaIds: ['area-sales'], technicalCategories: ['workflow'] })
    )
    expect(page.activeExpertFilterCount()).toBe(2)
    page.resetExpertScenes()
    expect(page.selectedBusinessAreaIds()).toEqual([])
    expect(page.selectedCapability()).toBe('workflow')
    expect(page.showRecommendations()).toBe(false)
    page.resetExpertFilters()
    expect(page.selectedCapability()).toBeNull()
    expect(page.showRecommendations()).toBe(true)
  })

  it('keeps the visible page during pagination and ignores duplicate load-more clicks', async () => {
    const page = fixture.componentInstance
    const response = new Subject<IXpertMarketplaceListResponse>()
    const first = createPublished('first', 'accessible')
    const second = createPublished('second', 'requested')
    page.experts.set([first])
    page.expertTotal.set(2)
    marketplaceService.findMarketplaceCards.mockReturnValueOnce(response)
    const loading = page.loadExperts(undefined, true)
    await page.loadExperts(undefined, true)
    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledTimes(1)
    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 1, sort: 'match' })
    )
    expect(page.catalogLoading()).toBe(false)
    expect(page.loadingMoreExperts()).toBe(true)
    expect(page.catalogRows().map((row) => row.key)).toEqual(['expert-first'])
    response.next({ ...EMPTY_RESPONSE, items: [second], total: 2 })
    await loading
    expect(page.loadingMoreExperts()).toBe(false)
    expect(page.groups()[0][1]).toMatchObject({ accessLabel: 'Pending', disabled: true })
  })

  it('opens a ready App directly and routes an uninitialized App to setup', () => {
    const ready = createApplication('ready', 'ready')
    ready.status.assistantSlug = 'ready-assistant'
    const uninitialized = createApplication('new')

    fixture.componentInstance.handleApplicationAction(ready)
    fixture.componentInstance.handleApplicationAction(uninitialized)

    expect(router.navigate).toHaveBeenNthCalledWith(1, ['/chat/x', 'ready-assistant', 'c'])
    expect(router.navigate).toHaveBeenNthCalledWith(2, ['/explore/apps', 'new'], {
      queryParams: { plugin: '@acme/plugin', setup: 1 }
    })
  })

  it('does not let an older expert request overwrite a newer result', async () => {
    const older = new Subject<IXpertMarketplaceListResponse>()
    const newer = new Subject<IXpertMarketplaceListResponse>()
    marketplaceService.findMarketplaceCards
      .mockReturnValueOnce(older.asObservable())
      .mockReturnValueOnce(newer.asObservable())

    const query = { businessAreaIds: [], businessCategories: [], sort: 'match' as const, take: 60 }
    const olderLoad = fixture.componentInstance.loadExperts({ ...query, search: 'older' })
    const newerLoad = fixture.componentInstance.loadExperts({ ...query, search: 'newer' })
    const newerItem = createPublished('newer')
    newer.next({ ...EMPTY_RESPONSE, items: [newerItem], total: 1 })
    newer.complete()
    await newerLoad
    older.next({ ...EMPTY_RESPONSE, items: [createPublished('older')], total: 1 })
    older.complete()
    await olderLoad

    expect(fixture.componentInstance.experts()).toEqual([newerItem])
    expect(fixture.componentInstance.expertTotal()).toBe(1)
  })

  it('resets the category and sort when switching between resource types', () => {
    const page = fixture.componentInstance
    page.toggleBusinessCategory('sales')
    page.setExpertSort('updated')
    page.catalog.set('applications')
    expect(page.selectedBusinessCategories()).toEqual([])
    expect(page.expertSort()).toBe('match')
  })

  it.each(['agent-plugin', 'plugin'] as const)('passes the %s template portrait and category to the grid', (source) => {
    const page = fixture.componentInstance
    const template = createTemplate('sales', { source, category: 'sales' })
    template.avatar = { url: '/api/xpert-template/catalog-avatar/sales?v=portrait' }
    page.catalog.set('templates')
    page.templates.set([template])
    const [row] = page.visibleTemplates()
    expect(row.avatar).toBe(template.avatar)
    expect(row.category).toBe('sales')
    row.details()
    expect(router.navigate).toHaveBeenCalledWith(['/explore/templates', template.id])
    expect(dialog.open).not.toHaveBeenCalled()
    row.run()
    expect(dialog.open).toHaveBeenCalledWith(
      XpertNewBlankComponent,
      expect.objectContaining({ data: expect.objectContaining({ initialTemplateId: template.id }) })
    )
  })

  it('keeps template pagination independent from the other categories', () => {
    const page = fixture.componentInstance
    page.catalog.set('templates')
    page.templates.set(Array.from({ length: 25 }, (_, i) => createTemplate(String(i))))
    expect(page.catalogRows()).toHaveLength(24)
    page.visibleTemplateCount.set(48)
    expect(page.catalogRows()).toHaveLength(25)
    page.catalog.set('experts')
    expect(page.catalogRows()).toHaveLength(0)
  })

  it('chooses an organization before continuing application setup and does nothing on cancel', async () => {
    const item = createApplication('new')
    item.status.initializationAccess = 'organization_required'
    scope.choose.mockResolvedValueOnce(false)
    await fixture.componentInstance.handleApplicationAction(item)
    expect(router.navigate).not.toHaveBeenCalled()
    await fixture.componentInstance.handleApplicationAction(item)
    expect(scope.choose).toHaveBeenCalledWith(true)
    expect(router.navigate).toHaveBeenCalledWith(['/explore/apps', 'new'], {
      queryParams: { plugin: '@acme/plugin', setup: 1 }
    })
  })

  it('shows the first template page immediately and preserves it after a later page fails', async () => {
    const pages = new Subject<TXpertTemplate[]>()
    templateService.getSummaries.mockReturnValue(pages)
    const loading = fixture.componentInstance.loadTemplates()
    const first = createTemplate('first-page')
    pages.next([first])
    expect(fixture.componentInstance.templates()).toEqual([first])
    expect(fixture.componentInstance.loadingTemplates()).toBe(false)
    expect(fixture.componentInstance.loadingMoreTemplates()).toBe(true)
    pages.error(new Error('Later page unavailable'))
    await loading
    expect(fixture.componentInstance.templates()).toEqual([first])
    expect(fixture.componentInstance.loadingMoreTemplates()).toBe(false)
    expect(fixture.componentInstance.templateLoadError()).toBeTruthy()
  })

  it('clears all old scope results and ignores late expert, App and template responses', async () => {
    const oldExperts = new Subject<IXpertMarketplaceListResponse>()
    const oldApps = new Subject<PluginApplicationCatalogItem[]>()
    const oldTemplates = new Subject<TXpertTemplate[]>()
    marketplaceService.findMarketplaceCards.mockReturnValue(oldExperts)
    applicationService.getCatalog.mockReturnValue(oldApps)
    templateService.getSummaries.mockReturnValue(oldTemplates)
    scope.key.set('user:tenant:org-2')
    fixture.detectChanges()
    const oldTemplateLoad = fixture.componentInstance.loadTemplates()
    fixture.componentInstance.experts.set([createPublished('old')])
    fixture.componentInstance.applications.set([createApplication('old-app')])
    fixture.componentInstance.templates.set([createTemplate('old-template')])
    fixture.componentRef.setInput('search', 'kept search')
    marketplaceService.findMarketplaceCards.mockReturnValue(of(EMPTY_RESPONSE))
    applicationService.getCatalog.mockReturnValue(of([]))
    templateService.getSummaries.mockReturnValue(of([]))
    scope.key.set('user:tenant:tenant')
    fixture.detectChanges()
    expect(fixture.componentInstance.experts()).toEqual([])
    expect(fixture.componentInstance.applications()).toEqual([])
    expect(fixture.componentInstance.templates()).toEqual([])
    oldExperts.next({ ...EMPTY_RESPONSE, items: [createPublished('late')], total: 99 })
    oldApps.next([createApplication('late-app')])
    oldTemplates.next([createTemplate('late-template')])
    oldTemplates.complete()
    await oldTemplateLoad
    await Promise.resolve()
    expect(fixture.componentInstance.experts()).toEqual([])
    expect(fixture.componentInstance.applications()).toEqual([])
    expect(fixture.componentInstance.templates()).toEqual([])
    expect(fixture.componentInstance.expertTotal()).toBe(0)
    expect(fixture.componentInstance.search()).toBe('kept search')
  })

  it('loads the mixed directory without a second featured query, and honors resource permissions', async () => {
    fixture.destroy()
    const pending = createPublished('waiting', 'requested')
    marketplaceService.findMarketplaceCards.mockReturnValue(of({ ...EMPTY_RESPONSE, items: [pending], total: 2 }))
    applicationService.getCatalog.mockReturnValue(of([createApplication('setup'), createApplication('ready', 'ready')]))
    templateService.getSummaries.mockReturnValue(of([createTemplate('reuse')]))
    fixture = TestBed.createComponent(ExploreAgentSquareComponent)
    fixture.componentRef.setInput('directory', true)
    fixture.detectChanges()
    await fixture.whenStable()
    const [experts, applications, templates] = fixture.componentInstance.groups()
    expect(marketplaceService.findMarketplaceCards).toHaveBeenCalledWith(
      expect.objectContaining({ take: 60, sort: 'match' })
    )
    expect(marketplaceService.findMarketplace).not.toHaveBeenCalled()
    expect(experts[0].disabled).toBe(true)
    expect(applications.map((item) => item.title)).toEqual(['Application ready', 'Application setup'])
    expect(templates[0].title).toBe('Template reuse')
    expect(templateService.getSummaries).toHaveBeenCalledWith({ assistantsOnly: true })
    templates[0].details?.()
    expect(router.navigate).toHaveBeenCalledWith(['/explore/templates', 'reuse'])
    const next = createPublished('next', 'accessible')
    next.xpert.slug = 'support-agent'
    marketplaceService.findMarketplaceCards.mockReturnValue(of({ items: [next], total: 2, reviewableCount: 3 }))
    await fixture.componentInstance.loadExperts(undefined, true)
    expect(marketplaceService.findMarketplaceCards).toHaveBeenLastCalledWith(
      expect.objectContaining({ skip: 1, take: 60, sort: 'match' })
    )
    expect(fixture.componentInstance.reviewableCount()).toBe(3)
    expect(fixture.componentInstance.groups()[0].map((row) => row.key)).toEqual(['expert-waiting', 'expert-next'])
    fixture.componentInstance.groups()[0][1].run()
    expect(router.navigate).toHaveBeenCalledWith(['/chat/x', 'support-agent', 'c'])
  })

  it('keeps directory searches on the full marketplace query', async () => {
    fixture.componentRef.setInput('directory', true)
    fixture.componentRef.setInput('search', 'support')
    fixture.detectChanges()
    await fixture.whenStable()
    expect(marketplaceService.findMarketplaceCards).not.toHaveBeenCalled()
    expect(marketplaceService.findMarketplace).toHaveBeenCalledWith(
      expect.objectContaining({ search: 'support', sort: 'match' })
    )
  })
})
