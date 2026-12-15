import { ZardIconComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import {
  XpDialogFrameImports,
  ZardButtonComponent,
  ZardInputDirective,
  ZardRadioComponent,
  ZardRadioGroupComponent,
  XpSpinComponent,
  XpI18nPipe
} from '@xpert-ai/headless-ui'
import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { DragDropModule } from '@angular/cdk/drag-drop'
import { NgTemplateOutlet } from '@angular/common'
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  model,
  OnInit,
  output,
  signal,
  viewChild
} from '@angular/core'
import { FormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { derivedAsync } from 'ngxtension/derived-async'
import { isEqual } from 'lodash-es'
import { firstValueFrom } from 'rxjs'
import {
  AiModelTypeEnum,
  usesModelScopedCredentials,
  ProviderCredentialCheckInput,
  ProviderCredentialValidationCapabilities,
  ProviderCredentialValidationResult,
  ProviderCredentialValidationTarget,
  ICopilotProvider
} from '@xpert-ai/contracts'
import { CopilotProviderService, getErrorMessage, IAiProviderEntity, ICopilot, ToastrService } from '../../../@core'
import { CopilotCredentialFormComponent } from '../credential-form/form.component'

export interface ProviderAuthorizationData {
  provider: IAiProviderEntity
  copilot?: ICopilot
  providerId?: string
  organizationId?: string
  canShare?: boolean
}

export interface ProviderAuthorizationDraft {
  credentials: Record<string, unknown>
  connectionName: string
}

@Component({
  standalone: true,
  selector: 'copilot-ai-provider-auth-dialog',
  templateUrl: './authorization.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    NgTemplateOutlet,
    ZardIconComponent,
    ...ZardSelectImports,
    ...XpDialogFrameImports,
    ZardButtonComponent,
    ZardInputDirective,
    ZardRadioComponent,
    ZardRadioGroupComponent,
    FormsModule,
    TranslateModule,
    DragDropModule,
    XpI18nPipe,
    XpSpinComponent,
    CopilotCredentialFormComponent
  ]
})
export class CopilotAiProviderAuthComponent implements OnInit {
  readonly #dialogRef = inject(DialogRef, { optional: true })
  readonly #data = inject<ProviderAuthorizationData>(DIALOG_DATA, { optional: true })
  readonly configuration = input<ProviderAuthorizationData>()
  readonly initialDraft = input<ProviderAuthorizationDraft>()
  readonly inline = input(false)
  readonly saved = output<ICopilotProvider>()
  readonly data = computed(() => this.configuration() ?? this.#data)
  readonly shareWithOrganization = signal(false)
  readonly connectionName = signal('')
  readonly #i18n = new XpI18nPipe()
  readonly #service = inject(CopilotProviderService)
  readonly #toastr = inject(ToastrService)
  readonly #destroyRef = inject(DestroyRef)

  readonly providerId = computed(() => this.data()?.providerId)
  readonly provider = computed(() => this.data()?.provider)
  readonly copilot = computed(() => this.data()?.copilot)
  readonly credentialsForm = viewChild(CopilotCredentialFormComponent)
  readonly savedCredentials = signal<Record<string, unknown> | null>(null)
  readonly savedName = signal<string | null>(null)
  readonly credential_form_schemas = computed(
    () => this.provider()?.provider_credential_schema?.credential_form_schemas ?? []
  )
  readonly modelScopedCredentials = computed(() => usesModelScopedCredentials(this.provider()))
  readonly copilotProvider = derivedAsync(() =>
    this.providerId() ? this.#service.getOneById(this.providerId()) : null
  )
  readonly credentials = model<Record<string, unknown>>({})
  readonly help = computed(() => this.provider()?.help)
  readonly loading = signal(false)
  readonly testing = signal(false)
  readonly loadingCapabilities = signal(true)
  readonly error = signal('')
  readonly capabilities = signal<ProviderCredentialValidationCapabilities | null>(null)
  readonly modelType = signal<AiModelTypeEnum | null>(null)
  readonly testModel = signal('')
  readonly dirty = computed(
    () =>
      !isEqual(this.savedCredentials() ?? this.copilotProvider()?.credentials ?? {}, this.credentials()) ||
      this.connectionName().trim() !== (this.savedName() ?? this.copilot()?.name ?? '')
  )
  readonly busy = computed(() => this.loading() || this.testing())
  readonly authorizationSaved = computed(
    () =>
      !!(this.savedCredentials() || this.copilotProvider()) &&
      !this.dirty() &&
      (!!this.savedCredentials() || this.copilotProvider()?.isValid !== false)
  )
  readonly modelCapabilities = computed(() => {
    const capabilities = this.capabilities()
    return capabilities?.method === 'model' ? capabilities : null
  })
  readonly suggestedModels = computed(
    () => this.modelCapabilities()?.models.filter((entry) => entry.modelType === this.modelType()) ?? []
  )
  readonly validationTarget = computed<ProviderCredentialValidationTarget | undefined>(() => {
    const modelType = this.modelType()
    const model = this.testModel().trim()
    return this.modelCapabilities()?.modelTypes.includes(modelType) && model ? { modelType, model } : undefined
  })
  private readonly checked = signal<{
    input: ProviderCredentialCheckInput
    result: ProviderCredentialValidationResult
  } | null>(null)
  readonly validationResult = computed(() => {
    const checked = this.checked()
    return checked && isEqual(checked.input, this.checkInput()) ? checked.result : null
  })
  readonly discoveredModels = computed(() => {
    const result = this.validationResult()
    return result?.method === 'discovery' ? result.models : null
  })
  readonly canTest = computed(
    () =>
      !!this.capabilities() &&
      !this.loadingCapabilities() &&
      !this.loading() &&
      !this.testing() &&
      (this.capabilities().method !== 'model' || !!this.validationTarget())
  )

  constructor() {
    effect(() => {
      if (this.copilotProvider() && !this.initialDraft()) this.credentials.set(this.copilotProvider().credentials)
    })
  }

  ngOnInit() {
    this.connectionName.set(
      this.copilot()?.name || this.#i18n.transform(this.provider()?.label) || this.provider()?.provider || ''
    )
    const draft = this.initialDraft()
    if (draft) {
      this.credentials.set(draft.credentials)
      this.connectionName.set(draft.connectionName)
    }
    if (this.modelScopedCredentials()) this.loadingCapabilities.set(false)
    else void this.loadCapabilities()
  }

  async verifyAndSave() {
    if (this.credentialsForm()?.invalid || this.busy() || !this.connectionName().trim()) return
    if (!this.modelScopedCredentials()) {
      if (!this.canTest()) return
      await this.testCredentials()
      if (!this.validationResult()) return
    }
    await this.apply()
  }

  async loadCapabilities() {
    this.loadingCapabilities.set(true)
    this.error.set('')
    try {
      const capabilities = await firstValueFrom(
        this.#service.credentialValidationCapabilities(this.provider().provider)
      )
      if (this.#destroyRef.destroyed) return
      this.capabilities.set(capabilities)
      if (capabilities.method === 'model') this.modelType.set(capabilities.modelTypes[0] ?? null)
    } catch (error) {
      if (!this.#destroyRef.destroyed) this.error.set(getErrorMessage(error))
    } finally {
      if (!this.#destroyRef.destroyed) this.loadingCapabilities.set(false)
    }
  }

  changeModelType(value: string) {
    const type = this.modelCapabilities()?.modelTypes.find((type) => type === value)
    if (type) {
      this.modelType.set(type)
      this.testModel.set('')
      this.checked.set(null)
    }
  }

  private checkInput(): ProviderCredentialCheckInput {
    return { credentials: { ...this.credentials() }, validationTarget: this.validationTarget() }
  }

  async testCredentials() {
    if (!this.canTest()) return
    const input = this.checkInput()
    this.testing.set(true)
    this.error.set('')
    this.checked.set(null)
    try {
      const result = await firstValueFrom(this.#service.checkCredentials(this.provider().provider, input))
      if (!this.#destroyRef.destroyed && isEqual(input, this.checkInput())) this.checked.set({ input, result })
    } catch (error) {
      if (!this.#destroyRef.destroyed && isEqual(input, this.checkInput())) this.error.set(getErrorMessage(error))
    } finally {
      if (!this.#destroyRef.destroyed) this.testing.set(false)
    }
  }

  cancel() {
    this.#dialogRef?.close()
  }

  async apply() {
    if (
      (!this.modelScopedCredentials() && !this.validationResult()) ||
      !this.connectionName().trim() ||
      this.loading() ||
      this.testing()
    )
      return
    const input = this.checkInput()
    this.loading.set(true)
    this.error.set('')
    try {
      const provider = await firstValueFrom(
        this.#service.saveCredentials(this.providerId(), {
          ...(this.modelScopedCredentials() ? {} : input),
          copilotId: this.copilot()?.id,
          ...(!this.providerId() &&
          !this.copilot()?.id &&
          (this.inline() || (this.data().canShare && this.shareWithOrganization()))
            ? { visibility: 'organization' }
            : {}),
          connectionName: this.connectionName().trim(),
          providerName: this.provider().provider
        })
      )
      if (this.#destroyRef.destroyed) return
      this.savedCredentials.set({ ...this.credentials() })
      this.savedName.set(this.connectionName().trim())
      this.#toastr.success(this.providerId() ? 'XP.Messages.UpdatedSuccessfully' : 'XP.Messages.CreatedSuccessfully')
      this.saved.emit(provider)
      if (!this.inline()) this.#dialogRef?.close(provider)
    } catch (error) {
      if (this.#destroyRef.destroyed) return
      this.checked.set(null)
      this.error.set(getErrorMessage(error))
      this.#toastr.error(getErrorMessage(error))
    } finally {
      if (!this.#destroyRef.destroyed) this.loading.set(false)
    }
  }
}
