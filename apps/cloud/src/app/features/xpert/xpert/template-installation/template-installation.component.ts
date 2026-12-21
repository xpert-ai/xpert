import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked
} from '@angular/core'
import { DialogRef } from '@angular/cdk/dialog'
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms'
import { Router } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { toSignal } from '@angular/core/rxjs-interop'
import { Store, API_PREFIX } from '@cloud/app/@core/state'
import { getErrorMessage, XpertAPIService, XpertTemplateService, XpertWorkspaceService } from '@cloud/app/@core'
import { TemplateInstallationService } from '@cloud/app/@core/services/template-installation.service'
import { XpDialogFrameImports, ZardButtonComponent, ZardInputDirective } from '@xpert-ai/headless-ui'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import type {
  ICopilotModel,
  IXpertWorkspace,
  TemplateInstallation,
  XpertTemplateSetup,
  TXpertTemplate
} from '@xpert-ai/contracts'
import { CopilotModelSelectComponent } from '@cloud/app/@shared/copilot/copilot-model-select/select.component'
import {
  createInstallationClient,
  canOpenInstalledAssistant,
  installationStageLabels,
  installationStatusLabel,
  type InstallationSnapshot
} from '@xpert-ai/template-installation-client'
import type { BlankXpertWizardResult } from '../blank/blank-wizard-data'

const empty: InstallationSnapshot = {
  operation: null,
  history: [],
  hasMore: false,
  busy: false,
  uncertain: false,
  error: ''
}
@Component({
  selector: 'xp-template-installation',
  standalone: true,
  imports: [
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardInputDirective,
    CopilotModelSelectComponent
  ],
  templateUrl: './template-installation.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col overflow-hidden' }
})
export class TemplateInstallationComponent {
  readonly templateId = input.required<string>()
  readonly initialWorkspaceId = input<string | null>(null)
  readonly completed = output<BlankXpertWizardResult>()
  readonly back = output<void>()
  private readonly store = inject(Store)
  private readonly service = inject(TemplateInstallationService)
  private readonly templates = inject(XpertTemplateService)
  private readonly workspacesService = inject(XpertWorkspaceService)
  private readonly xperts = inject(XpertAPIService)
  private readonly router = inject(Router)
  private readonly dialog = inject(DialogRef)
  readonly translate = inject(TranslateService)
  private readonly organizationId = toSignal(this.store.selectOrganizationId())
  private readonly user = toSignal(this.store.user$)
  readonly workspaces = signal<IXpertWorkspace[]>([])
  readonly workspaceId = signal('')
  readonly template = signal<TXpertTemplate | null>(null)
  readonly setup = signal<XpertTemplateSetup | null>(null)
  readonly followDefault = signal(false)
  setFollowDefault(follow: boolean) {
    this.followDefault.set(follow)
    if (follow) this.form.controls.model.setValue(this.setup()?.defaultModelId ?? '')
  }
  readonly state = signal<InstallationSnapshot>(empty)
  private readonly templateLoading = signal(false)
  private readonly workspacesLoading = signal(false)
  readonly loading = computed(() => this.templateLoading() || this.workspacesLoading())
  private readonly templateReload = signal(0)
  private readonly workspaceReload = signal(0)
  readonly revision = signal(0)
  private readonly templateError = signal('')
  private readonly workspaceError = signal('')
  private readonly setupError = signal('')
  readonly error = computed(() => this.templateError() || this.workspaceError() || this.setupError())
  readonly openingError = signal('')
  readonly opening = signal(false)
  private openingGeneration = 0
  readonly capabilities = signal<string[]>([])
  readonly form = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] }),
    model: new FormControl('', {
      nonNullable: true,
      validators: [
        (control) => {
          const setup = this.setup()
          if (!setup) return { modelUnavailable: true }
          if (!control.value)
            return setup.requiresModel || setup.requiredModelFeatures.length ? { required: true } : null
          return setup.models.some((option) => option.id === control.value) ? null : { modelUnavailable: true }
        }
      ]
    }),
    voiceModel: new FormControl('', { nonNullable: true }),
    voice: new FormControl('', { nonNullable: true })
  })
  readonly modelType = AiModelTypeEnum.LLM
  private readonly selectedModelId = toSignal(this.form.controls.model.valueChanges, { initialValue: '' })
  readonly selectedModel = computed(
    () => this.setup()?.models.find((option) => option.id === this.selectedModelId())?.copilotModel ?? null
  )
  // Setup already applies template capability rules, including multi-tool-call compatibility.
  readonly allowedModels = computed(() => this.setup()?.models.map((option) => option.copilotModel) ?? [])
  readonly statusLabel = installationStatusLabel
  readonly stages = installationStageLabels
  readonly canOpen = canOpenInstalledAssistant
  client: ReturnType<typeof createInstallationClient> | null = null
  constructor() {
    effect((cleanup) => {
      const id = this.templateId(),
        organization = this.organizationId(),
        user = this.user()
      this.templateReload()
      let active = true
      cleanup(() => {
        active = false
      })
      this.template.set(null)
      this.templateError.set('')
      this.templateLoading.set(false)
      untracked(() => this.form.controls.model.reset(''))
      if (!organization || !user?.id) return
      this.templateLoading.set(true)
      void firstValueFrom(this.templates.getTemplate(id, this.translate.currentLang))
        .then((template) => {
          if (!active) return
          this.template.set(template)
          this.form.controls.title.setValue(typeof template.title === 'string' ? template.title : template.name)
        })
        .catch((error) => {
          if (active) this.templateError.set(getErrorMessage(error))
        })
        .finally(() => {
          if (active) this.templateLoading.set(false)
        })
    })
    effect((cleanup) => {
      const organization = this.organizationId(),
        user = this.user(),
        preferred = this.initialWorkspaceId()
      this.workspaceReload()
      let active = true
      cleanup(() => {
        active = false
      })
      this.workspaces.set([])
      this.workspaceId.set('')
      this.workspaceError.set('')
      this.workspacesLoading.set(false)
      if (!organization || !user?.id) return
      this.workspacesLoading.set(true)
      void firstValueFrom(this.workspacesService.getAllMy(undefined, { purpose: 'authoring' }))
        .then((result) => {
          if (!active) return
          const workspaces = result.items.filter((item) => item.capabilities?.canWrite)
          this.workspaces.set(workspaces)
          this.workspaceId.set(workspaces.some((item) => item.id === preferred) ? preferred : (workspaces[0]?.id ?? ''))
        })
        .catch((error) => {
          if (active) this.workspaceError.set(getErrorMessage(error))
        })
        .finally(() => {
          if (active) this.workspacesLoading.set(false)
        })
    })
    effect((cleanup) => {
      const id = this.templateId(),
        capabilities = this.capabilities(),
        organization = this.organizationId(),
        workspaceId = this.workspaceId(),
        user = this.user()
      this.revision()
      let active = true
      cleanup(() => {
        active = false
      })
      const template = this.template()
      this.setup.set(null)
      this.setupError.set('')
      if (!template || !organization || !workspaceId || !user?.id) return
      void firstValueFrom(this.templates.getSetup(id, capabilities, workspaceId))
        .then((setup) => {
          if (!active) return
          this.setup.set(setup)
          if (this.followDefault() || !setup.models.some((model) => model.id === this.form.controls.model.value)) {
            this.followDefault.set(!!setup.defaultModelRole && !!setup.defaultModelId)
            this.form.controls.model.setValue(setup.models.find((model) => model.id === setup.defaultModelId)?.id ?? '')
          }
          this.form.controls.model.updateValueAndValidity()
        })
        .catch((error) => {
          if (active) this.setupError.set(getErrorMessage(error))
        })
    })
    effect((cleanup) => {
      const workspaceId = this.workspaceId(),
        templateId = this.templateId(),
        organization = this.organizationId(),
        user = this.user()
      this.state.set(empty)
      this.resetOpening()
      this.client = null
      if (!workspaceId || !organization || !user?.id) return
      const notified = new Set<string>()
      let selectedId: string | undefined
      const client = createInstallationClient({
        transport: this.service,
        storage: localStorage,
        scope: JSON.stringify([API_PREFIX, user.tenantId, user.id, organization]),
        workspaceId,
        templateId,
        changed: (state) => {
          if (state.operation?.id !== selectedId) {
            selectedId = state.operation?.id
            this.resetOpening()
          }
          this.state.set(state)
          const operation = state.operation
          if (operation?.status === 'succeeded' && !notified.has(operation.id)) {
            notified.add(operation.id)
            untracked(() => this.xperts.refresh())
          }
        },
        errorMessage: getErrorMessage
      })
      this.client = client
      cleanup(() => {
        client.dispose()
        this.resetOpening()
      })
      untracked(() => void client.restore().then(() => client.history()))
    })
  }
  refreshSettings() {
    if (this.state().busy || this.loading()) return
    if (!this.template()) this.templateReload.update((value) => value + 1)
    if (this.workspaceError()) this.workspaceReload.update((value) => value + 1)
    this.revision.update((value) => value + 1)
  }
  selectWorkspace(event: Event) {
    if (event.target instanceof HTMLSelectElement) this.workspaceId.set(event.target.value)
  }
  selectModel(value: Partial<ICopilotModel> | null) {
    if (this.state().busy || this.loading() || !this.setup()) return
    const option =
      value &&
      this.setup().models.find(
        ({ copilotModel }) =>
          copilotModel.copilotId === value.copilotId &&
          copilotModel.model === value.model &&
          copilotModel.modelType === value.modelType
      )
    this.followDefault.set(false)
    this.form.controls.model.setValue(option?.id ?? '')
    this.form.controls.model.markAsTouched()
    if (value && !option) this.form.controls.model.setErrors({ modelUnavailable: true })
  }
  toggleCapability(key: string, event: Event) {
    if (!(event.target instanceof HTMLInputElement)) return
    const checked = event.target.checked
    this.capabilities.update((items) => (checked ? [...items, key] : items.filter((item) => item !== key)))
  }
  canStart() {
    const setup = this.setup()
    return (
      !!this.client &&
      !!this.template() &&
      !this.error() &&
      !this.loading() &&
      !this.state().busy &&
      !this.state().operation &&
      !this.state().uncertain &&
      this.form.valid &&
      !!this.form.controls.title.value.trim() &&
      setup?.canInstall &&
      (this.form.controls.model.value
        ? setup.models.some((model) => model.id === this.form.controls.model.value)
        : !setup.requiresModel && !setup.requiredModelFeatures.length) &&
      (!this.capabilities().includes('realtime-voice') ||
        (!!this.form.controls.voiceModel.value && !!this.form.controls.voice.value))
    )
  }
  async start() {
    if (!this.canStart()) return
    const model = this.setup()?.models.find((item) => item.id === this.form.controls.model.value)?.copilotModel
    await this.client.start({
      templateId: this.templateId(),
      workspaceId: this.workspaceId(),
      publish: true,
      locale: this.translate.currentLang || 'en',
      capabilities: this.capabilities(),
      basic: {
        title: this.form.controls.title.value.trim(),
        ...(model && !(this.followDefault() && this.setup()?.defaultModelId === this.form.controls.model.value)
          ? { copilotModel: { copilotId: model.copilotId, model: model.model, modelType: model.modelType } }
          : {}),
        ...(this.capabilities().includes('realtime-voice')
          ? { realtimeVoice: { modelId: this.form.controls.voiceModel.value, voice: this.form.controls.voice.value } }
          : {})
      }
    })
  }
  async viewDetails() {
    await this.router.navigate(['/explore/templates', this.templateId()])
    this.dialog.close()
  }
  private resetOpening() {
    this.openingGeneration++
    this.openingError.set('')
    this.opening.set(false)
  }
  newInstance() {
    this.resetOpening()
    this.client?.newInstance()
  }
  async select(operation: TemplateInstallation) {
    this.resetOpening()
    await this.client?.select(operation)
  }
  async open(operation: TemplateInstallation, configure = false) {
    const client = this.client
    if (!client || !this.canOpen(operation) || this.opening() || this.state().busy) return
    this.resetOpening()
    this.opening.set(true)
    const generation = this.openingGeneration
    const current = () =>
      this.client === client && generation === this.openingGeneration && this.state().operation?.id === operation.id
    try {
      const latest = await client.refresh()
      if (!current() || !latest || !this.canOpen(latest)) return
      if (configure) {
        await this.router.navigate(['/xpert/w', latest.workspaceId, 'connectors'])
        if (current()) this.dialog.close()
        return
      }
      const xpert = await firstValueFrom(this.xperts.getById(latest.assistantId))
      if (current()) this.completed.emit({ xpert, status: latest.publish ? 'published' : 'created' })
    } catch (error) {
      if (!current()) return
      // The target can disappear between the receipt check and opening it.
      const latest = await client.refresh()
      if (current() && latest?.assistantAvailability !== 'unavailable') this.openingError.set(getErrorMessage(error))
    } finally {
      if (current()) this.opening.set(false)
    }
  }
}
