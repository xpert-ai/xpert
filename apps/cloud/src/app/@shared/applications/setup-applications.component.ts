import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { NgClass, NgTemplateOutlet } from '@angular/common'
import {
  afterNextRender,
  Component,
  ElementRef,
  DestroyRef,
  Injector,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { toSignal } from '@angular/core/rxjs-interop'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import {
  XpI18nPipe,
  ZardAlertComponent,
  ZardBadgeComponent,
  ZardButtonComponent,
  ZardInputDirective,
  ZardIconComponent,
  ZardLoaderComponent,
  ZardMenuImports,
  ZardSearchInputComponent
} from '@xpert-ai/headless-ui'
import {
  AiFeatureEnum,
  AIPermissionsEnum,
  RequestScopeLevel,
  type IconDefinition,
  type SetupApplicationCatalogItem,
  type PluginApplicationStatusSummary,
  type IOrganization,
  type XpertWorkspaceDataScope
} from '@xpert-ai/contracts'
import { SetupApplicationCoordinator } from '@cloud/app/@core/services/setup-application-coordinator.service'
import { SetupApplicationsService } from '@cloud/app/@core/services/setup-applications.service'
import { OnboardingProgressService } from '@cloud/app/@core/services/onboarding-progress.service'
import { getErrorMessage } from '@cloud/app/@core'
import { injectOrganization, Store } from '@cloud/app/@core/state'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { ApplicationSetupInlineComponent } from './app-setup-inline.component'
import { APPLICATION_SETUP_CONTEXT, type ApplicationSetupContext } from './app-setup-context'
import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'
import { APPLICATION_SETUP_NAVIGATION } from './application-setup-navigation'

const filterLabels = {
  all: 'XP.EntryOnboarding.AllStatuses',
  pending: 'XP.Onboarding.ApplicationNotInitialized',
  ready: 'XP.Onboarding.ApplicationInitialized',
  unavailable: 'XP.EntryOnboarding.Unavailable',
  installable: 'XP.EntryOnboarding.NotInstalled'
} as const
type DirectoryFilter = keyof typeof filterLabels

type CatalogLoadMode = 'resume' | 'recheck'

@Component({
  standalone: true,
  selector: 'xp-setup-applications',
  host: {
    class: 'w-full min-w-0 text-foreground',
    '[class]': "fixedLayout() ? 'flex h-full min-h-0 flex-col overflow-hidden' : 'block overflow-y-auto'"
  },
  providers: [SetupApplicationCoordinator],
  imports: [
    NgClass,
    NgTemplateOutlet,
    ZardAlertComponent,
    ZardBadgeComponent,
    ZardLoaderComponent,
    ...ZardMenuImports,
    ZardSearchInputComponent,
    ReactiveFormsModule,
    RouterLink,
    TranslateModule,
    XpI18nPipe,
    ZardButtonComponent,
    ZardInputDirective,
    ZardIconComponent,
    ApplicationSetupInlineComponent,
    IconComponent
  ],
  templateUrl: './setup-applications.component.html'
})
export class SetupApplicationsComponent implements OnInit {
  readonly navigation = inject(APPLICATION_SETUP_NAVIGATION, { optional: true })
  readonly setup = inject(SetupApplicationCoordinator)
  readonly #setup = inject(SetupApplicationsService)
  readonly #onboarding = inject(OnboardingProgressService)
  readonly finishing = signal(false)
  readonly #store = inject(Store)
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #destroy = inject(DestroyRef)
  readonly #injector = inject(Injector)
  readonly #flows = inject(SetupApplicationFlowService)
  #loadVersion = 0
  #selectionSave: Promise<void> | null = null
  #pendingSelectionKey: string | null = null
  protected lastLoadMode: CatalogLoadMode = 'resume'
  readonly fixedLayout = input(false)
  readonly showIntroduction = input(true)
  readonly embedded = input(false)
  readonly disabled = input(false)
  readonly workspaceDataScope = input<XpertWorkspaceDataScope>('shared')
  readonly organization = injectOrganization()
  readonly defaultOrganization = signal<IOrganization | null>(null)
  readonly requiresOrganizationSwitch = signal(false)
  readonly returnToBosi = computed(
    () => this.embedded() || this.#route.snapshot.queryParamMap.get('returnTo') === 'bosi'
  )
  readonly returnParams = computed<{
    returnTo?: string
    workspaceDataScope?: XpertWorkspaceDataScope
    returnUrl?: string
  }>(() =>
    this.returnToBosi()
      ? {
          returnTo: 'bosi',
          workspaceDataScope: this.embedded()
            ? this.workspaceDataScope()
            : this.#route.snapshot.queryParamMap.get('workspaceDataScope') === 'user'
              ? 'user'
              : 'shared'
        }
      : this.applicationReturnParams()
  )
  readonly statusKeys = {
    not_installed: 'XP.Explore.Application.Status.NotInstalled',
    configuring: 'XP.Explore.Application.Status.Configuring',
    initializing: 'XP.Explore.Application.Status.Initializing',
    ready: 'XP.Explore.Application.Status.Ready',
    failed: 'XP.Explore.Application.Status.Failed',
    degraded: 'XP.Explore.Application.Status.Degraded'
  }
  readonly search = new FormControl('', { nonNullable: true })
  readonly searchText = toSignal(this.search.valueChanges, { initialValue: '' })
  readonly items = signal<SetupApplicationCatalogItem[]>([])
  readonly loading = signal(true)
  readonly panelBusy = signal<Record<string, boolean>>({})
  readonly hasActiveSetup = computed(
    () =>
      Object.values(this.setup.progress()).some((item) => item.busy) || Object.values(this.panelBusy()).some(Boolean)
  )
  readonly selectedKey = signal<string | null>(null)
  readonly panels = signal<Array<{ key: string; injector: Injector }>>([])
  readonly selected = computed(() => this.items().find((item) => this.itemKey(item) === this.selectedKey()))
  readonly error = signal<string | null>(null)
  readonly selectionError = signal<string | null>(null)
  readonly readyApplications = computed(() => this.items().filter((item) => this.isReady(item)))
  readonly readyCount = computed(() => this.readyApplications().length)
  readonly showDetail = signal(false)
  readonly catalogFailed = signal(false)
  readonly fallbackIcon: IconDefinition = { type: 'font', value: 'huge-apps' }
  readonly filterLabels = filterLabels
  readonly filterKeys = Object.keys(filterLabels) as DirectoryFilter[]
  readonly statusFilter = signal<DirectoryFilter>('all')
  readonly statusColors = {
    ready: 'text-text-success',
    unavailable: 'text-text-warning',
    pending: 'text-muted-foreground',
    installable: 'text-muted-foreground'
  }
  readonly badgeColors = {
    ready: 'bg-success/10 text-text-success',
    unavailable: 'bg-warning/10 text-text-warning',
    pending: 'bg-primary/10 text-primary',
    installable: 'bg-muted text-muted-foreground'
  }
  private readonly directory = viewChild<ElementRef<HTMLElement>>('directoryPane')
  private readonly directoryList = viewChild<ElementRef<HTMLElement>>('directoryList')
  private readonly detail = viewChild<ElementRef<HTMLElement>>('detailPane')
  private readonly back = viewChild('backToList', { read: ElementRef<HTMLElement> })
  #listScroll = 0

  readonly filtered = computed(() => {
    const search = this.searchText().trim().toLowerCase()
    const filter = this.statusFilter()
    return this.items().filter((item) => {
      if (filter !== 'all' && this.filterState(item) !== filter) return false
      if (!search) return true
      const fields = [item.appName, ...localizedValues(item.displayName), ...localizedValues(item.description)]
      if (this.navigation) {
        for (const feature of item.application?.application.config.presentation?.features ?? []) {
          fields.push(...localizedValues(feature.title), ...localizedValues(feature.description))
        }
      }
      return fields.join(' ').toLowerCase().includes(search)
    })
  })
  readonly installed = computed(() => this.filtered().filter((item) => this.isInstalled(item)))
  readonly uninstalled = computed(() => this.filtered().filter((item) => !this.isInstalled(item)))
  readonly directoryGroups = computed(() => [
    { label: 'XP.EntryOnboarding.Installed', items: this.installed() },
    { label: 'XP.EntryOnboarding.NotInstalled', items: this.uninstalled() }
  ])
  readonly canFinish = computed(
    () =>
      !this.navigation ||
      (!this.loading() &&
        !this.catalogFailed() &&
        (this.navigation.completed() || this.readyCount() > 0 || (!this.items().length && !this.error())))
  )

  constructor() {
    effect(() => {
      if (this.setup.completedRevision()) untracked(() => void this.load())
    })
  }

  ngOnInit() {
    void this.load()
  }

  async load(mode: CatalogLoadMode = 'resume') {
    const version = ++this.#loadVersion
    this.lastLoadMode = mode
    this.loading.set(true)
    this.error.set(null)
    try {
      if (this.embedded()) {
        const { organization } = await firstValueFrom(this.#setup.context())
        if (this.#destroy.destroyed || version !== this.#loadVersion) return
        this.defaultOrganization.set(organization)
        this.requiresOrganizationSwitch.set(!this.isDefaultOrganization())
        if (this.requiresOrganizationSwitch()) return
      }
      await this.loadCatalog(version, mode)
      if (!this.#destroy.destroyed && version === this.#loadVersion) this.catalogFailed.set(false)
    } catch (error) {
      if (!this.#destroy.destroyed && version === this.#loadVersion) {
        this.catalogFailed.set(true)
        this.error.set(getErrorMessage(error))
      }
    } finally {
      if (!this.#destroy.destroyed && version === this.#loadVersion) this.loading.set(false)
    }
  }

  private isDefaultOrganization() {
    const scope = this.#store.activeScope
    return scope.level === RequestScopeLevel.ORGANIZATION && scope.organizationId === this.defaultOrganization()?.id
  }

  private async loadCatalog(version: number, mode: CatalogLoadMode) {
    const items = await firstValueFrom(this.#setup.catalog())
    if (this.#destroy.destroyed || version !== this.#loadVersion) return
    if (this.embedded() && !this.isDefaultOrganization()) {
      this.requiresOrganizationSwitch.set(true)
      return
    }
    this.items.set(items)
    const resumeMode = mode === 'recheck' ? 'recheck' : this.embedded() ? 'dialog' : 'inline'
    for (const item of items) this.setup.resume(item, resumeMode)
    if (!this.embedded()) {
      const available = new Set(
        items.filter((item) => item.availability === 'available').map((item) => this.itemKey(item))
      )
      this.panels.update((panels) => panels.filter((panel) => available.has(panel.key)))
      if (!this.selected()) {
        // A fallback after a catalog change is not a new browsing request.
        this.#pendingSelectionKey = null
        this.selectionError.set(null)
      }
      const current = this.navigation?.current()
      const selected =
        this.selected() ??
        items.find((item) => item.pluginName === current?.pluginName && item.appName === current?.appName) ??
        items.find((item) => item.availability === 'available') ??
        items[0]
      if (!selected) this.showDetail.set(false)
      if (selected) {
        this.selectedKey.set(this.itemKey(selected))
        this.ensurePanel(selected)
      }
    }
  }

  itemKey(item: SetupApplicationCatalogItem) {
    return JSON.stringify([item.pluginName, item.appName])
  }

  isInstalled(item: SetupApplicationCatalogItem) {
    return !!item.application || item.availability === 'available' || item.availability === 'activating'
  }

  isReady(item: SetupApplicationCatalogItem) {
    return item.availability === 'available' && item.application?.status.status === 'ready'
  }

  canOpenPluginManagement() {
    return (
      this.#store.hasFeatureEnabled(AiFeatureEnum.FEATURE_XPERT) &&
      this.#store.hasPermission(AIPermissionsEnum.XPERT_EDIT)
    )
  }

  showPluginRecovery(item: SetupApplicationCatalogItem) {
    const progress = this.progress(item)
    return (
      !progress?.busy &&
      (item.availability === 'unavailable' ||
        item.availability === 'activating' ||
        (item.availability === 'installable' && progress?.stage === 'failed'))
    )
  }

  filterState(item: SetupApplicationCatalogItem): Exclude<DirectoryFilter, 'all'> {
    if (item.availability === 'unavailable') return 'unavailable'
    if (!this.isInstalled(item)) return 'installable'
    return this.isReady(item) ? 'ready' : 'pending'
  }

  directoryStatus(item: SetupApplicationCatalogItem) {
    const progress = this.progress(item)
    if (!progress?.busy && progress?.stage !== 'failed') {
      if (item.availability === 'unavailable') return filterLabels.unavailable
      if (item.availability === 'installable') return filterLabels.installable
    }
    return this.progressLabel(item)
  }

  clearFilters() {
    this.statusFilter.set('all')
    this.search.setValue('')
    this.directory()?.nativeElement.querySelector('input')?.focus()
  }

  showDirectory() {
    this.showDetail.set(false)
    afterNextRender(
      () => {
        const list = this.directoryList()?.nativeElement
        if (!list) return
        list.scrollTop = this.#listScroll
        const current = list.querySelector<HTMLElement>('[aria-pressed=true]')
        const target = current ?? this.directory()?.nativeElement.querySelector('input')
        target?.focus({ preventScroll: true })
      },
      { injector: this.#injector }
    )
  }

  private revealDetail() {
    this.#listScroll = this.directoryList()?.nativeElement.scrollTop ?? 0
    this.showDetail.set(true)
    afterNextRender(
      () => {
        const pane = this.detail()?.nativeElement
        if (pane) pane.scrollTop = 0
        // The back action is only rendered visibly when the directory is hidden.
        this.back()?.nativeElement.focus({ preventScroll: true })
      },
      { injector: this.#injector }
    )
  }

  async selectApplication(item: SetupApplicationCatalogItem) {
    if (this.disabled() || this.finishing() || this.hasActiveSetup() || this.navigation?.busy()) return
    if (this.navigation) this.revealDetail()
    const key = this.itemKey(item)
    if (key === this.selectedKey() && !this.selectionError()) return
    this.selectedKey.set(key)
    this.ensurePanel(item)
    if (!this.navigation) return
    this.selectionError.set(null)
    this.#pendingSelectionKey = key
    this.#selectionSave ??= this.saveSelection(item)
    await this.#selectionSave
  }

  /** Mount details immediately. Only the latest selection needs a write after the in-flight one. */
  private async saveSelection(item: SetupApplicationCatalogItem) {
    try {
      while (!this.#destroy.destroyed) {
        await this.navigation.select({ pluginName: item.pluginName, appName: item.appName })
        const latest = this.selected()
        if (!latest || !this.#pendingSelectionKey || this.#pendingSelectionKey === this.itemKey(item)) break
        item = latest
      }
    } catch (error) {
      // A conflict refreshes the authoritative revision. Never replay the next selection automatically.
      if (!this.#destroy.destroyed && this.#pendingSelectionKey) this.selectionError.set(getErrorMessage(error))
    } finally {
      this.#pendingSelectionKey = null
      this.#selectionSave = null
    }
  }

  retryReadOrSelection() {
    const item = this.selected()
    if (!this.error() && this.selectionError() && item) return this.selectApplication(item)
    return this.load(this.lastLoadMode)
  }

  async deferApplications() {
    if (this.finishing()) return
    this.finishing.set(true)
    try {
      if (this.#selectionSave) await this.#selectionSave
      if (!this.#destroy.destroyed) await this.navigation?.defer()
    } catch (error) {
      if (!this.#destroy.destroyed) this.error.set(getErrorMessage(error))
    } finally {
      this.finishing.set(false)
    }
  }

  private ensurePanel(item: SetupApplicationCatalogItem) {
    const key = this.itemKey(item)
    if (item.availability !== 'available' || this.panels().some((panel) => panel.key === key)) return
    const context: ApplicationSetupContext = {
      pluginName: item.pluginName,
      appName: item.appName,
      operationId: this.#flows.get(item.pluginName, item.appName)?.operationId,
      close: (status) => this.applicationStatusChanged(item, status)
    }
    this.panels.update((panels) => [
      ...panels,
      {
        key,
        injector: Injector.create({
          parent: this.#injector,
          providers: [{ provide: APPLICATION_SETUP_CONTEXT, useValue: context }]
        })
      }
    ])
  }

  private applicationStatusChanged(item: SetupApplicationCatalogItem, status?: PluginApplicationStatusSummary) {
    if (status) this.setup.acceptStatus(item, status)
  }

  setPanelBusy(key: string, busy: boolean) {
    this.panelBusy.update((current) => ({ ...current, [key]: busy }))
  }

  prepareApplication(item: SetupApplicationCatalogItem) {
    if (this.disabled() || this.finishing() || this.hasActiveSetup() || item.availability === 'unavailable') return
    return this.setup.prepare(item)
  }

  private applicationReturnParams() {
    const returnUrl = applicationSetupTarget(this.#route.snapshot.queryParamMap.get('returnUrl'))
    return returnUrl ? { returnUrl } : {}
  }

  changeStep(index: number) {
    if (index === 1 && !this.hasActiveSetup() && !this.finishing())
      return this.#router.navigate(['/onboarding/models'], { queryParams: this.applicationReturnParams() })
  }

  async enterOrganization() {
    if (this.navigation) {
      if (this.finishing() || this.hasActiveSetup() || this.loading() || !this.canFinish()) return false
      this.finishing.set(true)
      try {
        if (this.#selectionSave) await this.#selectionSave
        if (this.#destroy.destroyed || this.selectionError() || !this.canFinish() || this.hasActiveSetup()) return false
        await this.navigation.finish(
          this.readyApplications().map(({ pluginName, appName }) => ({ pluginName, appName }))
        )
        return true
      } catch (error) {
        if (!this.#destroy.destroyed) this.error.set(getErrorMessage(error))
        return false
      } finally {
        this.finishing.set(false)
      }
    }
    if (this.returnToBosi())
      return this.#router.navigate(['/chat/bosi'], {
        queryParams: { onboarding: 'bosi', workspaceDataScope: this.returnParams().workspaceDataScope }
      })
    if (this.finishing()) return false
    this.finishing.set(true)
    try {
      await this.#onboarding.finish()
      const returnUrl = this.applicationReturnParams().returnUrl
      return returnUrl ? await this.#router.navigateByUrl(returnUrl) : await this.#router.navigate(['/'])
    } catch (error) {
      this.error.set(getErrorMessage(error))
      return false
    } finally {
      this.finishing.set(false)
    }
  }

  async configureApplication(item: SetupApplicationCatalogItem) {
    if (this.disabled() || item.availability === 'unavailable') return
    if (this.isReady(item)) return this.setup.configure(item)
    return this.setup.start(item)
  }

  progress(item: SetupApplicationCatalogItem) {
    return this.setup.progress()[item.id]
  }

  progressLabel(item: SetupApplicationCatalogItem) {
    const progress = this.progress(item)
    if (item.availability !== 'available' && !progress?.busy && progress?.stage !== 'failed')
      return this.statusLabel(item)
    const stage = progress?.stage
    switch (stage) {
      case 'installing':
        return 'XP.Onboarding.ApplicationInstalling'
      case 'activating':
        return 'XP.Onboarding.ApplicationActivating'
      case 'restarting':
        return 'XP.Onboarding.ApplicationRestarting'
      case 'waiting_restart':
        return 'XP.Onboarding.ApplicationWaitingRestart'
      case 'initializing':
        return 'XP.Onboarding.ApplicationInitializing'
      case 'configuring':
        return 'XP.Onboarding.ApplicationConfiguration'
      case 'failed':
        return 'XP.Onboarding.ApplicationSetupFailed'
      case 'ready':
        return 'XP.Onboarding.ApplicationInitialized'
      default:
        return this.statusLabel(item)
    }
  }

  actionLabel(item: SetupApplicationCatalogItem) {
    if (this.progress(item)?.stage === 'failed') return 'XP.Onboarding.ApplicationRetry'
    if (this.progress(item)?.stage === 'configuring') return 'XP.Onboarding.ContinueApplicationSetup'
    if (this.isReady(item)) return 'XP.Onboarding.ApplicationReady'
    if (item.availability === 'installable') return 'XP.Onboarding.InstallAndInitializeApplication'
    if (item.availability === 'activating') return 'XP.Onboarding.ContinueApplicationSetup'
    if (item.availability === 'unavailable') return 'XP.Onboarding.ApplicationUnavailable'
    return 'XP.Onboarding.InitializeApplication'
  }

  statusLabel(item: SetupApplicationCatalogItem) {
    if (item.availability === 'unavailable') return 'XP.Onboarding.ApplicationUnavailable'
    if (item.availability === 'activating') return 'XP.Onboarding.ApplicationActivating'
    if (item.availability === 'installable') return 'XP.Onboarding.ApplicationPluginNotInstalled'
    if (this.isReady(item)) return 'XP.Onboarding.ApplicationInitialized'
    if (item.application?.status.status === 'not_installed') return 'XP.Onboarding.ApplicationNotInitialized'
    return item.application ? this.statusKeys[item.application.status.status] : 'XP.Onboarding.ApplicationUnavailable'
  }

  openDefaultOrganization() {
    if (this.disabled()) return
    return this.#router.navigate(['/onboarding/apps'], { queryParams: this.returnParams() })
  }
}

function localizedValues(value: SetupApplicationCatalogItem['displayName'] | undefined): string[] {
  return typeof value === 'string' ? [value] : Object.values(value ?? {})
}
