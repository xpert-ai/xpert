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
import { toSignal } from '@angular/core/rxjs-interop'
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX, Store } from '@cloud/app/@core/state'
import { XpertAPIService, XpertTemplateService, XpertWorkspaceService, getErrorMessage } from '@cloud/app/@core'
import { TemplateInstallationService } from '@cloud/app/@core/services/template-installation.service'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardIconComponent,
  ZardInputDirective,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { createInstallationClient, type InstallationSnapshot } from '@xpert-ai/template-installation-client'
import type { ICopilotModel, IXpert, IXpertWorkspace, TAvatar, XpertTemplateSetup } from '@xpert-ai/contracts'
import { AssistantCapabilitiesComponent } from './assistant-capabilities.component'

const templateId = 'xpert-blank-assistant'
const empty: InstallationSnapshot = {
  operation: null,
  history: [],
  hasMore: false,
  busy: false,
  uncertain: false,
  error: ''
}
@Component({
  selector: 'xp-assistant-create',
  standalone: true,
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    EmojiAvatarComponent,
    AssistantCapabilitiesComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ...ZardSelectImports,
    ...XpDialogFrameImports
  ],
  templateUrl: './assistant-create.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col overflow-hidden' }
})
export class AssistantCreateComponent {
  readonly initialWorkspaceId = input<string | null>(null)
  readonly publish = input(false)
  readonly defaultModel = input<ICopilotModel | null>(null)
  readonly completed = output<{ xpert: IXpert; status: 'created' | 'published' }>()
  readonly cancelled = output<void>()
  private readonly templates = inject(XpertTemplateService)
  private readonly workspacesService = inject(XpertWorkspaceService)
  private readonly assistants = inject(XpertAPIService)
  private readonly installations = inject(TemplateInstallationService)
  private readonly store = inject(Store)
  readonly translate = inject(TranslateService)
  private readonly organization = toSignal(this.store.selectOrganizationId())
  private readonly user = toSignal(this.store.user$)
  readonly loadingWorkspaces = signal(false)
  readonly workspaces = signal<IXpertWorkspace[]>([])
  readonly workspaceId = signal('')
  readonly setup = signal<XpertTemplateSetup | null>(null)
  readonly selected = signal<string[]>([])
  readonly modelId = signal('')
  readonly followDefault = signal(false)
  setFollowing(follow: boolean) {
    this.followDefault.set(follow)
    if (follow) this.modelId.set(this.setup()?.defaultModelId ?? '')
  }
  readonly avatar = signal<TAvatar>({})
  readonly step = signal(0)
  readonly checking = signal(false)
  readonly error = signal('')
  readonly state = signal<InstallationSnapshot>(empty)
  readonly reload = signal(0)
  readonly form = new FormGroup({
    title: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(100)] }),
    description: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(1000)] })
  })
  readonly locked = computed(() => this.state().busy || !!this.state().operation || this.state().uncertain)
  readonly unavailable = computed(() =>
    Object.fromEntries(
      (this.setup()?.optionalCapabilities ?? [])
        .filter((option) => option.supportedClients && !option.supportedClients.includes('web'))
        .map((option) => [option.key, this.translate.instant('XP.AssistantCreate.DesktopOnly')])
    )
  )
  client: ReturnType<typeof createInstallationClient> | null = null
  constructor() {
    effect((cleanup) => {
      const organization = this.organization(),
        user = this.user(),
        preferred = this.initialWorkspaceId()
      let active = true
      cleanup(() => (active = false))
      this.workspaceId.set('')
      this.workspaces.set([])
      this.loadingWorkspaces.set(!!organization && !!user?.id)
      if (!organization || !user?.id) return
      void firstValueFrom(this.workspacesService.getAllMy(undefined, { purpose: 'authoring' }))
        .then((result) => {
          if (!active) return
          const items = result.items.filter((item) => item.capabilities?.canWrite)
          this.workspaces.set(items)
          this.workspaceId.set(items.some((item) => item.id === preferred) ? preferred : (items[0]?.id ?? ''))
        })
        .catch((error) => {
          if (active) this.error.set(getErrorMessage(error))
        })
        .finally(() => {
          if (active) this.loadingWorkspaces.set(false)
        })
    })
    let setupWorkspaceId = ''
    effect((cleanup) => {
      const workspaceId = this.workspaceId(),
        capabilities = this.selected(),
        organization = this.organization()
      this.reload()
      let active = true
      cleanup(() => (active = false))
      // Keep the list mounted during capability checks, but never reuse another workspace's choices.
      if (workspaceId !== setupWorkspaceId) this.setup.set(null)
      setupWorkspaceId = workspaceId
      this.error.set('')
      this.checking.set(!!workspaceId && !!organization)
      if (!workspaceId || !organization) return
      void firstValueFrom(this.templates.getSetup(templateId, capabilities, workspaceId))
        .then((setup) => {
          if (!active) return
          this.setup.set({
            ...setup,
            optionalCapabilities: setup.optionalCapabilities.filter((item) => item.supportsQuickCreation)
          })
          untracked(() => {
            if (this.followDefault() || !setup.models.some((item) => item.id === this.modelId())) {
              const preferred = this.followDefault() ? null : this.defaultModel()
              this.followDefault.set(
                !!setup.defaultModelRole &&
                  !!setup.defaultModelId &&
                  !setup.models.some(
                    (item) =>
                      item.copilotModel.copilotId === preferred?.copilotId &&
                      item.copilotModel.model === preferred?.model
                  )
              )
              this.modelId.set(
                setup.models.find(
                  (item) =>
                    item.copilotModel.copilotId === preferred?.copilotId && item.copilotModel.model === preferred?.model
                )?.id ??
                  setup.defaultModelId ??
                  setup.models[0]?.id ??
                  ''
              )
            }
          })
        })
        .catch((error) => {
          if (active) this.error.set(getErrorMessage(error))
        })
        .finally(() => {
          if (active) this.checking.set(false)
        })
    })
    effect((cleanup) => {
      const workspaceId = this.workspaceId(),
        organization = this.organization(),
        user = this.user()
      this.state.set(empty)
      this.client = null
      if (!workspaceId || !organization || !user?.id) return
      const client = createInstallationClient({
        transport: this.installations,
        storage: localStorage,
        scope: JSON.stringify([API_PREFIX, user.tenantId, user.id, organization]),
        workspaceId,
        templateId,
        changed: (state) => this.state.set(state),
        errorMessage: getErrorMessage
      })
      this.client = client
      cleanup(() => client.dispose())
      untracked(() => void client.restore())
    })
  }
  workspaceChanged(value: unknown) {
    if (!this.locked() && typeof value === 'string' && this.workspaces().some((item) => item.id === value))
      this.workspaceId.set(value)
  }
  newAssistant() {
    this.client?.newInstance()
    this.form.reset()
    this.avatar.set({})
    this.step.set(0)
  }
  refresh() {
    this.reload.update((value) => value + 1)
  }
  next() {
    this.form.markAllAsTouched()
    if (this.form.valid && this.form.controls.title.value.trim() && this.workspaceId()) this.step.set(1)
  }
  canCreate() {
    return (
      !this.locked() &&
      !this.checking() &&
      !this.error() &&
      this.form.valid &&
      !!this.form.controls.title.value.trim() &&
      this.setup()?.canInstall &&
      !!this.setup()?.models.some((item) => item.id === this.modelId())
    )
  }
  async create() {
    if (!this.canCreate() || !this.client) return
    const model = this.setup().models.find((item) => item.id === this.modelId()).copilotModel
    const avatar = this.avatar()
    await this.client.start({
      templateId,
      workspaceId: this.workspaceId(),
      publish: this.publish(),
      capabilities: this.selected(),
      locale: this.translate.currentLang || 'en',
      basic: {
        title: this.form.controls.title.value.trim(),
        description: this.form.controls.description.value.trim(),
        avatar: { url: avatar.url, emoji: avatar.emoji, background: avatar.background },
        ...(this.followDefault() && this.setup()?.defaultModelId === this.modelId()
          ? {}
          : { copilotModel: { copilotId: model.copilotId, model: model.model, modelType: model.modelType } })
      }
    })
  }
  async open() {
    const client = this.client,
      operation = this.state().operation
    if (!client || operation?.status !== 'succeeded' || !operation.assistantId) return
    try {
      const xpert = await firstValueFrom(this.assistants.getById(operation.assistantId))
      if (client === this.client) {
        client.newInstance()
        this.assistants.refresh()
        this.completed.emit({ xpert, status: operation.publish ? 'published' : 'created' })
      }
    } catch (error) {
      if (client === this.client) this.error.set(getErrorMessage(error))
    }
  }
}
