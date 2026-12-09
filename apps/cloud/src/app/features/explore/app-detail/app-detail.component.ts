import { AppNotificationsComponent } from './app-notifications.component'
import type { ApplicationNotificationSettings } from '@xpert-ai/contracts'
import { ApplicationUpdateComponent } from './app-update.component'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { A11yModule } from '@angular/cdk/a11y'
import { Dialog, DialogModule, DialogRef } from '@angular/cdk/dialog'
import { CommonModule } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  TemplateRef,
  computed,
  effect,
  inject,
  model,
  signal,
  untracked,
  viewChild
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { ActivatedRoute, Router, RouterLink } from '@angular/router'
import { CopilotModelSelectComponent } from '@cloud/app/@shared/copilot/copilot-model-select/select.component'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  getPluginApplicationScopes,
  PluginApplicationScope,
  ICopilotModel,
  ModelFeature,
  PluginApplicationToolsetSelection
} from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import { getErrorMessage, injectToastr, PluginApplicationDetail, PluginApplicationService } from '@cloud/app/@core'
import { injectPluginAPI, IPluginComponentDefinition } from '@cloud/app/@core/state'
import { IconComponent } from '@cloud/app/@shared/avatar'
import {
  XpI18nPipe,
  XpDialogActionGroupDirective,
  XpDialogFrameImports,
  ZardAccordionImports,
  ZardAlertDialogService,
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
import {
  pluginApplicationCopilotModel,
  pluginApplicationDefaultCopilotModel,
  pluginApplicationModelId
} from './app-detail-model.util'
import type { OrganizationApplicationSettings } from '@xpert-ai/contracts'
import { AppOrganizationSettingsComponent } from './app-organization-settings.component'
import { ApplicationToolsetsComponent } from './app-toolsets.component'
import { ExploreScopeService } from '../explore-scope.service'
import { ExploreScopeComponent } from '../explore-scope.component'
import { applicationToolsetsSelected, reconcileApplicationToolsets } from './app-toolsets.util'
import { AppModelSetupComponent } from './app-model-setup.component'

/** Marketplace detail and governed initialization surface for a trusted plugin App. */
@Component({
  standalone: true,
  selector: 'xp-application-detail',
  imports: [
    A11yModule,
    DialogModule,
    XpDialogActionGroupDirective,
    ...XpDialogFrameImports,
    AppNotificationsComponent,
    ApplicationUpdateComponent,
    AppOrganizationSettingsComponent,
    CommonModule,
    FormsModule,
    RouterLink,
    TranslateModule,
    IconComponent,
    CopilotModelSelectComponent,
    XpI18nPipe,
    ...ZardAccordionImports,
    ZardButtonComponent,
    ZardIconComponent,
    ...ZardSelectImports,
    PluginMarketplaceMcpProviderComponent,
    ApplicationToolsetsComponent,
    ExploreScopeComponent,
    AppModelSetupComponent
  ],
  templateUrl: './app-detail.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block w-full min-h-full bg-background' }
})
export class ApplicationDetailComponent {
  readonly #scope = inject(ExploreScopeService)
  #loadVersion = 0
  #resumeSetupFromScope: string | null = null
  #loadedScopeKey: string | null = null
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #applications = inject(PluginApplicationService)
  readonly #pluginAPI = injectPluginAPI()
  readonly #toastr = injectToastr()
  readonly #translate = inject(TranslateService)
  readonly #alertDialog = inject(ZardAlertDialogService)
  readonly #dialog = inject(Dialog)
  readonly setupTemplate = viewChild<TemplateRef<unknown>>('setupDialog')
  #setupDialogRef: DialogRef | undefined
  #pollTimer: ReturnType<typeof setTimeout> | undefined
  #destroyed = false
  #setupScopeRequested = false
  #operationId: string | undefined
  #operationInput: string | undefined

  readonly installationScope = signal<PluginApplicationScope | undefined>(undefined)
  readonly installationScopes = computed(() => getPluginApplicationScopes(this.application()?.config.scope))
  readonly applicationInput = computed(() => ({
    pluginName: this.application()?.pluginName ?? '',
    appName: this.application()?.appName ?? '',
    installationScope: this.application()?.scope
  }))
  readonly loading = signal(true)
  readonly initializing = signal(false)
  readonly setupError = signal<string | null>(null)
  readonly detail = signal<PluginApplicationDetail | null>(null)
  readonly mcpProviders = signal<IPluginComponentDefinition[]>([])
  readonly setupOpen = signal(this.#route.snapshot.queryParamMap.get('setup') === '1')
  readonly primaryModel = model<Partial<ICopilotModel> | null>(null)
  readonly embeddingModel = model<Partial<ICopilotModel> | null>(null)
  readonly visionModel = model<Partial<ICopilotModel> | null>(null)
  readonly speechToTextModel = model<Partial<ICopilotModel> | null>(null)
  readonly toolsetSelections = signal<PluginApplicationToolsetSelection[]>([])
  readonly refreshingToolsets = signal(false)
  readonly configuringToolsets = signal(false)
  readonly discarding = signal(false)
  readonly toolsetRequirements = computed(() => this.detail()?.preflight.toolsetRequirements ?? [])
  readonly modelType = AiModelTypeEnum
  readonly visionFeatures = [ModelFeature.VISION]

  readonly application = computed(() => this.detail()?.application ?? null)
  readonly presentation = computed(() => this.application()?.config.presentation ?? null)
  readonly status = computed(() => this.detail()?.status.status ?? 'not_installed')
  readonly isReady = computed(() => this.status() === 'ready')
  readonly setupComplete = computed(() => this.isReady() && !this.settingsOnly())
  readonly setupScopeName = computed(() =>
    this.application()?.scope === 'organization'
      ? this.#scope.organizationName() || this.scopeLabel()
      : this.scopeLabel()
  )
  readonly modelRequirements = computed(() => this.detail()?.preflight.modelRequirements ?? {})
  readonly primaryModels = computed(() => this.detail()?.preflight.primaryModels ?? [])
  readonly primaryModelId = computed(() => pluginApplicationModelId(this.primaryModel()))
  readonly embeddingModelId = computed(() => pluginApplicationModelId(this.embeddingModel()))
  readonly visionModelId = computed(() => pluginApplicationModelId(this.visionModel()))
  readonly speechToTextModelId = computed(() => pluginApplicationModelId(this.speechToTextModel()))
  readonly notifications = signal<ApplicationNotificationSettings | null>(null)
  readonly settingsOnly = signal(false)
  readonly organizationSettings = signal<OrganizationApplicationSettings | null>(null)
  readonly needsSettings = computed(() => !!this.application()?.config.organizationSetup?.length)
  readonly canSubmit = computed(
    () =>
      (!this.application()?.config.notifications || !!this.notifications()) &&
      (!this.needsSettings() || !!this.organizationSettings()) &&
      !!this.detail()?.preflight.canInitialize &&
      (!this.modelRequirements().primary ||
        this.primaryModels().some((option) => option.id === this.primaryModelId())) &&
      (!this.modelRequirements().embedding || !!this.embeddingModelId()) &&
      (!this.modelRequirements().vision || !!this.visionModelId()) &&
      (!this.modelRequirements().speechToText || !!this.speechToTextModelId()) &&
      applicationToolsetsSelected(this.toolsetRequirements(), this.toolsetSelections()) &&
      !this.refreshingToolsets() &&
      !this.configuringToolsets() &&
      !this.discarding() &&
      !this.loading() &&
      !this.initializing()
  )

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#destroyed = true
      clearTimeout(this.#pollTimer)
      this.#setupDialogRef?.close()
    })
    effect(() => {
      const open = this.setupOpen()
      const template = this.setupTemplate()
      untracked(() => {
        if (open && template && !this.#setupDialogRef) {
          const ref = this.#dialog.open(template, {
            panelClass: 'xp-overlay-pane-dialog',
            backdropClass: 'backdrop-blur-xs-black',
            maxWidth: 'calc(100vw - 32px)',
            ariaLabelledBy: 'application-setup-title',
            disableClose: true
          })
          this.#setupDialogRef = ref
          ref.backdropClick.subscribe(() => void this.closeSetup())
          ref.keydownEvents.subscribe((event) => {
            if (event.key === 'Escape') void this.closeSetup()
          })
          ref.closed.subscribe(() => {
            if (this.#setupDialogRef === ref) this.#setupDialogRef = undefined
            if (!this.#destroyed) this.setupOpen.set(false)
          })
        } else if ((!open || !template) && this.#setupDialogRef) {
          this.#setupDialogRef.close()
        }
      })
    })
    effect(() => {
      const key = `${this.#scope.key()}:${this.installationScope() ?? 'default'}`
      untracked(() => {
        if (this.#loadedScopeKey !== null) this.setupOpen.set(false)
        this.#loadedScopeKey = key
        this.organizationSettings.set(null)
        this.settingsOnly.set(false)
        this.detail.set(null)
        this.mcpProviders.set([])
        this.toolsetSelections.set([])
        this.primaryModel.set(null)
        this.embeddingModel.set(null)
        this.visionModel.set(null)
        this.speechToTextModel.set(null)
        this.refreshingToolsets.set(false)
        this.initializing.set(false)
        this.discarding.set(false)
        this.setupError.set(null)
        this.#operationId = undefined
        this.#operationInput = undefined
        void this.load()
      })
    })
  }

  /** Loads trusted App metadata and seeds each required selector from server-authorized options. */
  async load(options: { preserveSetup?: boolean } = {}) {
    const version = ++this.#loadVersion
    const pluginName = this.#route.snapshot.queryParamMap.get('plugin')?.trim()
    const appName = this.#route.snapshot.paramMap.get('appName')?.trim()
    if (!pluginName || !appName) {
      this.loading.set(false)
      this.#toastr.error(
        this.#translate.instant('XP.Explore.Application.MissingIdentifier', {
          Default: 'The application or plugin identifier is missing.'
        })
      )
      return
    }

    this.loading.set(true)
    try {
      const detail = await firstValueFrom(this.#applications.getDetail(pluginName, appName, this.installationScope()))
      if (version !== this.#loadVersion) return
      if (
        !this.installationScope() &&
        getPluginApplicationScopes(detail.application.config.scope).includes('personal')
      ) {
        this.#loadedScopeKey = null
        this.installationScope.set('personal')
        return
      }
      this.detail.set(detail)
      if (detail.status.status === 'ready') this.setupError.set(null)
      this.toolsetSelections.update((previous) =>
        reconcileApplicationToolsets(detail.preflight.toolsetRequirements ?? [], previous)
      )
      await this.loadMcpProviders(pluginName, version)
      if (version !== this.#loadVersion) return
      this.primaryModel.update((current) =>
        options.preserveSetup && this.primaryModels().some((option) => option.id === pluginApplicationModelId(current))
          ? current
          : pluginApplicationCopilotModel(
              this.primaryModels().find((option) => option.id === detail.preflight.defaultPrimaryModelId),
              AiModelTypeEnum.LLM
            )
      )
      this.embeddingModel.update((current) =>
        options.preserveSetup &&
        detail.preflight.embeddingModels.some((option) => option.id === pluginApplicationModelId(current))
          ? current
          : pluginApplicationDefaultCopilotModel(
              detail.preflight.embeddingModels,
              detail.preflight.defaultEmbeddingModelId,
              AiModelTypeEnum.TEXT_EMBEDDING
            )
      )
      this.visionModel.update((current) =>
        options.preserveSetup &&
        detail.preflight.visionModels.some((option) => option.id === pluginApplicationModelId(current))
          ? current
          : pluginApplicationDefaultCopilotModel(
              detail.preflight.visionModels,
              detail.preflight.defaultVisionModelId,
              AiModelTypeEnum.LLM
            )
      )
      this.speechToTextModel.update((current) =>
        options.preserveSetup &&
        detail.preflight.speechToTextModels?.some((option) => option.id === pluginApplicationModelId(current))
          ? current
          : pluginApplicationDefaultCopilotModel(
              detail.preflight.speechToTextModels ?? [],
              null,
              AiModelTypeEnum.SPEECH2TEXT
            )
      )
      if (this.#resumeSetupFromScope !== null && this.#resumeSetupFromScope !== this.#scope.key()) {
        this.#resumeSetupFromScope = null
        this.setupOpen.set(true)
      }
      if (this.setupOpen() && detail.preflight.reason === 'organization_scope_required' && !this.#setupScopeRequested) {
        this.#setupScopeRequested = true
        void this.primaryAction()
      }
      if (detail.status.status === 'initializing') this.scheduleStatusRefresh()
    } catch (error) {
      if (version !== this.#loadVersion) return
      if (options.preserveSetup) {
        if (!this.setupError()) this.setupError.set(getErrorMessage(error))
        if (this.status() === 'initializing') this.scheduleStatusRefresh()
        return
      }
      this.#resumeSetupFromScope = null
      this.detail.set(null)
      this.mcpProviders.set([])
      this.#toastr.error(getErrorMessage(error))
      this.setupError.set(getErrorMessage(error))
    } finally {
      if (version === this.#loadVersion) this.loading.set(false)
    }
  }

  readonly reloadMcpProviders = () => {
    const pluginName = this.application()?.pluginName
    if (pluginName) void this.loadMcpProviders(pluginName)
  }

  async refreshToolsets() {
    const app = this.application()
    if (!app || this.refreshingToolsets()) return
    const version = this.#loadVersion
    this.refreshingToolsets.set(true)
    try {
      const detail = await firstValueFrom(this.#applications.getDetail(app.pluginName, app.appName, app.scope))
      if (version !== this.#loadVersion) return
      this.detail.set(detail)
      this.toolsetSelections.update((previous) =>
        reconcileApplicationToolsets(detail.preflight.toolsetRequirements ?? [], previous)
      )
    } catch (error) {
      if (version === this.#loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.#loadVersion) this.refreshingToolsets.set(false)
    }
  }

  async loadMcpProviders(pluginName: string, version = this.#loadVersion) {
    try {
      const result = await firstValueFrom(this.#pluginAPI.getPluginComponents(pluginName))
      if (version === this.#loadVersion) this.mcpProviders.set((result.items ?? []).filter(isRuntimeNativeMcp))
    } catch {
      if (version === this.#loadVersion) this.mcpProviders.set([])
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

  async primaryAction() {
    if (this.isReady()) {
      this.openApplication(this.detail()?.status)
      return
    }
    if (this.detail()?.preflight.reason === 'organization_scope_required') {
      this.#resumeSetupFromScope = this.#scope.key()
      if (!(await this.#scope.choose(true))) this.#resumeSetupFromScope = null
      else await this.setupLink()
      return
    }
    await this.setupLink()
    this.setupOpen.set(true)
  }

  private setupLink() {
    return this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { setup: '1' },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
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

  /** Closes setup and removes its deep-link flag before any follow-up navigation. */
  async closeSetup(): Promise<void> {
    if (this.configuringToolsets() || this.discarding() || this.initializing()) return
    this.setupOpen.set(false)
    this.settingsOnly.set(false)
    this.organizationSettings.set(null)
    await this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { setup: null },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  async discardConfiguration() {
    const app = this.application()
    if (
      !app ||
      !this.detail()?.status.canDiscardConfiguration ||
      this.discarding() ||
      this.configuringToolsets() ||
      this.initializing()
    )
      return
    const version = this.#loadVersion
    this.discarding.set(true)
    try {
      const confirmed = await firstValueFrom(
        this.#alertDialog.confirm({
          layout: 'standard',
          title: this.#translate.instant('XP.Explore.Application.Toolsets.Discard'),
          description: this.#translate.instant('XP.Explore.Application.Toolsets.DiscardDescription'),
          actionText: this.#translate.instant('XP.Explore.Application.Toolsets.Discard'),
          cancelText: this.#translate.instant('XP.ACTIONS.Cancel'),
          destructive: true
        })
      )
      if (!confirmed || version !== this.#loadVersion) return
      await firstValueFrom(
        this.#applications.discardConfiguration({
          pluginName: app.pluginName,
          appName: app.appName,
          installationScope: app.scope
        })
      )
      if (version !== this.#loadVersion) return
      this.toolsetSelections.set([])
      await this.refreshToolsets()
    } catch (error) {
      if (version === this.#loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.#loadVersion) this.discarding.set(false)
    }
  }

  /** Saves configuration on the existing installation, then reloads its server-assessed health. */
  async completeOrganizationSettings() {
    const settings = this.organizationSettings()
    if (!settings || this.initializing()) return
    const version = this.#loadVersion
    this.initializing.set(true)
    try {
      await firstValueFrom(this.#applications.completeOrganizationSettings(this.applicationInput(), settings))
      if (version !== this.#loadVersion) return
      this.initializing.set(false)
      this.#toastr.success(this.#translate.instant('XP.Explore.Application.OrganizationSetup.Saved'))
      await this.closeSetup()
      if (version === this.#loadVersion) await this.load()
    } catch (error) {
      if (version === this.#loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.#loadVersion) this.initializing.set(false)
    }
  }

  /** Submits authorized configuration IDs; credentials and target scope remain server-owned. */
  async initialize() {
    const app = this.application()
    if (!app || !this.canSubmit()) {
      return
    }

    const version = this.#loadVersion
    const input = {
      pluginName: app.pluginName,
      appName: app.appName,
      installationScope: app.scope,
      primaryModelId: this.primaryModelId() ?? undefined,
      embeddingModelId: this.embeddingModelId() ?? undefined,
      visionModelId: this.visionModelId() ?? undefined,
      speechToTextModelId: this.speechToTextModelId() ?? undefined,
      toolsets: this.toolsetSelections(),
      ...(this.notifications() ? { notifications: this.notifications()! } : {}),
      ...(this.organizationSettings() ? { organizationSettings: this.organizationSettings()! } : {})
    }
    const fingerprint = JSON.stringify(input)
    if (!this.#operationId || this.#operationInput !== fingerprint) {
      this.#operationId = createSecureUuid()
      this.#operationInput = fingerprint
    }
    this.initializing.set(true)
    this.setupError.set(null)
    try {
      const status = await firstValueFrom(
        this.#applications.initialize({
          ...input,
          operationId: this.#operationId
        })
      )
      if (version !== this.#loadVersion) return
      this.detail.update((detail) => (detail ? { ...detail, status } : detail))
      if (status.status === 'ready') {
        this.#toastr.success(
          this.#translate.instant('XP.Explore.Application.InitializedSuccessfully', {
            Default: 'The application was initialized successfully.'
          })
        )
        this.initializing.set(false)
      } else if (status.status === 'initializing') {
        this.scheduleStatusRefresh()
      }
    } catch (error) {
      if (version !== this.#loadVersion) return
      this.#toastr.error(getErrorMessage(error))
      this.setupError.set(getErrorMessage(error))
      this.initializing.set(false)
      await this.load({ preserveSetup: true })
    } finally {
      if (version === this.#loadVersion) this.initializing.set(false)
    }
  }

  openApplication(status = this.detail()?.status) {
    if (status?.assistantSlug) {
      void this.#router.navigate(['/chat/x', status.assistantSlug, 'c'])
    }
  }

  private scheduleStatusRefresh() {
    clearTimeout(this.#pollTimer)
    this.#pollTimer = setTimeout(() => {
      if (!this.#destroyed && !this.initializing()) void this.load({ preserveSetup: true })
    }, 3000)
  }

  preflightMessage() {
    switch (this.detail()?.preflight.reason) {
      case 'toolset_provider_required':
        return this.#translate.instant('XP.Explore.Application.Toolsets.ProvidersRequired')
      case 'toolset_configuration_required':
        return this.#translate.instant('XP.Explore.Application.Toolsets.ConfigurationsRequired')
      case 'organization_scope_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.OrganizationRequired', {
          Default: 'Switch to an organization before enabling this application.'
        })
      case 'role_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.RoleRequired', {
          Default: 'You can view the application details, but an organization administrator must initialize it.'
        })
      case 'primary_model_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.PrimaryModelRequired', {
          Default: 'The current organization has no available primary language model. Configure a model first.'
        })
      case 'embedding_model_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.EmbeddingModelRequired', {
          Default: 'The current organization has no available embedding model. Configure a model first.'
        })
      case 'speech_to_text_model_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.SpeechToTextModelRequired')
      case 'vision_model_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.VisionModelRequired', {
          Default: 'The current organization has no model with vision support. Configure a model first.'
        })
      case 'scope_not_supported':
        return this.#translate.instant('XP.Explore.Application.Preflight.ScopeNotSupported', {
          Default: 'Application initialization is not available for this scope yet.'
        })
      default:
        return ''
    }
  }

  statusLabel() {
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

  selectInstallationScope(scope: PluginApplicationScope) {
    if (
      this.initializing() ||
      this.configuringToolsets() ||
      this.discarding() ||
      !this.installationScopes().includes(scope)
    )
      return
    this.installationScope.set(scope)
  }

  initializationSteps() {
    return (
      this.presentation()?.initializationSteps ?? [
        this.#translate.instant('XP.Explore.Application.DefaultStepWorkspace', {
          Default: 'Create a dedicated application workspace'
        }),
        this.#translate.instant('XP.Explore.Application.DefaultStepKnowledgebase', {
          Default: 'Create the plugin-declared knowledge base'
        }),
        this.#translate.instant('XP.Explore.Application.DefaultStepAssistant', {
          Default: 'Install and publish the Assistant'
        })
      ]
    )
  }

  screenshotAlt(appName: string | null | undefined) {
    return this.#translate.instant('XP.Explore.Application.ScreenshotAlt', {
      Default: 'Screenshot of {{app}}',
      app: appName ?? ''
    })
  }

  developerLabel() {
    return this.#translate.instant('XP.Explore.Application.DeveloperLabel', {
      Default: 'Developer: {{developer}}',
      developer: this.presentation()?.developer || 'XpertAI'
    })
  }

  enableApplicationLabel(appName: string | null | undefined) {
    return this.#translate.instant('XP.Explore.Application.EnableApp', {
      Default: 'Enable {{app}}',
      app: appName ?? ''
    })
  }

  initializeActionLabel() {
    if (this.initializing()) {
      return this.#translate.instant('XP.Explore.Application.Action.Initializing', { Default: 'Initializing…' })
    }
    if (this.status() === 'initializing') {
      return this.#translate.instant('XP.Explore.Application.Setup.Resume')
    }
    if (this.status() === 'degraded') {
      return this.#translate.instant('XP.Explore.Application.Action.RepairAndReinitialize', {
        Default: 'Repair and reinitialize'
      })
    }
    if (this.status() === 'configuring') {
      if (this.application()?.scope === 'personal')
        return this.#translate.instant('XP.Explore.Application.Action.ApplyToPersonal')
      return this.#translate.instant('XP.Explore.Application.Action.ApplyToOrganization', {
        Default: 'Apply to current organization'
      })
    }
    return this.primaryActionLabel()
  }
}
