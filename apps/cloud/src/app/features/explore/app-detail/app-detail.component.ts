import { Dialog, DialogModule, DialogRef } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import {
  computed,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  effect,
  inject,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { injectPluginAPI, IPluginComponentDefinition } from '@cloud/app/@core/state'
import { AppNotificationsComponent } from '@cloud/app/@shared/applications/app-notifications.component'
import { ApplicationConnectorsComponent } from '@cloud/app/@shared/applications/app-connectors.component'
import { ApplicationManagementHostComponent } from '@cloud/app/@shared/applications/application-management-host.component'
import {
  getPluginApplicationScopes,
  type PluginApplicationDetail,
  type PluginApplicationScope
} from '@xpert-ai/contracts'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import {
  PluginApplicationService,
  type ManagementTarget,
  type ApplicationManagement,
  type ResetOutcome
} from '@cloud/app/@core/services/plugin-application.service'
import { injectToastr, getErrorMessage } from '@cloud/app/@core'
import { XpI18nPipe, ZardButtonComponent, ZardAccordionImports, ZardIconComponent } from '@xpert-ai/headless-ui'
import { PluginMarketplaceMcpProviderComponent } from '../../setting/plugins/marketplace/marketplace-mcp-provider.component'
import {
  isRuntimeNativeMcp,
  runtimeMcpProviderDescription,
  runtimeMcpProviderKey,
  runtimeMcpProviderName,
  runtimeMcpProviderToolCount
} from '../../setting/plugins/marketplace/runtime-mcp-provider.util'
import { ApplicationResetDialogComponent, type ResetResult } from './application-reset-dialog.component'
import { ApplicationDetailHostComponent } from '@cloud/app/@shared/applications/application-detail-host.component'
import { ExploreScopeComponent } from '../explore-scope.component'

/** Marketplace detail and governed initialization surface for a trusted plugin App. */
@Component({
  standalone: true,
  selector: 'xp-application-detail',
  imports: [
    DialogModule,
    ApplicationManagementHostComponent,
    ApplicationConnectorsComponent,
    AppNotificationsComponent,
    ApplicationDetailHostComponent,
    RouterLink,
    TranslateModule,
    XpI18nPipe,
    ZardButtonComponent,
    ...ZardAccordionImports,
    ZardIconComponent,
    PluginMarketplaceMcpProviderComponent,
    ExploreScopeComponent
  ],
  templateUrl: './app-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full min-h-full bg-background', '(window:beforeunload)': 'beforeUnload($event)' }
})
export class ApplicationDetailComponent {
  private readonly route = inject(ActivatedRoute)
  private readonly router = inject(Router)
  private readonly scope = inject(ApplicationScopeService)
  private readonly api = inject(PluginApplicationService)
  private readonly toastr = injectToastr()
  private readonly installationScope = signal<PluginApplicationScope | undefined>(this.initialScope())

  private initialScope() {
    const params = this.route.snapshot.queryParamMap
    const scope = params.get('installationScope')
    return scope === 'organization' || scope === 'personal' ? scope : undefined
  }

  readonly organization = this.scope.organizationName
  readonly management = signal<ApplicationManagement | null>(null)
  readonly summaryFailed = signal(false)
  readonly definitionMissing = signal(false)
  readonly outcome = signal<ResetOutcome | null>(null)
  readonly detailHost = viewChild(ApplicationDetailHostComponent)
  readonly locked = computed(() => ['conflict', 'archived', 'removed'].includes(this.management()?.state))
  readonly busy = computed(() => this.status() === 'initializing' || this.management()?.state === 'busy')
  readonly target = computed<ManagementTarget | null>(() => {
    const application = this.application()
    if (
      !application ||
      this.detail()?.status.initializationAccess !== 'allowed' ||
      (application.scope !== 'organization' && application.scope !== 'personal')
    )
      return null
    return { pluginName: application.pluginName, appName: application.appName, installationScope: application.scope }
  })
  readonly directoryParams = computed(() => ({
    tab: 'agent-square',
    catalog: 'applications',
    ...(this.installationScope() && (!this.detail() || this.target())
      ? { installationScope: this.installationScope() }
      : {})
  }))

  #resetDialog?: DialogRef<ResetResult>
  readonly team = signal<ManagementTarget | null>(null)
  dialogEdits = { dirty: false, saving: false }

  beforeUnload(event: BeforeUnloadEvent) {
    if (!this.dialogEdits.dirty && !this.dialogEdits.saving) return
    event.preventDefault()
    event.returnValue = true
  }

  canLeave() {
    if (this.dialogEdits.saving) return false
    return !this.dialogEdits.dirty || window.confirm(this.#translate.instant('XP.Knowledgebase.DiscardUnsavedChanges'))
  }

  closeTeam() {
    // The embedded dialog already confirmed the discard before emitting finished.
    this.dialogEdits = { dirty: false, saving: false }
    void this.router.navigate(['/explore'], { queryParams: { tab: 'agent-square', catalog: 'applications' } })
  }
  private loadVersion = 0
  private timer?: ReturnType<typeof setTimeout>
  readonly detail = signal<PluginApplicationDetail | null>(null)
  readonly application = computed(() => this.detail()?.application)
  readonly installationScopes = computed(() => getPluginApplicationScopes(this.application()?.config.scope))
  readonly applicationInput = computed(() => {
    const app = this.application()
    return { pluginName: app?.pluginName ?? '', appName: app?.appName ?? '', installationScope: app?.scope }
  })
  readonly loading = signal(true)
  readonly status = computed(() => this.detail()?.status.status ?? 'not_installed')
  readonly isReady = computed(() => this.status() === 'ready')
  readonly connectorRequirements = computed(() => this.detail()?.preflight.connectorRequirements ?? [])
  readonly configuringConnectors = signal(false)
  readonly setupOpen = signal(false)
  readonly settingsOnly = signal(false)
  private requested = this.route.snapshot.queryParamMap.get('setup') === '1'
  private selecting = false

  readonly #dialog = inject(Dialog)
  readonly setupTemplate = viewChild<TemplateRef<unknown>>('setupDialog')
  #setupDialogRef: DialogRef | undefined
  #destroyed = false

  constructor() {
    effect(() => {
      this.scope.key()
      this.installationScope()
      untracked(() => {
        if (this.setupOpen() && this.route.snapshot.queryParamMap.has('setup')) void this.clearSetupParam()
        this.setupOpen.set(false)
        this.#resetDialog?.close()
        this.management.set(null)
        this.outcome.set(null)
        this.dialogEdits = { dirty: false, saving: false }
        this.team.set(null)
        this.summaryFailed.set(false)
        this.detail.set(null)
        this.mcpProviders.set([])
        this.configuringConnectors.set(false)
        void this.load()
      })
    })
    inject(DestroyRef).onDestroy(() => {
      this.#destroyed = true
      this.loadVersion++
      clearTimeout(this.timer)
      this.#resetDialog?.close()
      this.#setupDialogRef?.close()
    })
    effect(() => {
      const open = this.setupOpen()
      const template = this.setupTemplate()
      untracked(() => {
        if (open && template && !this.#setupDialogRef) {
          const ref = this.#dialog.open(template, {
            width: 'min(52rem, calc(100vw - 1.5rem))',
            height: 'min(42rem, calc(100dvh - 1.5rem))',
            panelClass: 'xp-overlay-pane-dialog',
            backdropClass: 'backdrop-blur-xs-black',
            maxWidth: '100vw',
            ariaLabel: this.#translate.instant('XP.Onboarding.ApplicationConfiguration'),
            disableClose: true
          })
          this.#setupDialogRef = ref
          ref.closed.subscribe(() => {
            if (this.#setupDialogRef === ref) this.#setupDialogRef = undefined
            if (!this.#destroyed) this.setupOpen.set(false)
          })
        } else if ((!open || !template) && this.#setupDialogRef) {
          this.#setupDialogRef.close()
        }
      })
    })
  }

  readonly #pluginAPI = injectPluginAPI()
  readonly #translate = inject(TranslateService)
  readonly mcpProviders = signal<IPluginComponentDefinition[]>([])

  async load() {
    const version = ++this.loadVersion
    clearTimeout(this.timer)
    const plugin = this.route.snapshot.queryParamMap.get('plugin')?.trim()
    const name = this.route.snapshot.paramMap.get('appName')?.trim()
    this.loading.set(true)
    this.definitionMissing.set(false)
    try {
      if (!plugin || !name) throw new Error(this.#translate.instant('XP.Explore.Application.MissingIdentifier'))
      if (!this.scope.isTenant() && this.installationScope() !== 'personal') {
        const entry = await firstValueFrom(this.api.teamEntry(plugin, name))
        if (version !== this.loadVersion) return
        if (entry.installed) {
          this.team.set({ pluginName: plugin, appName: name, installationScope: 'organization' })
          return
        }
      }
      const detail = await firstValueFrom(this.api.getDetail(plugin, name, this.installationScope()))
      if (version !== this.loadVersion) return
      if (
        !this.installationScope() &&
        detail.application.scope !== 'personal' &&
        getPluginApplicationScopes(detail.application.config.scope).includes('personal')
      ) {
        this.installationScope.set('personal')
        return
      }
      this.detail.set(detail)
      void this.loadMcpProviders(plugin, version)
      this.summaryFailed.set(false)
      this.management.set(null)
      const target = this.target()
      if (target) {
        try {
          const summary = await firstValueFrom(this.api.managementDetail(target))
          if (version !== this.loadVersion) return
          this.management.set(summary)
          if (!['new', 'retained'].includes(summary.state)) this.outcome.set(null)
        } catch {
          if (version !== this.loadVersion) return
          this.summaryFailed.set(true)
        }
      }
      if (this.requested) {
        this.requested = false
        await this.showSetup(false)
      }
      if (
        version === this.loadVersion &&
        (detail.status.status === 'initializing' || this.management()?.state === 'busy') &&
        !this.setupOpen()
      )
        this.timer = setTimeout(() => void this.load(), 3000)
    } catch (error) {
      if (version === this.loadVersion) {
        this.definitionMissing.set(error instanceof HttpErrorResponse && error.status === 404)
        this.toastr.error(getErrorMessage(error))
        this.management.set(null)
        this.detail.set(null)
      }
    } finally {
      if (version === this.loadVersion) this.loading.set(false)
    }
  }

  selectInstallationScope(scope: PluginApplicationScope) {
    if (this.configuringConnectors() || !this.installationScopes().includes(scope)) return
    this.installationScope.set(scope)
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { installationScope: scope, setup: null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  previewReset(displayName: string | null | undefined, discard = false) {
    const target = this.target()
    const key = this.scope.key()
    if (
      !target ||
      this.#resetDialog ||
      (discard
        ? !this.management()?.canDiscard || !this.detail()?.status.canDiscardConfiguration
        : !this.management()?.canReset) ||
      this.loading() ||
      this.busy() ||
      this.configuringConnectors() ||
      this.setupOpen()
    )
      return
    const ref = this.#dialog.open<ResetResult>(ApplicationResetDialogComponent, {
      panelClass: 'xp-overlay-pane-dialog',
      backdropClass: 'backdrop-blur-xs-black',
      width: 'min(36rem, calc(100vw - 1.5rem))',
      maxWidth: '100vw',
      ariaLabel: this.#translate.instant(discard ? 'XP.Explore.Lifecycle.Discard' : 'XP.Explore.Lifecycle.Reset'),
      disableClose: true,
      data: {
        target,
        discard,
        canUpdate: !discard && !!this.detail()?.canUpdate,
        name: displayName?.trim() || target.appName,
        organization: this.organization(),
        scopeLabel: this.scopeLabel(),
        key
      }
    })
    this.#resetDialog = ref
    ref.closed.subscribe((result) => {
      if (this.#resetDialog === ref) this.#resetDialog = undefined
      if (this.#destroyed || !result || key !== this.scope.key() || target !== this.target()) return
      if (result === 'upgrade') {
        this.detailHost()?.focusUpdate()
        return
      }
      this.outcome.set(result === 'refresh' ? null : result)
      this.api.refreshResources()
      this.management.set(null)
      this.detail.set(null)
      void this.load()
    })
  }

  async primaryAction() {
    const status = this.detail()?.status
    if (this.isReady()) {
      if (status?.assistantSlug) await this.router.navigate(['/chat/x', status.assistantSlug, 'c'])
      return
    }
    await this.showSetup(false)
  }

  async showSetup(settingsOnly: boolean) {
    if (this.selecting || this.#destroyed || !this.detail() || this.locked() || this.busy() || this.summaryFailed())
      return
    if (this.detail()?.preflight.reason === 'organization_scope_required') {
      this.selecting = true
      try {
        if (!(await this.scope.choose(true)) || this.#destroyed) return
        this.requested = true
        void this.load()
      } finally {
        this.selecting = false
      }
      return
    }
    clearTimeout(this.timer)
    this.settingsOnly.set(settingsOnly)
    this.setupOpen.set(true)
    if (!settingsOnly && this.route.snapshot.queryParamMap.get('setup') !== '1') {
      await this.router.navigate([], {
        relativeTo: this.route,
        queryParams: { setup: '1', installationScope: this.application()?.scope },
        queryParamsHandling: 'merge',
        replaceUrl: true
      })
    }
  }

  private clearSetupParam() {
    return this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { setup: null, installationScope: this.application()?.scope ?? null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  async closeSetup(changed: boolean) {
    this.dialogEdits = { dirty: false, saving: false }
    this.setupOpen.set(false)
    if (changed) this.api.refreshResources()
    if (this.route.snapshot.queryParamMap.has('setup')) await this.clearSetupParam()
    if (!this.#destroyed) void this.load()
  }

  scopeLabel(scope = this.application()?.scope) {
    switch (scope) {
      case 'tenant':
        return this.#translate.instant('XP.Explore.Application.Scope.Tenant', { Default: 'Tenant' })
      case 'personal':
        return this.#translate.instant('XP.Explore.Application.Scope.Personal', { Default: 'Personal' })
      default:
        return this.#translate.instant('XP.Explore.Application.Scope.Organization', { Default: 'Organization' })
    }
  }

  updated() {
    this.api.refreshResources()
    void this.load()
  }

  readonly reloadMcpProviders = () => {
    const pluginName = this.application()?.pluginName
    if (pluginName) void this.loadMcpProviders(pluginName)
  }

  async loadMcpProviders(pluginName: string, version = this.loadVersion) {
    try {
      const result = await firstValueFrom(this.#pluginAPI.getPluginComponents(pluginName))
      if (version === this.loadVersion) this.mcpProviders.set((result.items ?? []).filter(isRuntimeNativeMcp))
    } catch {
      if (version === this.loadVersion) this.mcpProviders.set([])
    }
  }

  mcpProviderName(component: IPluginComponentDefinition) {
    return runtimeMcpProviderName(component)
  }

  mcpProviderDescription(component: IPluginComponentDefinition) {
    return runtimeMcpProviderDescription(component)
  }

  mcpProviderKey(component: IPluginComponentDefinition) {
    return runtimeMcpProviderKey(component)
  }

  mcpProviderToolCount(component: IPluginComponentDefinition) {
    return runtimeMcpProviderToolCount(component)
  }
}
