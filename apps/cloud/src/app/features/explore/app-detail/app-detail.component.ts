import { A11yModule } from '@angular/cdk/a11y'
import { Dialog, DialogModule, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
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
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { injectPluginAPI, IPluginComponentDefinition } from '@cloud/app/@core/state'
import { IconComponent } from '@cloud/app/@shared/avatar'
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
import {
  XpI18nPipe,
  ZardAccordionImports,
  ZardButtonComponent,
  ZardIconComponent,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { PluginMarketplaceMcpProviderComponent } from '../../setting/plugins/marketplace/marketplace-mcp-provider.component'
import {
  isRuntimeNativeMcp,
  runtimeMcpProviderDescription,
  runtimeMcpProviderKey,
  runtimeMcpProviderName,
  runtimeMcpProviderToolCount
} from '../../setting/plugins/marketplace/runtime-mcp-provider.util'
import { ApplicationResetDialogComponent, type ResetResult } from './application-reset-dialog.component'
import { ApplicationUpdateComponent } from './app-update.component'
import { ExploreScopeComponent } from '../explore-scope.component'

/** Marketplace detail and governed initialization surface for a trusted plugin App. */
@Component({
  standalone: true,
  selector: 'xp-application-detail',
  imports: [
    A11yModule,
    DialogModule,
    ApplicationManagementHostComponent,
    ApplicationConnectorsComponent,
    AppNotificationsComponent,
    ApplicationUpdateComponent,
    CommonModule,
    FormsModule,
    RouterLink,
    TranslateModule,
    IconComponent,
    XpI18nPipe,

    ...ZardAccordionImports,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardSelectImports,
    PluginMarketplaceMcpProviderComponent,
    ExploreScopeComponent
  ],
  templateUrl: './app-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full min-h-full bg-background' }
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
  readonly update = viewChild(ApplicationUpdateComponent)
  readonly locked = computed(() => ['conflict', 'archived', 'removed'].includes(this.management()?.state))
  readonly busy = computed(
    () =>
      this.status() === 'initializing' ||
      this.management()?.state === 'busy' ||
      this.update()?.busy() ||
      this.update()?.progress()?.status === 'running'
  )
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
  readonly presentation = computed(() => this.application()?.config.presentation)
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
        (detail.status.status === 'initializing' || (this.management()?.state === 'busy' && !detail.canUpdate)) &&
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
        this.update()?.focusUpdate()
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
    this.setupOpen.set(false)
    if (changed) this.api.refreshResources()
    if (this.route.snapshot.queryParamMap.has('setup')) await this.clearSetupParam()
    if (!this.#destroyed) void this.load()
  }

  primaryActionLabel() {
    if (this.isReady()) {
      return this.#translate.instant('XP.Explore.Application.Action.Open', { Default: 'Open application' })
    }
    if (this.detail()?.preflight.reason === 'role_required') {
      return this.#translate.instant('XP.Explore.Application.Action.ContactAdministrator', {
        Default: 'Contact administrator'
      })
    }
    if (this.detail()?.preflight.reason === 'organization_scope_required') {
      return this.#translate.instant('XP.Explore.Application.Action.SwitchOrganization', {
        Default: 'Switch organization'
      })
    }
    if (this.detail()?.preflight.reason === 'scope_not_supported') {
      return this.#translate.instant('XP.Explore.Application.Action.NotSupported', { Default: 'Not supported yet' })
    }
    if (this.outcome() || ['missing', 'retained'].includes(this.management()?.state))
      return this.#translate.instant('XP.Explore.Lifecycle.Reinitialize')
    if (this.status() === 'failed') return this.#translate.instant('XP.Explore.Lifecycle.Retry')
    if (this.status() === 'configuring') {
      return this.#translate.instant('XP.Explore.Application.Action.ContinueConfiguration')
    }
    if (this.status() === 'degraded') {
      return this.#translate.instant('XP.Explore.Application.Action.Repair', { Default: 'Repair application' })
    }
    if (this.status() === 'initializing') {
      return this.#translate.instant('XP.Explore.Application.Action.Initializing', { Default: 'Initializing…' })
    }
    if (this.application()?.scope === 'personal')
      return this.#translate.instant('XP.Explore.Application.Action.ApplyToPersonal')
    return this.#translate.instant('XP.Explore.Application.Action.ApplyToOrganization', {
      Default: 'Apply to current organization'
    })
  }

  statusLabel() {
    if (this.locked()) return this.#translate.instant('XP.Explore.Lifecycle.NeedsAttention')
    if (this.busy() && this.status() !== 'initializing')
      return this.#translate.instant('XP.Explore.Application.Update.running')
    switch (this.status()) {
      case 'configuring':
        return this.#translate.instant('XP.Explore.Application.Status.Configuring')
      case 'ready':
        return this.#translate.instant('XP.Explore.Application.Status.Ready', { Default: 'Enabled' })
      case 'initializing':
        return this.#translate.instant('XP.Explore.Application.Status.Initializing', { Default: 'Initializing' })
      case 'failed':
        return this.#translate.instant('XP.Explore.Application.Status.Failed', { Default: 'Initialization failed' })
      case 'degraded':
        return this.#translate.instant('XP.Explore.Application.Status.Degraded', { Default: 'Needs repair' })
      default:
        return this.#translate.instant('XP.Explore.Application.Status.NotInstalled', { Default: 'Setup required' })
    }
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

  screenshotAlt(appName: string | null | undefined) {
    return this.#translate.instant('XP.Explore.Application.ScreenshotAlt', {
      Default: 'Screenshot of {{app}}',
      app: appName ?? ''
    })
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

  developerLabel() {
    return this.#translate.instant('XP.Explore.Application.DeveloperLabel', {
      Default: 'Developer: {{developer}}',
      developer: this.presentation()?.developer || 'XpertAI'
    })
  }
}
