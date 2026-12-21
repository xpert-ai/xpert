import { Directive, DestroyRef, computed, effect, inject, model, signal, untracked } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { TranslateService } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  getPluginApplicationScopes,
  PluginApplicationScope,
  ICopilotModel,
  ModelFeature,
  PluginApplicationToolsetSelection,
  type ApplicationNotificationSettings,
  type OrganizationApplicationSettings
} from '@xpert-ai/contracts'
import { integrationChoice, integrationSelections } from './app-system-integrations.util'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { getErrorMessage, injectToastr, PluginApplicationDetail, PluginApplicationService } from '@cloud/app/@core'
import type {
  RoleRecipient,
  RoleRecipients,
  RoleSharing,
  RoleSharingChanges,
  SharingTarget
} from '@cloud/app/@core/services/plugin-application.service'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { SetupApplicationFlowService } from '@cloud/app/@core/services/setup-application-flow.service'
import {
  pluginApplicationCopilotModel,
  pluginApplicationDefaultCopilotModel,
  pluginApplicationModelId
} from './app-detail-model.util'
import { applicationToolsetsSelected, reconcileApplicationToolsets } from './app-toolsets.util'
import { APPLICATION_SETUP_CONTEXT } from './app-setup-context'

/** Shared state and operations for application configuration across pages, dialogs and inline panels. */
@Directive()
export abstract class ApplicationSetupState {
  readonly #scope = inject(ApplicationScopeService)
  protected loadVersion = 0
  #setupPollTimer: ReturnType<typeof setTimeout> | undefined
  #setupPollDeadline = 0
  #resumeSetupFromScope: string | null = null
  #loadedScopeKey: string | null = null
  #setupScopeRequested = false
  #operationId: string | undefined
  #operationInput: string | undefined
  readonly #route = inject(ActivatedRoute)
  readonly #router = inject(Router)
  readonly #applications = inject(PluginApplicationService)
  readonly #toastr = injectToastr()
  readonly #translate = inject(TranslateService)
  readonly #alertDialog = inject(ZardAlertDialogService)
  readonly #setupFlow = inject(SetupApplicationFlowService)
  readonly setupContext = inject(APPLICATION_SETUP_CONTEXT, { optional: true })

  readonly isApplicationSetup = !!this.setupContext || this.#route.snapshot.data?.['applicationSetup'] === true
  readonly returnsToBosi = this.isApplicationSetup && this.#route.snapshot.queryParamMap.get('returnTo') === 'bosi'
  readonly backRoute = this.returnsToBosi ? '/chat/bosi' : this.isApplicationSetup ? '/onboarding/apps' : '/explore'
  readonly backQueryParams = this.returnsToBosi
    ? {
        onboarding: 'bosi',
        workspaceDataScope: this.#route.snapshot.queryParamMap.get('workspaceDataScope') === 'user' ? 'user' : 'shared'
      }
    : this.isApplicationSetup
      ? {}
      : { tab: 'agent-square', catalog: 'applications' }
  readonly backLabel = this.returnsToBosi
    ? 'XP.Chat.Bosi.BackToSetup'
    : this.isApplicationSetup
      ? 'XP.Onboarding.BackToApplications'
      : 'XP.Explore.Application.Marketplace'
  readonly installationScope = signal<PluginApplicationScope | undefined>(
    this.isApplicationSetup ? 'organization' : undefined
  )
  readonly setupOrganizationName = this.#scope.organizationName
  readonly installationScopes = computed<PluginApplicationScope[]>(() =>
    this.isApplicationSetup ? ['organization'] : getPluginApplicationScopes(this.application()?.config.scope)
  )
  readonly applicationInput = computed(() => ({
    pluginName: this.application()?.pluginName ?? '',
    appName: this.application()?.appName ?? '',
    installationScope: this.application()?.scope
  }))
  readonly loading = signal(true)
  readonly initializing = signal(false)
  readonly setupError = signal<string | null>(null)
  readonly detail = signal<PluginApplicationDetail | null>(null)
  readonly setupOpen = signal(this.#route.snapshot.queryParamMap.get('setup') === '1')
  readonly primaryModel = model<Partial<ICopilotModel> | null>(null)
  readonly embeddingModel = model<Partial<ICopilotModel> | null>(null)
  readonly visionModel = model<Partial<ICopilotModel> | null>(null)
  readonly speechToTextModel = model<Partial<ICopilotModel> | null>(null)
  readonly toolsetSelections = signal<PluginApplicationToolsetSelection[]>([])
  readonly integrationRequirements = computed(() => this.detail()?.preflight.systemIntegrationRequirements ?? [])
  private readonly integrationChoices = signal(new Map<string, string>())
  readonly selectedIntegrations = computed(() =>
    integrationSelections(this.integrationRequirements(), this.integrationChoices())
  )
  readonly integrationChoice = integrationChoice
  selectedIntegration(key: string) {
    const selected = this.selectedIntegrations()
    return Object.prototype.hasOwnProperty.call(selected, key) ? integrationChoice(selected[key]) : null
  }
  chooseIntegration(key: string, value: string) {
    this.integrationChoices.update((current) => new Map(current).set(key, value))
  }
  readonly refreshingToolsets = signal(false)
  readonly configuringToolsets = signal(false)
  readonly configuringConnectors = signal(false)
  readonly discarding = signal(false)
  readonly toolsetRequirements = computed(() => this.detail()?.preflight.toolsetRequirements ?? [])
  readonly connectorRequirements = computed(() => this.detail()?.preflight.connectorRequirements ?? [])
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
  readonly roleSelections = signal<PluginApplicationDetail['roleAssignments']>(undefined)
  readonly roleSharing = signal<RoleSharing | null>(null)
  readonly sharingError = signal<string | null>(null)
  readonly #selected = signal<Record<string, RoleRecipients>>({})
  readonly assistantRoles = computed(() => {
    const detail = this.detail()
    const rows = this.roleSelections()
    if (!rows || !detail?.roleChoices) return []
    return (detail.composition ?? [])
      .filter((member) => member.kind === 'assistant' && !!rows[member.key])
      .map((member) => {
        const choices = detail.roleChoices![member.key] ?? []
        const roleKey = rows[member.key].roleKey
        return {
          key: member.key,
          title: member.title,
          roleKey,
          recipients: this.#selected()[member.key] ?? { users: [], groups: [] },
          replacingRole:
            !!detail.roleAssignments?.[member.key]?.appointmentId &&
            roleKey !== detail.roleAssignments?.[member.key]?.roleKey,
          choices,
          unavailable: roleKey !== null && !choices.some((choice) => choice.key === roleKey)
        }
      })
  })
  readonly rolesValid = computed(() => !this.sharingError() && !this.assistantRoles().some((row) => row.unavailable))
  readonly canReconfigure = computed(
    () =>
      this.isReady() &&
      this.assistantRoles().length > 0 &&
      !this.settingsOnly() &&
      !this.initializing() &&
      !this.loading() &&
      this.rolesValid()
  )

  selectResponsibility(key: string, value: string) {
    const row = this.assistantRoles().find((item) => item.key === key)
    if (
      !row ||
      this.initializing() ||
      this.loading() ||
      (value !== '' && !row.choices.some((choice) => choice.key === value))
    )
      return
    if (row.roleKey === (value || null)) return
    const original = this.detail()?.roleAssignments?.[key]?.roleKey
    const previous = (value || null) === original ? this.roleSharing()?.rows[key] : undefined
    this.#selected.update((rows) => ({ ...rows, [key]: previous ?? { users: [], groups: [] } }))
    this.roleSelections.update(
      (assignments) =>
        assignments && {
          ...assignments,
          [key]: { ...assignments[key], roleKey: value || null }
        }
    )
  }

  selectRecipients(key: string, target: SharingTarget, recipients: RoleRecipient[]) {
    const sharing = this.roleSharing()
    const row = this.assistantRoles().find((member) => member.key === key)
    if (
      this.loading() ||
      this.initializing() ||
      !row?.roleKey ||
      !sharing?.canManage ||
      (target === 'groups' && !sharing.canUseGroups)
    )
      return
    this.#selected.update((rows) => ({ ...rows, [key]: { ...row.recipients, [target]: recipients } }))
  }

  private sharingChanges() {
    const sharing = this.roleSharing()
    const changes: RoleSharingChanges = {}
    if (!sharing?.canManage || this.application()?.scope !== 'organization') return changes
    const ids = (values: RoleRecipient[] = []) => values.map(({ value }) => value).sort()
    for (const { key, roleKey, replacingRole, recipients } of this.assistantRoles()) {
      if (!roleKey) continue
      const original = sharing.rows[key]
      const userIds = ids(recipients.users)
      const groupIds = ids(recipients.groups)
      // The server revokes previous grants on a role change, even when no replacement recipients are selected.
      if (
        replacingRole
          ? userIds.length || groupIds.length
          : userIds.join() !== ids(original?.users).join() || groupIds.join() !== ids(original?.groups).join()
      )
        changes[key] = { userIds, groupIds, revision: original?.revision ?? null }
    }
    return changes
  }

  private async loadSharing(version: number) {
    this.roleSharing.set(null)
    this.#selected.set({})
    this.sharingError.set(null)
    if (this.application()?.scope !== 'organization' || !this.assistantRoles().length) return
    try {
      const sharing = await firstValueFrom(this.#applications.roleSharing(this.applicationInput()))
      if (version !== this.loadVersion) return
      this.roleSharing.set(sharing)
      this.#selected.set(sharing.rows)
    } catch (error) {
      if (version === this.loadVersion) this.sharingError.set(getErrorMessage(error))
    }
  }

  readonly organizationSettings = signal<OrganizationApplicationSettings | null>(null)
  readonly needsSettings = computed(() => !!this.application()?.config.organizationSetup?.length)
  readonly canSubmit = computed(
    () =>
      this.rolesValid() &&
      (!this.application()?.config.notifications || !!this.notifications()) &&
      (!this.needsSettings() || !!this.organizationSettings()) &&
      !!this.detail()?.preflight.canInitialize &&
      (!this.modelRequirements().primary ||
        this.primaryModels().some((option) => option.id === this.primaryModelId())) &&
      (!this.modelRequirements().embedding || !!this.embeddingModelId()) &&
      (!this.modelRequirements().vision || !!this.visionModelId()) &&
      (!this.modelRequirements().speechToText || !!this.speechToTextModelId()) &&
      this.integrationRequirements().every((item) => item.optional || !!this.selectedIntegration(item.key)) &&
      applicationToolsetsSelected(this.toolsetRequirements(), this.toolsetSelections()) &&
      !this.refreshingToolsets() &&
      !this.configuringToolsets() &&
      !this.configuringConnectors() &&
      !this.discarding() &&
      !this.loading() &&
      (this.status() !== 'initializing' || !this.isApplicationSetup || !!this.currentSetupFlow()) &&
      !this.initializing()
  )

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.loadVersion++
      clearTimeout(this.#setupPollTimer)
    })
    effect(() => {
      const key = `${this.#scope.key()}:${this.installationScope() ?? 'default'}`
      untracked(() => {
        if (this.#loadedScopeKey !== null) this.setupOpen.set(false)
        this.#loadedScopeKey = key
        this.organizationSettings.set(null)
        this.settingsOnly.set(false)
        this.detail.set(null)
        this.roleSharing.set(null)
        this.#selected.set({})
        this.sharingError.set(null)
        this.resetPresentation()
        this.integrationChoices.set(new Map())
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
    clearTimeout(this.#setupPollTimer)
    const version = ++this.loadVersion
    const pluginName = this.setupContext?.pluginName ?? this.#route.snapshot.queryParamMap.get('plugin')?.trim()
    const appName = this.setupContext?.appName ?? this.#route.snapshot.paramMap.get('appName')?.trim()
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
    if (!options.preserveSetup) this.setupError.set(null)
    try {
      const detail = await firstValueFrom(this.#applications.getDetail(pluginName, appName, this.installationScope()))
      if (version !== this.loadVersion) return
      if (
        !this.installationScope() &&
        getPluginApplicationScopes(detail.application.config.scope).includes('personal')
      ) {
        this.#loadedScopeKey = null
        this.installationScope.set('personal')
        return
      }
      this.detail.set(detail)
      this.roleSelections.set(detail.roleAssignments)
      await this.loadSharing(version)
      if (version !== this.loadVersion) return
      this.toolsetSelections.update((previous) =>
        reconcileApplicationToolsets(detail.preflight.toolsetRequirements ?? [], previous)
      )
      await this.loadPresentation(pluginName, version)
      if (version !== this.loadVersion) return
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
      if (
        !this.isApplicationSetup &&
        this.setupOpen() &&
        detail.preflight.reason === 'organization_scope_required' &&
        !this.#setupScopeRequested
      ) {
        this.#setupScopeRequested = true
        void this.primaryAction()
      }
      if (!this.isApplicationSetup && detail.status.status === 'initializing') this.scheduleStatusRefresh()
    } catch (error) {
      if (version !== this.loadVersion) return
      if (options.preserveSetup) {
        if (!this.setupError()) this.setupError.set(getErrorMessage(error))
        if (!this.isApplicationSetup && this.status() === 'initializing') this.scheduleStatusRefresh()
        return
      }
      this.#resumeSetupFromScope = null
      this.detail.set(null)
      this.resetPresentation()
      this.setupError.set(getErrorMessage(error))
      this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.loadVersion) {
        this.loading.set(false)
        if (!options.preserveSetup) await this.continueSetupFlow()
      }
    }
  }

  private currentSetupFlow() {
    if (!this.isApplicationSetup) return null
    const flow = this.#setupFlow.get(
      this.setupContext?.pluginName ?? this.#route.snapshot.queryParamMap.get('plugin') ?? '',
      this.setupContext?.appName ?? this.#route.snapshot.paramMap.get('appName') ?? ''
    )
    return flow?.operationId === (this.setupContext?.operationId ?? this.#route.snapshot.queryParamMap.get('flow'))
      ? flow
      : null
  }

  private async continueSetupFlow() {
    if (this.setupContext) return
    const flow = this.currentSetupFlow()
    if (!flow || !this.detail()) return
    if (this.isReady()) {
      this.#setupFlow.complete(flow)
      this.openApplication()
    } else if (this.status() === 'initializing') {
      // Observe an uncertain response without automatically replaying the mutation.
      this.#setupPollDeadline ||= Date.now() + 5 * 60_000
      if (Date.now() >= this.#setupPollDeadline) return
      const version = this.loadVersion
      this.#setupPollTimer = setTimeout(async () => {
        if (version !== this.loadVersion || this.initializing()) return
        await this.load({ preserveSetup: true })
        if (this.loadVersion === version + 1) await this.continueSetupFlow()
      }, 2000)
    } else if (
      flow.phase === 'configuring' &&
      !this.assistantRoles().length &&
      this.canSubmit() &&
      !this.needsSettings() &&
      !this.application()?.config.notifications
    ) {
      await this.initialize()
    }
  }

  async refreshToolsets() {
    const app = this.application()
    if (!app || this.refreshingToolsets()) return
    const version = this.loadVersion
    this.refreshingToolsets.set(true)
    try {
      const detail = await firstValueFrom(this.#applications.getDetail(app.pluginName, app.appName, app.scope))
      if (version !== this.loadVersion) return
      const sameAssignments = JSON.stringify(detail.roleAssignments) === JSON.stringify(this.detail()?.roleAssignments)
      this.detail.set(detail)
      if (!sameAssignments) {
        this.roleSelections.set(detail.roleAssignments)
        await this.loadSharing(version)
        if (version !== this.loadVersion) return
      }
      if (detail.status.status === 'ready') this.setupError.set(null)
      this.toolsetSelections.update((previous) =>
        reconcileApplicationToolsets(detail.preflight.toolsetRequirements ?? [], previous)
      )
    } catch (error) {
      if (version === this.loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.loadVersion) this.refreshingToolsets.set(false)
    }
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
    if (this.setupContext) return Promise.resolve(true)
    return this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { setup: '1' },
      queryParamsHandling: 'merge',
      replaceUrl: true
    })
  }

  private scheduleStatusRefresh() {
    clearTimeout(this.#setupPollTimer)
    const version = this.loadVersion
    this.#setupPollTimer = setTimeout(() => {
      if (version === this.loadVersion && !this.initializing()) void this.load({ preserveSetup: true })
    }, 3000)
  }

  primaryActionLabel() {
    if (this.isReady() && this.isApplicationSetup) return this.#translate.instant(this.backLabel)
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
    if (this.status() === 'initializing' && this.currentSetupFlow()) {
      return this.#translate.instant('XP.Onboarding.ContinueApplicationSetup')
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
    if (this.configuringToolsets() || this.configuringConnectors() || this.discarding() || this.initializing()) return
    if (this.setupContext) {
      this.setupContext.close(this.isReady() ? this.detail()?.status : undefined)
      return
    }
    this.setupOpen.set(false)
    this.roleSelections.set(this.detail()?.roleAssignments)
    this.#selected.set(this.roleSharing()?.rows ?? {})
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
      this.configuringConnectors() ||
      this.initializing()
    )
      return
    const version = this.loadVersion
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
      if (!confirmed || version !== this.loadVersion) return
      await firstValueFrom(
        this.#applications.discardConfiguration({
          pluginName: app.pluginName,
          appName: app.appName,
          installationScope: app.scope
        })
      )
      if (version !== this.loadVersion) return
      this.toolsetSelections.set([])
      await this.refreshToolsets()
    } catch (error) {
      if (version === this.loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.loadVersion) this.discarding.set(false)
    }
  }

  /** Saves configuration on the existing installation, then reloads its server-assessed health. */
  async completeOrganizationSettings() {
    const settings = this.organizationSettings()
    if (!settings || this.initializing()) return
    const version = this.loadVersion
    this.initializing.set(true)
    try {
      await firstValueFrom(this.#applications.completeOrganizationSettings(this.applicationInput(), settings))
      if (version !== this.loadVersion) return
      this.initializing.set(false)
      this.#toastr.success(this.#translate.instant('XP.Explore.Application.OrganizationSetup.Saved'))
      await this.closeSetup()
      if (version === this.loadVersion) await this.load()
    } catch (error) {
      if (version === this.loadVersion) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (version === this.loadVersion) this.initializing.set(false)
    }
  }

  /** Submits authorized configuration IDs; credentials and target scope remain server-owned. */
  async initialize() {
    const app = this.application()
    const reconfigure = this.isReady()
    if (!app || !(reconfigure ? this.canReconfigure() : this.canSubmit())) {
      return
    }

    clearTimeout(this.#setupPollTimer)
    this.setupError.set(null)
    const version = this.loadVersion
    const flow = this.currentSetupFlow()
    if (flow) this.#setupFlow.update(flow, 'initializing')
    const input = {
      pluginName: app.pluginName,
      appName: app.appName,
      installationScope: app.scope,
      ...(this.assistantRoles().length ? { roleAssignments: this.roleSelections() } : {}),
      ...(reconfigure
        ? {}
        : {
            primaryModelId: this.primaryModelId() ?? undefined,
            embeddingModelId: this.embeddingModelId() ?? undefined,
            visionModelId: this.visionModelId() ?? undefined,
            speechToTextModelId: this.speechToTextModelId() ?? undefined,
            ...(this.integrationRequirements().length ? { systemIntegrations: this.selectedIntegrations() } : {}),
            toolsets: this.toolsetSelections(),
            ...(this.notifications() ? { notifications: this.notifications()! } : {}),
            ...(this.organizationSettings() ? { organizationSettings: this.organizationSettings()! } : {})
          })
    }
    const sharing = this.sharingChanges()
    const sharingChanged = !!Object.keys(sharing).length
    const fingerprint = JSON.stringify({ input, sharing })
    if (!this.#operationId || this.#operationInput !== fingerprint) {
      this.#operationId = createSecureUuid()
      this.#operationInput = fingerprint
    }
    this.initializing.set(true)
    try {
      const initialization = { ...input, operationId: flow?.operationId ?? this.#operationId }
      const status = await firstValueFrom(
        sharingChanged
          ? this.#applications.initialize(initialization, sharing)
          : this.#applications.initialize(initialization)
      )
      if (version !== this.loadVersion) return
      this.detail.update((detail) => (detail ? { ...detail, status } : detail))
      if (status.status === 'ready') {
        if (flow) this.#setupFlow.complete(flow)
        this.#toastr.success(
          sharingChanged
            ? this.#translate.instant('XP.Explore.Application.AssistantRoles.Saved')
            : this.#translate.instant('XP.Explore.Application.InitializedSuccessfully', {
                Default: 'The application was initialized successfully.'
              })
        )
        this.initializing.set(false)
        if (this.assistantRoles().length && (reconfigure || !this.isApplicationSetup)) {
          await this.load({ preserveSetup: true })
          return
        }
        if (this.isApplicationSetup) {
          if (!this.setupContext) await this.closeSetup()
          this.openApplication(status)
        }
      } else if (status.status === 'initializing' && this.setupContext) {
        this.setupContext.close(status)
      } else if (status.status === 'initializing') {
        this.scheduleStatusRefresh()
      }
    } catch (error) {
      if (version !== this.loadVersion) return
      this.setupError.set(getErrorMessage(error))
      if (flow) this.#setupFlow.update(flow, 'failed', getErrorMessage(error))
      this.#toastr.error(getErrorMessage(error))
      this.initializing.set(false)
      await this.load({ preserveSetup: true })
      if (flow) await this.continueSetupFlow()
    } finally {
      if (version === this.loadVersion) this.initializing.set(false)
    }
  }

  openApplication(status = this.detail()?.status) {
    if (this.setupContext) {
      this.setupContext.close(status)
      return
    }
    if (this.returnsToBosi) {
      void this.#router.navigate([this.backRoute], { queryParams: this.backQueryParams })
      return
    }
    if (this.isApplicationSetup) {
      void this.#router.navigate(['/onboarding/apps'])
      return
    }
    if (status?.assistantSlug) {
      void this.#router.navigate(['/chat/x', status.assistantSlug, 'c'])
    }
  }

  preflightMessage() {
    switch (this.detail()?.preflight.reason) {
      case 'toolset_provider_required':
        return this.#translate.instant('XP.Explore.Application.Toolsets.ProvidersRequired')
      case 'toolset_configuration_required':
        return this.#translate.instant('XP.Explore.Application.Toolsets.ConfigurationsRequired')
      case 'connector_provider_required':
        return this.#translate.instant('XP.Explore.Application.Connectors.ProvidersRequired', {
          Default: 'Some required connector providers are unavailable. Install the indicated plugins and refresh.'
        })
      case 'connector_configuration_required':
        return this.#translate.instant('XP.Explore.Application.Connectors.ConfigurationsRequired', {
          Default: 'Connect the required connectors below before enabling the application.'
        })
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
      case 'system_integration_required':
        return this.#translate.instant('XP.Explore.Application.SystemIntegrationMissing')
      case 'speech_to_text_model_required':
        return this.#translate.instant('XP.Explore.Application.Preflight.SpeechToTextModelRequired', {
          Default: 'The current organization has no available speech-to-text model. Configure a model first.'
        })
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
      this.configuringConnectors() ||
      this.discarding() ||
      this.isApplicationSetup ||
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
    if (this.status() === 'initializing') return this.#translate.instant('XP.Explore.Application.Setup.Resume')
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

  protected resetPresentation(): void {
    // Presentation state belongs to the host surface.
  }

  protected loadPresentation(_pluginName: string, _version: number): Promise<void> {
    return Promise.resolve()
  }
}
