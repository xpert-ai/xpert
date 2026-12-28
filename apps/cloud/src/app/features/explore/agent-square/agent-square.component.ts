import { firstValueFrom, lastValueFrom, tap } from 'rxjs'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import { Dialog } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  WritableSignal
} from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import {
  getErrorMessage,
  getPluginApplicationScopes,
  injectToastr,
  IXpertMarketplaceItem,
  IXpertWorkspace,
  PluginApplicationCatalogItem,
  PluginApplicationService,
  PluginMarketplaceCategory,
  TXpertMarketplaceBusinessCategory,
  TXpertMarketplaceTechnicalCategory,
  TXpertTemplateSummary,
  XpertMarketplaceBusinessCategories,
  XpertMarketplaceTechnicalCategories,
  XpertMarketplaceService,
  XpertTemplateService,
  XpertTypeEnum
} from '@cloud/app/@core'
import { ExploreResourceListComponent } from '../directory/resource-list.component'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { linkedModel, ZardButtonComponent, ZardIconComponent, ZardMenuImports } from '@xpert-ai/headless-ui'
import { injectQueryParams } from 'ngxtension/inject-query-params'
import { ExpertDirectoryComponent } from './expert-directory.component'
import { TemplateDirectoryComponent } from './template-directory.component'
import { ExploreDirectoryComponent } from '../directory/directory.component'
import { DEFAULT_CATALOG, normalizeAgentSquareCatalog, type AgentSquareCatalog } from '../explore-navigation'
import { localizedCatalogText } from './catalog-text'
import { catalogGroups } from '../directory/resources'
import { type BlankXpertWizardResult, XpertNewBlankComponent } from '../../xpert/xpert'
import { createAgentTemplateWizardData } from '../agents/agent-template-wizard'
import { AgentSquareAccessRequestDialogComponent } from './access-request-dialog.component'
import { AgentSquareReviewRequestsDialogComponent } from './review-requests-dialog.component'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ExpertCatalogHostComponent } from './expert-catalog-host.component'
import { TemplateCatalogHostComponent } from './template-catalog-host.component'
import { AllCatalogHostComponent } from '../all-catalog-host.component'

type ExpertSort = 'match' | 'updated'
type CatalogSort = 'comprehensive' | 'name'
type ApplicationStatus = PluginApplicationCatalogItem['status']['status']
type ApplicationScope = PluginApplicationCatalogItem['application']['scope']
type TemplateSource = 'agent-plugin' | 'plugin' | 'builtin' | 'shared' | 'other'

const APPLICATION_STATUSES: ApplicationStatus[] = ['ready', 'not_installed', 'initializing', 'degraded', 'failed']
const APPLICATION_SCOPES: ApplicationScope[] = ['organization', 'tenant', 'personal']
const TEMPLATE_SOURCES: TemplateSource[] = ['agent-plugin', 'plugin', 'builtin', 'shared', 'other']

@Component({
  standalone: true,
  selector: 'xp-explore-agent-square',
  imports: [
    CommonModule,
    TranslateModule,
    ExploreDirectoryComponent,
    ExpertDirectoryComponent,
    TemplateDirectoryComponent,
    ExploreResourceListComponent,
    ExpertCatalogHostComponent,
    TemplateCatalogHostComponent,
    AllCatalogHostComponent,
    ...ZardMenuImports,
    ZardButtonComponent,
    ZardIconComponent
  ],
  templateUrl: './agent-square.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ExploreAgentSquareComponent {
  readonly scope = inject(ApplicationScopeService)
  readonly directory = input(false)
  readonly active = input(true)
  readonly workspacePending = input(false)
  readonly groups = computed(() => {
    this.language()
    return catalogGroups(this)
  })
  readonly search = input('')
  readonly clearSearch = output<void>()
  readonly workspace = input<IXpertWorkspace | null>(null)
  readonly organizationId = input<string | null>(null)

  readonly #marketplaceService = inject(XpertMarketplaceService)
  readonly #applicationService = inject(PluginApplicationService)
  readonly #templateService = inject(XpertTemplateService)
  readonly #dialog = inject(Dialog)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #queryCatalog = injectQueryParams<string>('catalog')
  readonly #toastr = injectToastr()
  readonly #translate = inject(TranslateService)

  readonly catalog = linkedModel<AgentSquareCatalog>({
    initialValue: DEFAULT_CATALOG,
    compute: () => normalizeAgentSquareCatalog(this.#queryCatalog()),
    update: (catalog) => {
      void this.#router.navigate([], {
        relativeTo: this.#route,
        queryParams: { catalog: catalog === DEFAULT_CATALOG ? null : catalog },
        queryParamsHandling: 'merge',
        replaceUrl: true
      })
    }
  })

  readonly technicalCategories = XpertMarketplaceTechnicalCategories
  readonly selectedCapability = linkedSignal({
    source: this.catalog,
    computation: (): TXpertMarketplaceTechnicalCategory | null => null
  })
  readonly businessCategories = XpertMarketplaceBusinessCategories
  readonly expertSortOptions: ExpertSort[] = ['match', 'updated']
  readonly catalogSortOptions: CatalogSort[] = ['comprehensive', 'name']
  readonly applicationStatusOptions = APPLICATION_STATUSES
  readonly applicationScopeOptions = APPLICATION_SCOPES
  readonly templateSourceOptions = TEMPLATE_SOURCES
  readonly templateTypeOptions = [XpertTypeEnum.Agent, XpertTypeEnum.Copilot]

  readonly effectiveOrganizationId = computed(() => {
    const organizationId = this.organizationId()
    if (organizationId) return organizationId
    const activeScope = this.scope.activeScope()
    return activeScope.level === 'organization' ? activeScope.organizationId : null
  })

  readonly selectedBusinessCategories = linkedSignal({
    source: this.catalog,
    computation: (): TXpertMarketplaceBusinessCategory[] => []
  })
  readonly selectedBusinessAreaIds = signal<string[]>([])
  readonly businessAreas = signal<{ id: string; name: string }[]>([])
  readonly expertSort = linkedSignal({ source: this.catalog, computation: (): ExpertSort => 'match' })

  readonly showRecommendations = computed(
    () => this.expertSort() === 'match' && !this.search().trim() && !this.activeExpertFilterCount()
  )
  readonly experts = signal<IXpertMarketplaceItem[]>([])
  readonly expertTotal = signal<number | null>(null)
  readonly reviewableCount = signal(0)
  readonly loadingExperts = signal(false)
  readonly loadingMoreExperts = signal(false)
  readonly expertLoadError = signal<string | null>(null)

  readonly applications = signal<PluginApplicationCatalogItem[]>([])
  readonly loadingApplications = signal(false)
  readonly applicationLoadError = signal<string | null>(null)
  readonly selectedApplicationCategories = signal<PluginMarketplaceCategory[]>([])
  readonly selectedApplicationTags = signal<string[]>([])
  readonly selectedApplicationStatuses = signal<ApplicationStatus[]>([])
  readonly selectedApplicationScopes = signal<ApplicationScope[]>([])
  readonly applicationSort = signal<CatalogSort>('comprehensive')

  readonly templates = signal<TXpertTemplateSummary[]>([])
  readonly visibleTemplateCount = signal(24)
  readonly loadingMoreTemplates = signal(false)
  readonly loadingTemplates = signal(false)
  readonly templateLoadError = signal<string | null>(null)
  readonly selectedTemplateCategories = signal<string[]>([])
  readonly selectedTemplateSources = signal<TemplateSource[]>([])
  readonly selectedTemplateTypes = signal<XpertTypeEnum[]>([])
  readonly templateSort = signal<CatalogSort>('comprehensive')

  readonly activeExpertFilterCount = computed(
    () =>
      this.selectedBusinessCategories().length +
      (this.catalog() === 'experts' ? this.selectedBusinessAreaIds().length + Number(!!this.selectedCapability()) : 0)
  )
  readonly activeApplicationFilterCount = computed(
    () =>
      this.selectedApplicationCategories().length +
      this.selectedApplicationTags().length +
      this.selectedApplicationStatuses().length +
      this.selectedApplicationScopes().length
  )
  readonly activeTemplateFilterCount = computed(
    () =>
      this.selectedTemplateCategories().length +
      this.selectedTemplateSources().length +
      this.selectedTemplateTypes().length
  )
  readonly useRemoteExperts = computed(
    () => !this.directory() && this.catalog() === 'experts' && !!this.effectiveOrganizationId()
  )
  readonly useRemoteAll = computed(() => this.directory() && !!this.effectiveOrganizationId())
  readonly useRemoteTemplates = computed(
    () => !this.directory() && this.catalog() === 'templates' && !!this.effectiveOrganizationId()
  )
  readonly remoteExpertsAvailable = computed(() => !!this.effectiveOrganizationId())

  readonly visibleTemplates = computed(() => this.groups()[2].slice(0, this.visibleTemplateCount()))
  readonly catalogRows = computed(() => {
    const [experts, applications] = this.groups()
    switch (this.catalog()) {
      case 'experts':
        return experts
      case 'applications':
        return applications
      case 'templates':
        return this.visibleTemplates()
    }
  })

  readonly currentFilter = computed(() => {
    this.language()
    if (this.catalog() === 'templates') {
      const category = this.selectedTemplateCategories()[0]
      return category ? this.#translate.instant('XP.Xpert.Categories.' + category, { Default: category }) : null
    }
    const category = this.selectedBusinessCategories()[0]
    const area =
      this.catalog() === 'experts' && this.businessAreas().find((item) => item.id === this.selectedBusinessAreaIds()[0])
    return [area && area.name, category && this.#translate.instant(this.businessLabelKey(category))]
      .filter(Boolean)
      .join(' · ')
  })

  readonly catalogLoading = computed(() => {
    switch (this.catalog()) {
      case 'experts':
        return this.loadingExperts() && !this.loadingMoreExperts()
      case 'applications':
        return this.loadingApplications()
      case 'templates':
        return this.loadingTemplates()
    }
  })

  readonly catalogError = computed(() => {
    switch (this.catalog()) {
      case 'experts':
        return this.expertLoadError()
      case 'applications':
        return this.applicationLoadError()
      case 'templates':
        return this.templateLoadError()
    }
  })

  readonly applicationCategories = computed(() =>
    Array.from(
      new Set(
        this.applications()
          .map((item) => item.marketplace.category)
          .filter((category): category is PluginMarketplaceCategory => !!category)
      )
    ).sort()
  )
  readonly visibleBusinessCategories = computed(() => {
    if (this.catalog() !== 'applications') return this.businessCategories
    const available = new Set(this.applicationCategories())
    return this.businessCategories.filter((category) => available.has(category))
  })
  readonly applicationTags = computed(() =>
    Array.from(new Set(this.applications().flatMap((item) => item.marketplace.tags))).sort((left, right) =>
      left.localeCompare(right)
    )
  )
  readonly filteredApplications = computed(() => {
    const search = this.search().trim().toLowerCase()
    const sharedCategories = new Set<string>(this.selectedBusinessCategories())
    const categories = this.selectedApplicationCategories()
    const tags = this.selectedApplicationTags()
    const statuses = this.selectedApplicationStatuses()
    const scopes = this.selectedApplicationScopes()
    const items = this.applications().filter((item) => {
      if (sharedCategories.size && (!item.marketplace.category || !sharedCategories.has(item.marketplace.category))) {
        return false
      }
      if (categories.length && (!item.marketplace.category || !categories.includes(item.marketplace.category))) {
        return false
      }
      if (tags.length && !tags.some((tag) => item.marketplace.tags.includes(tag))) {
        return false
      }
      if (statuses.length && !statuses.includes(item.status.status)) {
        return false
      }
      if (
        scopes.length &&
        !getPluginApplicationScopes(item.application.config.scope).some((scope) => scopes.includes(scope))
      ) {
        return false
      }
      return !search || this.applicationSearchText(item).includes(search)
    })

    return [...items].sort((left, right) => {
      if (this.expertSort() === 'updated') {
        return (
          this.catalogUpdatedAt(right.marketplace.updatedAt) - this.catalogUpdatedAt(left.marketplace.updatedAt) ||
          this.applicationTitle(left).localeCompare(this.applicationTitle(right))
        )
      }
      if (this.applicationSort() === 'name') {
        return this.applicationTitle(left).localeCompare(this.applicationTitle(right))
      }
      return (
        Number(right.marketplace.featured === true) - Number(left.marketplace.featured === true) ||
        this.applicationTitle(left).localeCompare(this.applicationTitle(right))
      )
    })
  })

  readonly assistantTemplates = computed(() =>
    this.templates().filter(
      (template) =>
        !template.hasApplication &&
        !template.application &&
        (template.type === XpertTypeEnum.Agent || template.type === XpertTypeEnum.Copilot)
    )
  )
  readonly templateSourceGroups = computed(() =>
    TEMPLATE_SOURCES.map((source) => ({
      source,
      count: this.assistantTemplates().filter((item) => this.templateSource(item) === source).length
    })).filter((group) => group.count > 0)
  )
  readonly sourceTemplates = computed(() =>
    this.assistantTemplates()
      .filter(
        (item) =>
          !this.selectedTemplateSources().length || this.selectedTemplateSources().includes(this.templateSource(item))
      )
      .sort(
        (left, right) =>
          TEMPLATE_SOURCES.indexOf(this.templateSource(left)) - TEMPLATE_SOURCES.indexOf(this.templateSource(right))
      )
  )
  readonly templateCategories = computed(() => [
    ...new Set(
      this.sourceTemplates()
        .map((item) => item.category)
        .filter(Boolean)
    )
  ])
  templateCategoryCount(category: string) {
    return this.sourceTemplates().filter((item) => item.category === category).length
  }
  readonly filteredTemplates = computed(() => {
    const search = this.search().trim().toLowerCase()
    const categories = this.selectedTemplateCategories()
    const sources = this.selectedTemplateSources()
    const types = this.selectedTemplateTypes()
    const items = this.assistantTemplates().filter((template) => {
      if (categories.length && !categories.includes(template.category)) {
        return false
      }
      if (sources.length && !sources.includes(this.templateSource(template))) {
        return false
      }
      if (types.length && !types.includes(template.type as XpertTypeEnum)) {
        return false
      }
      return !search || this.templateSearchText(template).includes(search)
    })

    return [...items].sort((left, right) => {
      const sourceOrder =
        TEMPLATE_SOURCES.indexOf(this.templateSource(left)) - TEMPLATE_SOURCES.indexOf(this.templateSource(right))
      if (sourceOrder) return sourceOrder
      if (this.expertSort() === 'updated') {
        return (
          (right.order ?? Number.MIN_SAFE_INTEGER) - (left.order ?? Number.MIN_SAFE_INTEGER) ||
          this.templateTitle(left).localeCompare(this.templateTitle(right))
        )
      }
      if (this.templateSort() === 'name') {
        return this.templateTitle(left).localeCompare(this.templateTitle(right))
      }
      return (left.order ?? Number.MAX_SAFE_INTEGER) - (right.order ?? Number.MAX_SAFE_INTEGER)
    })
  })

  readonly language = injectLanguage()

  #scopeVersion = 0
  #loadedScopeKey: string | null = null
  #expertQueryVersion = 0
  #applicationsLoaded = false
  #templatesLoaded = false

  constructor() {
    effect(() => {
      this.filteredTemplates()
      this.visibleTemplateCount.set(24)
    })
    effect(() => {
      const scopeKey = `${this.scope.key()}:${this.language()}`
      const catalog = this.directory() ? 'all' : this.catalog()
      const scopeChanged = scopeKey !== this.#loadedScopeKey
      if (scopeChanged) {
        this.#loadedScopeKey = scopeKey
        untracked(() => this.resetScope())
      }
      const query = catalog === 'experts' || catalog === 'all' ? this.currentExpertQuery() : null
      untracked(() => {
        if (this.useRemoteExperts()) return
        if (scopeChanged && !query) void this.loadReviewCount()
        if (catalog === 'all') {
          void this.loadApplications(true)
          void this.loadTemplates()
        }
        if (query) void this.loadExperts(query)
        else if (catalog === 'applications') void this.loadApplications()
        else void this.loadTemplates()
      })
    })
  }

  private resetScope() {
    ++this.#scopeVersion
    ++this.#expertQueryVersion
    this.#applicationsLoaded = this.#templatesLoaded = false
    this.experts.set([])
    this.applications.set([])
    this.templates.set([])
    this.businessAreas.set([])
    if (this.selectedBusinessAreaIds().length) this.selectedBusinessAreaIds.set([])
    this.expertTotal.set(null)
    this.reviewableCount.set(0)
    this.loadingExperts.set(false)
    this.loadingMoreExperts.set(false)
    this.loadingApplications.set(false)
    this.loadingTemplates.set(false)
    this.expertLoadError.set(null)
    this.applicationLoadError.set(null)
    this.templateLoadError.set(null)
  }

  setCatalog(catalog: AgentSquareCatalog) {
    this.catalog.set(catalog)
    if (this.#applicationsLoaded && !this.loadingApplications()) this.reconcileApplicationCategory()
  }

  private reconcileApplicationCategory() {
    if (this.catalog() !== 'applications') return
    const available = new Set(this.applicationCategories())
    this.selectedBusinessCategories.update((selected) => selected.filter((category) => available.has(category)))
  }

  async loadExperts(query = this.currentExpertQuery(), append = false) {
    if (append && this.loadingExperts()) return
    const version = ++this.#expertQueryVersion
    this.loadingExperts.set(true)
    this.loadingMoreExperts.set(append)
    this.expertLoadError.set(null)
    try {
      const useCards = !this.directory() || this.canLoadExpertCards(query)
      const page = append ? { ...query, skip: this.experts().length } : query
      const result = useCards
        ? await firstValueFrom(this.#marketplaceService.findMarketplaceCards(page))
        : await firstValueFrom(this.#marketplaceService.findMarketplace(page))
      if (version !== this.#expertQueryVersion) {
        return
      }
      this.experts.set(append ? [...this.experts(), ...result.items] : (result.items ?? []))
      this.businessAreas.set(result.businessAreas ?? [])
      this.expertTotal.set(result.total ?? 0)
      this.reviewableCount.set(result.reviewableCount ?? 0)
    } catch (error) {
      if (version === this.#expertQueryVersion) {
        if (!append) {
          this.experts.set([])
          this.expertTotal.set(null)
          this.reviewableCount.set(0)
        }
        const message = getErrorMessage(error)
        this.expertLoadError.set(message)
      }
    } finally {
      if (version === this.#expertQueryVersion) {
        this.loadingExperts.set(false)
        this.loadingMoreExperts.set(false)
      }
    }
  }

  retryDirectory() {
    if (this.expertLoadError()) void this.loadExperts()
    if (this.applicationLoadError()) void this.loadApplications(true)
    if (this.templateLoadError()) void this.loadTemplates()
  }

  openTemplateDetails(id: string) {
    void this.#router.navigate(['/explore/templates', id])
  }

  // Other catalogs still expose the review inbox without loading the full expert list.
  async loadReviewCount() {
    const version = ++this.#expertQueryVersion
    try {
      const response = await firstValueFrom(this.#marketplaceService.findMarketplaceCards({ sort: 'updated', take: 1 }))
      if (version !== this.#expertQueryVersion) return
      this.reviewableCount.set(response.reviewableCount ?? 0)
      this.expertTotal.set(response.total ?? 0)
    } catch {
      if (version === this.#expertQueryVersion) this.reviewableCount.set(0)
    }
  }

  async loadApplications(silent = false) {
    if (this.#applicationsLoaded) {
      return
    }
    const version = this.#scopeVersion
    this.#applicationsLoaded = true
    this.loadingApplications.set(true)
    this.applicationLoadError.set(null)
    try {
      const result = await firstValueFrom(this.#applicationService.getCatalog())
      if (version === this.#scopeVersion) {
        this.applications.set(result)
        this.reconcileApplicationCategory()
      }
    } catch (error) {
      if (version !== this.#scopeVersion) return
      this.#applicationsLoaded = false
      this.applications.set([])
      const message = getErrorMessage(error)
      this.applicationLoadError.set(message)
      if (!silent) {
        this.#toastr.error(message)
      }
    } finally {
      if (version === this.#scopeVersion) this.loadingApplications.set(false)
    }
  }

  async loadTemplates() {
    if (this.#templatesLoaded) {
      return
    }
    const version = this.#scopeVersion
    this.#templatesLoaded = true
    this.loadingMoreTemplates.set(true)
    this.loadingTemplates.set(true)
    this.templateLoadError.set(null)
    try {
      await lastValueFrom(
        this.#templateService.getSummaries({ assistantsOnly: true }).pipe(
          tap((items) => {
            if (version === this.#scopeVersion) {
              this.templates.set(items)
              this.loadingTemplates.set(false)
            }
          })
        )
      )
    } catch (error) {
      if (version !== this.#scopeVersion) return
      this.#templatesLoaded = false
      const message = getErrorMessage(error)
      this.templateLoadError.set(message)
      if (!this.directory()) this.#toastr.error(message)
    } finally {
      if (version === this.#scopeVersion) {
        this.loadingTemplates.set(false)
        this.loadingMoreTemplates.set(false)
      }
    }
  }

  setExpertSort(sort: ExpertSort) {
    this.expertSort.set(sort)
  }

  setApplicationSort(sort: CatalogSort) {
    this.applicationSort.set(sort)
  }

  setTemplateSort(sort: CatalogSort) {
    this.templateSort.set(sort)
  }

  resetExpertFilters() {
    this.selectedCapability.set(null)
    this.resetExpertScenes()
  }

  resetExpertScenes() {
    this.selectedBusinessAreaIds.set([])
    this.selectedBusinessCategories.set([])
  }

  resetApplicationFilters() {
    this.selectedApplicationCategories.set([])
    this.selectedApplicationTags.set([])
    this.selectedApplicationStatuses.set([])
    this.selectedApplicationScopes.set([])
  }

  resetTemplateFilters() {
    this.selectedTemplateCategories.set([])
    this.selectedTemplateSources.set([])
    this.selectedTemplateTypes.set([])
  }

  toggleBusinessCategory(category: TXpertMarketplaceBusinessCategory) {
    this.selectedBusinessCategories.update((selected) => (selected[0] === category ? [] : [category]))
  }

  toggleBusinessArea(id: string) {
    this.selectedBusinessAreaIds.update((selected) => (selected[0] === id ? [] : [id]))
  }

  toggleApplicationCategory(category: PluginMarketplaceCategory) {
    this.toggle(this.selectedApplicationCategories, category)
  }

  toggleApplicationTag(tag: string) {
    this.toggle(this.selectedApplicationTags, tag)
  }

  toggleApplicationStatus(status: ApplicationStatus) {
    this.toggle(this.selectedApplicationStatuses, status)
  }

  toggleApplicationScope(scope: ApplicationScope) {
    this.toggle(this.selectedApplicationScopes, scope)
  }

  toggleTemplateCategory(category: string) {
    this.selectedTemplateCategories.update((selected) => (selected[0] === category ? [] : [category]))
  }

  toggleTemplateSource(source: TemplateSource) {
    this.selectedTemplateSources.update((selected) => (selected[0] === source ? [] : [source]))
    this.selectedTemplateCategories.set([])
    this.visibleTemplateCount.set(24)
  }

  toggleTemplateType(type: XpertTypeEnum) {
    this.toggle(this.selectedTemplateTypes, type)
  }

  async handleExpertAction(item: IXpertMarketplaceItem, event?: Event) {
    event?.stopPropagation()
    if (this.canUseExpert(item)) {
      void this.#router.navigate(['/chat/x', item.xpert.slug, 'c'])
      return
    }
    if (item.accessStatus === 'requested') {
      return
    }

    const reason = await firstValueFrom(
      this.#dialog.open<string | null>(AgentSquareAccessRequestDialogComponent, {
        data: { item },
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)'
      }).closed
    )
    if (reason == null) {
      return
    }

    try {
      await firstValueFrom(this.#marketplaceService.requestAccess(item.xpert.id, { reason }))
      await this.loadExperts()
    } catch (error) {
      this.#toastr.error(getErrorMessage(error))
    }
  }

  async openReviewDialog() {
    const changed = await firstValueFrom(
      this.#dialog.open<boolean>(AgentSquareReviewRequestsDialogComponent, {
        maxWidth: 'calc(100vw - 32px)',
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog'
      }).closed
    )
    if (changed) {
      await (this.catalog() === 'experts' || this.directory() ? this.loadExperts() : this.loadReviewCount())
    }
  }

  canUseExpert(item: IXpertMarketplaceItem) {
    return ['owned', 'accessible', 'approved'].includes(item.accessStatus)
  }

  expertActionLabel(item: IXpertMarketplaceItem) {
    if (this.canUseExpert(item)) {
      return this.#translate.instant('XP.Explore.AgentSquare.UseNow', { Default: 'Use now' })
    }
    if (item.accessStatus === 'requested') {
      return this.#translate.instant('XP.Explore.AgentSquare.Pending', { Default: 'Pending approval' })
    }
    return this.#translate.instant('XP.Explore.AgentSquare.RequestAccess', { Default: 'Request access' })
  }

  expertAccessLabel(item: IXpertMarketplaceItem) {
    if (this.canUseExpert(item)) {
      return this.#translate.instant('XP.Explore.AgentSquare.Access.Available', { Default: 'Available' })
    }
    if (item.accessStatus === 'requested') {
      return this.#translate.instant('XP.Explore.AgentSquare.Access.Pending', { Default: 'Pending' })
    }
    if (item.accessStatus === 'rejected') {
      return this.#translate.instant('XP.Explore.AgentSquare.Access.Rejected', { Default: 'Request rejected' })
    }
    return this.#translate.instant('XP.Explore.AgentSquare.Access.Protected', { Default: 'Access required' })
  }

  isFeatured(item: IXpertMarketplaceItem, index: number) {
    return item.marketplace.featured === true || (index === 0 && this.showRecommendations())
  }

  expertArea(item: IXpertMarketplaceItem): string | undefined {
    const category = item.marketplace.businessCategories?.[0]
    return (
      item.xpert.businessArea?.name || (category ? this.#translate.instant(this.businessLabelKey(category)) : undefined)
    )
  }

  applicationSubtitle(item: PluginApplicationCatalogItem): string {
    return [
      this.#translate.instant(this.applicationStatusLabelKey(item.status.status)),
      this.applicationDeveloper(item)
    ]
      .filter(Boolean)
      .join(' · ')
  }

  expertTitle(item: IXpertMarketplaceItem | null) {
    return item?.xpert.title || item?.xpert.titleCN || item?.xpert.name || ''
  }

  expertSummary(item: IXpertMarketplaceItem | null) {
    return (
      localizedCatalogText(item?.marketplace.summary, this.#translate.currentLang) ||
      localizedCatalogText(item?.xpert.description, this.#translate.currentLang)
    )
  }

  expertCreator(item: IXpertMarketplaceItem) {
    const creator = item.xpert.createdBy
    const fullName = [creator?.firstName, creator?.lastName].filter(Boolean).join(' ')
    return (
      fullName ||
      creator?.username ||
      creator?.email ||
      this.#translate.instant('XP.Explore.AgentSquare.UnknownCreator', { Default: 'Organization expert' })
    )
  }

  expertTags(item: IXpertMarketplaceItem) {
    return [
      ...(item.marketplace.capabilityTags ?? []),
      ...(item.marketplace.technical?.categories ?? []).map((category) =>
        this.#translate.instant(this.technicalLabelKey(category))
      )
    ]
  }

  openApplicationDetails(item: PluginApplicationCatalogItem, setup = false) {
    void this.#router.navigate(['/explore/apps', item.application.appName], {
      queryParams: {
        plugin: item.application.pluginName,
        ...(setup ? { setup: 1 } : {})
      }
    })
  }

  async handleApplicationAction(item: PluginApplicationCatalogItem, event?: Event) {
    event?.stopPropagation()
    if (item.status.status === 'ready' && item.status.assistantSlug) {
      void this.#router.navigate(['/chat/x', item.status.assistantSlug, 'c'])
      return
    }
    if (item.status.initializationAccess === 'organization_required') {
      if (await this.scope.choose(true)) this.openApplicationDetails(item, true)
      return
    }
    const canSetup =
      item.status.initializationAccess === 'allowed' &&
      ['not_installed', 'failed', 'degraded'].includes(item.status.status)
    this.openApplicationDetails(item, canSetup)
  }

  applicationActionDisabled(item: PluginApplicationCatalogItem) {
    return item.status.status === 'initializing'
  }

  applicationActionLabel(item: PluginApplicationCatalogItem) {
    if (item.status.status !== 'ready') {
      if (item.status.initializationAccess === 'role_required') {
        return this.#translate.instant('XP.Explore.Application.Action.ContactAdministrator', {
          Default: 'Contact administrator'
        })
      }
      if (item.status.initializationAccess === 'organization_required') {
        return this.#translate.instant('XP.Explore.Application.Action.SwitchOrganization', {
          Default: 'Switch organization'
        })
      }
      if (item.status.initializationAccess === 'unsupported') {
        return this.#translate.instant('XP.Explore.Application.Action.NotSupported', { Default: 'Not supported yet' })
      }
    }
    switch (item.status.status) {
      case 'configuring':
        return this.#translate.instant('XP.Explore.Application.Action.ContinueConfiguration')
      case 'ready':
        return this.#translate.instant('XP.Explore.Application.Action.Open', { Default: 'Open application' })
      case 'initializing':
        return this.#translate.instant('XP.Explore.Application.Action.Initializing', { Default: 'Initializing…' })
      case 'degraded':
      case 'failed':
        return this.#translate.instant('XP.Explore.Application.Action.Repair', { Default: 'Repair application' })
      default:
        return this.#translate.instant('XP.Explore.Application.Action.ApplyToOrganization', {
          Default: 'Apply to current organization'
        })
    }
  }

  applicationTitle(item: PluginApplicationCatalogItem) {
    return localizedCatalogText(item.application.displayName, this.#translate.currentLang) || item.application.appName
  }

  applicationSummary(item: PluginApplicationCatalogItem) {
    return (
      localizedCatalogText(item.application.config.presentation?.tagline, this.#translate.currentLang) ||
      localizedCatalogText(item.application.description, this.#translate.currentLang)
    )
  }

  applicationDeveloper(item: PluginApplicationCatalogItem) {
    return item.application.config.presentation?.developer || item.application.pluginName
  }

  applicationSearchText(item: PluginApplicationCatalogItem) {
    return [
      this.applicationTitle(item),
      this.applicationSummary(item),
      this.applicationDeveloper(item),
      item.marketplace.category,
      item.marketplace.subcategory,
      ...item.marketplace.tags
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
  }

  applicationStatusLabelKey(status: ApplicationStatus) {
    const keys: Record<ApplicationStatus, string> = {
      configuring: 'Configuring',
      ready: 'Ready',
      not_installed: 'NotInstalled',
      initializing: 'Initializing',
      degraded: 'Degraded',
      failed: 'Failed'
    }
    return `XP.Explore.Application.Status.${keys[status]}`
  }

  applicationScopeLabelKey(scope: ApplicationScope) {
    const keys: Record<ApplicationScope, string> = {
      tenant: 'Tenant',
      organization: 'Organization',
      personal: 'Personal'
    }
    return `XP.Explore.Application.Scope.${keys[scope]}`
  }

  templateTitle(template: TXpertTemplateSummary) {
    return (
      localizedCatalogText(template.title, this.#translate.currentLang) ||
      localizedCatalogText(template.name, this.#translate.currentLang)
    )
  }

  templateSummary(template: TXpertTemplateSummary) {
    return localizedCatalogText(template.description, this.#translate.currentLang)
  }

  templateSource(template: TXpertTemplateSummary): TemplateSource {
    switch (template.source) {
      case 'agent-plugin':
      case 'plugin':
      case 'builtin':
      case 'shared':
        return template.source
      case undefined:
        return 'builtin'
      default:
        return 'other'
    }
  }

  templateProvider(template: TXpertTemplateSummary) {
    if (['plugin', 'agent-plugin'].includes(this.templateSource(template))) {
      return (
        template.pluginDisplayName ||
        template.pluginName ||
        this.#translate.instant('XP.Explore.AgentSquare.TemplateSource.plugin', { Default: 'Plugin provided' })
      )
    }
    if (this.templateSource(template) === 'shared') {
      return this.#translate.instant('XP.Explore.AgentSquare.TemplateSource.shared', { Default: 'Shared template' })
    }
    return this.#translate.instant('XP.Explore.AgentSquare.TemplateSource.builtin', { Default: 'Built in' })
  }

  templateSearchText(template: TXpertTemplateSummary) {
    return [
      this.templateTitle(template),
      this.templateSummary(template),
      template.name,
      template.category,
      template.pluginName,
      template.pluginDisplayName
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
  }

  openTemplate(template: TXpertTemplateSummary, event?: Event) {
    event?.stopPropagation()
    this.#dialog
      .open<BlankXpertWizardResult>(XpertNewBlankComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        width: '1360px',
        maxWidth: 'calc(100vw - 32px)',
        disableClose: true,
        data: createAgentTemplateWizardData(template.id, this.workspace())
      })
      .closed.subscribe((result) => {
        if (result?.xpert?.id) {
          void this.#router.navigate(['/xpert/x', result.xpert.id])
        }
      })
  }

  businessLabelKey(category: TXpertMarketplaceBusinessCategory | PluginMarketplaceCategory) {
    return `XP.Plugin.MarketplaceCategory_${category}`
  }

  technicalLabelKey(category: TXpertMarketplaceTechnicalCategory) {
    return `XP.Explore.AgentSquare.Technical.${category}`
  }

  private currentExpertQuery() {
    const capability = this.selectedCapability()
    return {
      ...(capability ? { technicalCategories: [capability] } : {}),
      search: this.search(),
      businessAreaIds: this.selectedBusinessAreaIds(),
      businessCategories: this.selectedBusinessCategories(),
      sort: this.expertSort(),
      take: 60
    }
  }

  private canLoadExpertCards(query: ReturnType<ExploreAgentSquareComponent['currentExpertQuery']>) {
    return ![
      query.search,
      query.businessAreaIds?.length,
      query.businessCategories?.length,
      query.technicalCategories?.length
    ].some(Boolean)
  }

  private catalogUpdatedAt(value?: string) {
    const timestamp = value ? Date.parse(value) : Number.NaN
    return Number.isNaN(timestamp) ? 0 : timestamp
  }

  private toggle<T>(signalValue: WritableSignal<T[]>, value: T) {
    signalValue.update((items) => (items.includes(value) ? items.filter((item) => item !== value) : [...items, value]))
  }
}
