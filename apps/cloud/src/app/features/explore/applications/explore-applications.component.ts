import {
  directoryCategories,
  directoryStates,
  applicationAction,
  canReconfigure,
  type DirectoryAction
} from '../../../../../../../libs/utils/application-directory'
import { AsyncPipe, NgClass, NgTemplateOutlet } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core'
import { rxResource, toSignal } from '@angular/core/rxjs-interop'
import { Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { AIPermissionsEnum, PermissionsEnum, type PluginMarketplaceCategory } from '@xpert-ai/contracts'
import {
  ZardAlertDialogService,
  ZardButtonComponent,
  ZardCardImports,
  ZardIconComponent,
  ZardMenuImports
} from '@xpert-ai/headless-ui'
import { catchError, firstValueFrom, map, type Observable, of, shareReplay, tap } from 'rxjs'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import {
  PluginApplicationService,
  type ManagementScope,
  type ManagementList
} from '@cloud/app/@core/services/plugin-application.service'
import { MarketplacePluginActivation } from './marketplace-plugin-activation'
import { Store } from '@cloud/app/@core/state'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { ApplicationManagementHostComponent } from '@cloud/app/@shared/applications/application-management-host.component'
import {
  applicationStatusKeys,
  directoryApplications,
  partitionApplications,
  type DirectoryApplication,
  type ApplicationState
} from './application-directory'

@Component({
  standalone: true,
  selector: 'xp-explore-applications',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    AsyncPipe,
    NgClass,
    NgTemplateOutlet,
    TranslateModule,
    IconComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardMenuImports,
    ...ZardCardImports,
    ApplicationManagementHostComponent
  ],
  providers: [MarketplacePluginActivation],
  templateUrl: './explore-applications.component.html',
  host: { class: 'block min-h-0 min-w-0 w-full' }
})
export class ExploreApplicationsComponent {
  readonly active = input(true)
  readonly search = input('')
  readonly installationScope = input<string | null>(null)
  readonly management = computed<ManagementScope | null>(() => {
    const scope = this.installationScope()
    return this.canInitialize() && (scope === 'organization' || scope === 'personal') ? scope : null
  })
  readonly scopes = ['organization', 'personal'] as const
  readonly needsOrganization = computed(() => !!this.management() && this.scope.isTenant())
  readonly clearSearch = output<void>()
  private readonly api = inject(PluginApplicationService)
  private readonly store = inject(Store)
  private readonly scope = inject(ApplicationScopeService)
  private readonly router = inject(Router)
  private readonly dialog = inject(ZardAlertDialogService)
  private readonly i18n = inject(TranslateService)
  private readonly destroy = inject(DestroyRef)
  private readonly language = injectLanguage()
  private readonly selectedOrganization = toSignal(
    this.store.selectedOrganization$ ?? of(this.store.selectedOrganization),
    {
      initialValue: this.store.selectedOrganization
    }
  )
  private readonly permissions = toSignal(this.store.userRolePermissions$)
  readonly activation = inject(MarketplacePluginActivation)
  readonly canInitialize = computed(() => {
    this.permissions()
    return this.store.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)
  })
  readonly canInstall = computed(() => {
    this.permissions()
    return (
      !this.management() &&
      !this.scope.isTenant() &&
      this.canInitialize() &&
      (this.store.hasPermission(AIPermissionsEnum.XPERT_EDIT) ||
        this.store.hasPermission(PermissionsEnum.SUPER_ADMIN_EDIT))
    )
  })
  readonly organizationId = computed(() => this.selectedOrganization()?.id ?? null)
  readonly useRemoteDirectory = computed(() => !this.scope.isTenant() && !!this.organizationId())
  private scopeVersion = 0
  constructor() {
    effect(() => {
      this.scope.key()
      this.canInstall()
      this.scopeVersion++
    })
  }
  readonly cards = rxResource({
    params: () => (this.needsOrganization() ? undefined : { key: this.scope.key(), scope: this.management() }),
    stream: ({ params }): Observable<ManagementList> =>
      params.scope
        ? this.api.managementList(params.scope)
        : this.api.getCards().pipe(map((cards) => ({ cards, unavailable: [] })))
  })
  readonly market = rxResource({
    params: () => (this.canInstall() ? this.scope.key() : undefined),
    stream: () => this.api.getMarketplaceApplications()
  })
  readonly rows = computed(() =>
    directoryApplications(
      this.cards.hasValue()
        ? this.cards
            .value()
            .cards.filter(
              (card) =>
                card.status.status === 'ready' ||
                (card.status.status === 'degraded' && card.application.scope === 'organization') ||
                this.canInitialize()
            )
        : [],
      this.cards.hasValue() && this.canInstall() && this.market.hasValue() ? this.market.value() : undefined,
      this.language() ?? this.i18n.currentLang
    )
  )
  readonly unavailable = computed(() => {
    const term = this.search().trim().toLocaleLowerCase()
    if (!this.management() || !this.cards.hasValue() || this.category() || this.state()) return []
    return this.cards
      .value()
      .unavailable.filter((row) => (row.pluginName + ' ' + row.appName).toLocaleLowerCase().includes(term))
  })

  async switchManagement(installationScope: ManagementScope | null) {
    if (installationScope && this.scope.isTenant() && !(await this.scope.choose(true))) return
    if (this.destroy.destroyed) return
    this.state.set(null)
    this.category.set(null)
    await this.router.navigate(['/explore'], {
      queryParams: { tab: 'agent-square', catalog: 'applications', installationScope },
      queryParamsHandling: 'merge'
    })
  }

  readonly category = signal<PluginMarketplaceCategory | null>(null)
  readonly state = signal<ApplicationState | null>(null)
  readonly categoryOptions = computed(() => [null, ...this.categories()])
  readonly stateOptions = computed(() => [null, ...this.states()])
  readonly statusKeys = applicationStatusKeys
  readonly categories = computed(() =>
    directoryCategories.filter((key) =>
      this.rows().some((row) => row.category === key || (key === 'featured' && row.featured))
    )
  )
  readonly states = computed(() => directoryStates.filter((key) => this.rows().some((row) => row.state === key)))
  private readonly missingCovers = signal(new Set<string>())
  private readonly covers = new Map<string, Observable<string | null>>()
  readonly directory = computed(() =>
    partitionApplications(
      this.rows(),
      this.search(),
      this.category(),
      this.state(),
      this.missingCovers(),
      !!this.management()
    )
  )
  readonly officialPreviewSize = 4
  readonly showAllOfficial = signal(false)
  readonly groupIcons = { official: 'huge-badge-check', community: 'huge-users', installed: 'huge-layers' } as const
  readonly statusClasses: Record<ApplicationState, string> = {
    ready: 'text-text-success',
    installable: 'text-muted-foreground',
    not_installed: 'text-text-warning',
    configuring: 'text-text-warning',
    initializing: 'text-primary',
    degraded: 'text-text-warning',
    failed: 'text-destructive'
  }
  readonly confirming = signal<string | null>(null)
  readonly partialFailure = computed(
    () =>
      this.canInstall() && (!!this.market.error() || (this.market.hasValue() && !!this.market.value().errors?.length))
  )
  readonly busy = computed(() => this.cards.isLoading() || (this.canInstall() && this.market.isLoading()))
  readonly progress = computed(() =>
    this.rows().flatMap((row) => {
      const pending = this.activation.progress()[row.item.id]
      return pending && (pending.busy || pending.error) ? [{ row, pending }] : []
    })
  )

  // Cache only the thumbnails requested by visible featured cards, for the lifetime of this scoped page.
  coverFor(row: DirectoryApplication) {
    const { id, pluginName, appName } = row.item
    const key = JSON.stringify([id, row.card?.imageRevision])
    let cover = this.covers.get(key)
    if (!cover) {
      cover = this.api.getCardImages(pluginName, appName).pipe(
        map((images) => images.cover),
        catchError(() => of(null)),
        tap((url) => {
          if (!url) this.coverUnavailable(id)
        }),
        shareReplay({ bufferSize: 1, refCount: true })
      )
      this.covers.set(key, cover)
    }
    return cover
  }

  coverUnavailable(id: string) {
    this.missingCovers.update((missing) => new Set(missing).add(id))
  }

  reset() {
    this.category.set(null)
    this.state.set(null)
    this.clearSearch.emit()
  }

  private team(row: DirectoryApplication) {
    return (
      (row.card?.status.installationScope ?? row.card?.application.scope) === 'organization' &&
      ['ready', 'degraded'].includes(row.state)
    )
  }
  canReconfigure(row: DirectoryApplication) {
    return !this.team(row) && !this.management() && this.canInitialize() && canReconfigure(row.card?.status)
  }

  details(row: DirectoryApplication, setup = false) {
    const installationScope =
      this.management() ??
      (row.card && (setup || this.team(row) || row.state === 'ready')
        ? (row.card.status.installationScope ?? row.card.application.scope)
        : undefined)
    void this.router.navigate(['/explore/apps', row.item.appName], {
      queryParams: {
        plugin: row.item.pluginName,
        ...(setup ? { setup: 1 } : {}),
        ...(installationScope ? { installationScope } : {})
      }
    })
  }

  private readonly actionKeys: Record<DirectoryAction, string> = {
    install: 'XP.Explore.AppDirectory.Install',
    open: 'XP.Explore.AppDirectory.Open',
    switchOrganization: 'XP.Explore.Application.Action.SwitchOrganization',
    details: 'XP.Explore.AppDirectory.Details',
    resume: 'XP.Explore.Application.Action.ContinueConfiguration',
    initializing: 'XP.Explore.Application.Action.Initializing',
    repair: 'XP.Explore.Application.Action.Repair',
    initialize: 'XP.Explore.AppDirectory.Initialize'
  }
  action(row: DirectoryApplication) {
    if (this.management()) return 'XP.Explore.Lifecycle.Manage'
    if (this.team(row)) return this.actionKeys.details
    return this.actionKeys[applicationAction(row.card?.status)]
  }

  async run(row: DirectoryApplication) {
    if (this.management() || this.team(row)) return this.details(row)
    const status = row.card?.status
    const action = applicationAction(status)
    if (action === 'install') return this.install(row)
    if (action === 'initializing') return
    if (action === 'open' && status?.assistantSlug) {
      await this.router.navigate(['/chat/x', status.assistantSlug, 'c'])
      return
    }
    if (action === 'switchOrganization') {
      if (await this.scope.choose(true)) this.details(row, true)
      return
    }
    this.details(row, action !== 'open' && action !== 'details')
  }

  private async install(row: DirectoryApplication) {
    const item = row.item
    if (!this.canInstall() || this.confirming() || this.activation.progress()[item.id]?.busy) return
    const key = this.scope.key()
    const version = this.scopeVersion
    const active = () =>
      version === this.scopeVersion && !this.destroy.destroyed && this.canInstall() && this.scope.key() === key
    this.confirming.set(item.id)
    try {
      const accepted = await firstValueFrom(
        this.dialog.confirm({
          layout: 'standard',
          title: this.i18n.instant('XP.Explore.AppDirectory.Confirm', { name: row.title }),
          description: this.i18n.instant('XP.Explore.AppDirectory.InstallScope.' + row.level, {
            plugin: item.pluginName,
            organization: this.scope.organizationName()
          }),
          actionText: this.i18n.instant('XP.Explore.AppDirectory.Install'),
          cancelText: this.i18n.instant('XP.ACTIONS.Cancel')
        }),
        { defaultValue: false }
      )
      if (!accepted || !active()) return
    } finally {
      this.confirming.set(null)
    }
    const activated = await this.activation.install(item, active)
    if (!active()) return
    this.cards.reload()
    this.market.reload()
    if (activated) this.details(row, true)
  }
}
