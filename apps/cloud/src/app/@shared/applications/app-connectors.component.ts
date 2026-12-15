import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  inject,
  input,
  model,
  output,
  signal
} from '@angular/core'
import { FormControl, FormRecord, ReactiveFormsModule, Validators } from '@angular/forms'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import type { PluginApplicationConnectorRequirement, PluginApplicationSetupInput } from '@xpert-ai/contracts'
import {
  getConnectorAuthMethods,
  type ConnectorAuthMethodDefinition,
  type ConnectorCredentialFormDefinition,
  type ConnectorStrategyDefinition
} from '@xpert-ai/plugin-sdk/connector'
import {
  XpI18nPipe,
  ZardBadgeComponent,
  ZardButtonComponent,
  ZardFormImports,
  ZardIconComponent,
  ZardInputDirective,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { getErrorMessage, injectToastr, PluginApplicationService, XpertConnectorService } from '@cloud/app/@core'

@Component({
  standalone: true,
  selector: 'xp-application-connectors',
  imports: [
    ReactiveFormsModule,
    TranslateModule,
    XpI18nPipe,
    ZardBadgeComponent,
    ZardButtonComponent,
    ZardIconComponent,
    ZardInputDirective,
    ...ZardFormImports,
    ...ZardSelectImports
  ],
  templateUrl: './app-connectors.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ApplicationConnectorsComponent {
  readonly #applications = inject(PluginApplicationService)
  readonly #connectors = inject(XpertConnectorService)
  readonly #toastr = injectToastr()
  readonly #translate = inject(TranslateService)
  readonly #destroyRef = inject(DestroyRef)

  readonly application = input.required<PluginApplicationSetupInput>()
  readonly requirements = input<PluginApplicationConnectorRequirement[]>([])
  readonly workspaceId = input<string | null | undefined>(null)
  readonly canManage = input(false)
  readonly disabled = input(false)
  readonly surface = input<'dialog' | 'page'>('dialog')
  readonly configuring = model(false)
  readonly refresh = output<void>()

  readonly editingKey = signal<string | null>(null)
  readonly activeWorkspaceId = signal<string | null>(null)
  readonly activeDefinition = signal<ConnectorStrategyDefinition | null>(null)
  readonly activeForm = signal<FormRecord<FormControl<string>> | null>(null)
  readonly pendingAuthorizationUrl = signal<string | null>(null)
  readonly busyKey = signal<string | null>(null)

  #pollTimer: ReturnType<typeof setTimeout> | null = null

  #attempt = 0
  readonly #target = signal<{
    application: PluginApplicationSetupInput
    requirement: PluginApplicationConnectorRequirement
    workspaceId: string | null | undefined
  } | null>(null)

  constructor() {
    effect(() => {
      if (this.#target() && !this.matchesEditorTarget()) this.cancelEditor()
    })
    this.#destroyRef.onDestroy(() => this.cancelEditor())
  }

  private matchesEditorTarget() {
    const target = this.#target()
    if (!target || this.disabled() || !this.canManage()) return false
    const app = this.application()
    const current = this.requirements().find(({ key }) => key === target.requirement.key)
    return (
      app.pluginName === target.application.pluginName &&
      app.appName === target.application.appName &&
      app.installationScope === target.application.installationScope &&
      this.workspaceId() === target.workspaceId &&
      current?.providerAvailable &&
      current.provider === target.requirement.provider &&
      current.workspaceId === target.requirement.workspaceId &&
      current.bindingId === target.requirement.bindingId
    )
  }

  private isCurrentAttempt(attempt: number) {
    return attempt === this.#attempt && !this.#destroyRef.destroyed && this.matchesEditorTarget()
  }

  private invalidateAuthorization() {
    ++this.#attempt
    this.clearPollTimer()
    this.pendingAuthorizationUrl.set(null)
    this.configuring.set(false)
    this.busyKey.set(null)
  }

  accountSummary(requirement: PluginApplicationConnectorRequirement): string | null {
    const profile = requirement.profile
    if (!profile) return null
    for (const key of ['email', 'name', 'userId', 'openId'] as const) {
      const value = profile[key]
      if (typeof value === 'string' && value.trim()) {
        return value.trim()
      }
    }
    return null
  }

  statusBadgeType(status: PluginApplicationConnectorRequirement['status']) {
    if (status === 'active') return 'default'
    if (status === 'error' || status === 'expired') return 'destructive'
    return 'secondary'
  }

  statusLabel(status: PluginApplicationConnectorRequirement['status']) {
    switch (status) {
      case 'active':
        return 'XP.Xpert.ConnectorStatusConnected'
      case 'pending':
        return 'XP.Xpert.ConnectorStatusPending'
      case 'expired':
        return 'XP.Xpert.ConnectorStatusExpired'
      case 'error':
        return 'XP.Xpert.ConnectorStatusError'
      case 'disconnected':
        return 'XP.Xpert.ConnectorStatusDisconnected'
      default:
        return 'XP.Explore.Application.Connectors.NotConfigured'
    }
  }

  authMethodsFor(definition: ConnectorStrategyDefinition | null): ConnectorAuthMethodDefinition[] {
    return definition ? getConnectorAuthMethods(definition).filter((method) => !method.deprecated) : []
  }

  selectedAuthMethod(definition: ConnectorStrategyDefinition | null): ConnectorAuthMethodDefinition | null {
    const form = this.activeForm()
    const id = form?.controls.authMethodId?.value
    const methods = this.authMethodsFor(definition)
    return methods.find((item) => item.id === id) ?? methods[0] ?? null
  }

  credentialFieldsFor(method: ConnectorAuthMethodDefinition | null) {
    return this.credentialFormFor(method)?.fields ?? []
  }

  isSecretField(field: { type?: string; secret?: boolean }) {
    return field.type === 'password' || field.secret === true
  }

  async openEditor(requirement: PluginApplicationConnectorRequirement) {
    if (this.disabled() || this.configuring() || !this.canManage() || !requirement.providerAvailable) return
    this.cancelEditor()
    this.#target.set({
      application: this.applicationInput(),
      requirement: { ...requirement },
      workspaceId: this.workspaceId()
    })
    const attempt = this.#attempt
    this.configuring.set(true)
    this.busyKey.set(requirement.key)
    try {
      const targetWorkspaceId = await this.ensureWorkspaceId(requirement)
      if (!this.isCurrentAttempt(attempt)) return
      const definitions = await firstValueFrom(this.#connectors.definitions(targetWorkspaceId))
      if (!this.isCurrentAttempt(attempt)) return
      const definition = definitions.find((item) => item.provider === requirement.provider) ?? null
      if (!definition || definition.unavailable) {
        throw new Error(
          this.#translate.instant('XP.Explore.Application.Connectors.ProviderMissing', {
            provider: requirement.provider,
            Default: `Connector provider '${requirement.provider}' is not available.`
          })
        )
      }
      const methods = this.authMethodsFor(definition)
      const initialMethod = methods[0]
      const form = new FormRecord<FormControl<string>>({
        authMethodId: new FormControl(initialMethod?.id ?? '', { nonNullable: true, validators: [Validators.required] })
      })
      if (initialMethod) {
        this.configureCredentialControls(form, initialMethod, requirement.status === 'active')
      }
      this.activeWorkspaceId.set(targetWorkspaceId)
      this.activeDefinition.set(definition)
      this.activeForm.set(form)
      this.editingKey.set(requirement.key)
    } catch (error) {
      if (attempt === this.#attempt) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (attempt === this.#attempt) {
        this.configuring.set(false)
        this.busyKey.set(null)
      }
    }
  }

  selectAuthMethod(
    requirement: PluginApplicationConnectorRequirement,
    value: string | number | Array<string | number>
  ) {
    const selectedId = normalizeSelection(value)
    const definition = this.activeDefinition()
    const form = this.activeForm()
    if (!definition || !form) return
    const method = this.authMethodsFor(definition).find((item) => item.id === selectedId)
    if (!method) return
    this.invalidateAuthorization()
    form.controls.authMethodId?.setValue(method.id)
    this.configureCredentialControls(form, method, requirement.status === 'active')
  }

  cancelEditor() {
    this.invalidateAuthorization()
    this.#target.set(null)
    this.activeWorkspaceId.set(null)
    this.editingKey.set(null)
    this.activeDefinition.set(null)
    this.activeForm.set(null)
  }

  async submit(requirement: PluginApplicationConnectorRequirement) {
    const workspaceId = this.activeWorkspaceId()
    const definition = this.activeDefinition()
    const form = this.activeForm()
    const method = this.selectedAuthMethod(definition)
    if (!workspaceId || !definition || !form || !method || this.configuring()) return

    if (
      !this.matchesEditorTarget() ||
      this.editingKey() !== requirement.key ||
      definition.provider !== requirement.provider
    )
      return
    form.markAllAsTouched()
    if (form.invalid) return

    const values: Record<string, unknown> = {}
    for (const field of this.credentialFieldsFor(method)) {
      const value = form.controls[field.name]?.value
      if (value !== undefined && value !== '') {
        values[field.name] = value
      }
    }

    this.invalidateAuthorization()
    const attempt = this.#attempt
    const popup = method.type === 'oauth2' ? window.open('', '_blank') : null
    this.configuring.set(true)
    this.busyKey.set(requirement.key)
    try {
      const response = await firstValueFrom(
        this.#connectors.connect(workspaceId, requirement.provider, {
          authMethodId: method.id,
          ...(Object.keys(values).length ? { values } : {})
        })
      )
      if (!this.isCurrentAttempt(attempt)) {
        popup?.close()
        return
      }
      if (response.connector?.id) {
        await firstValueFrom(
          this.#applications.bindConnector({
            ...this.applicationInput(),
            key: requirement.key,
            bindingId: response.connector.id
          })
        )
      }
      if (!this.isCurrentAttempt(attempt)) {
        popup?.close()
        return
      }
      if (response.authorizationUrl) {
        this.pendingAuthorizationUrl.set(response.authorizationUrl)
        if (popup) {
          popup.opener = null
          popup.location.href = response.authorizationUrl
          popup.focus()
        }
        this.schedulePoll(workspaceId, response.connector.id, attempt, response.pollIntervalSeconds ?? 5)
      } else {
        popup?.close()
        this.cancelEditor()
        this.refresh.emit()
      }
    } catch (error) {
      popup?.close()
      if (attempt === this.#attempt) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (attempt === this.#attempt) {
        this.configuring.set(false)
        this.busyKey.set(null)
      }
    }
  }

  async disconnect(requirement: PluginApplicationConnectorRequirement) {
    const workspaceId = requirement.workspaceId ?? this.workspaceId()
    if (!workspaceId || !requirement.bindingId || this.disabled() || this.configuring() || !this.canManage()) return
    this.cancelEditor()
    const attempt = this.#attempt
    this.configuring.set(true)
    this.busyKey.set(requirement.key)
    try {
      await firstValueFrom(this.#connectors.disconnect(workspaceId, requirement.bindingId))
      if (attempt === this.#attempt) this.refresh.emit()
    } catch (error) {
      if (attempt === this.#attempt) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (attempt === this.#attempt) {
        this.configuring.set(false)
        this.busyKey.set(null)
      }
    }
  }

  openAuthorizationUrl(url: string) {
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  private async ensureWorkspaceId(requirement: PluginApplicationConnectorRequirement): Promise<string> {
    const existing = requirement.workspaceId ?? this.workspaceId()
    if (existing) return existing
    const prepared = await firstValueFrom(this.#applications.prepare(this.applicationInput()))
    if (!prepared.workspaceId) {
      throw new Error(this.#translate.instant('XP.Explore.Application.Toolsets.SetupChanged'))
    }
    return prepared.workspaceId
  }

  private applicationInput(): PluginApplicationSetupInput {
    const { pluginName, appName, installationScope } = this.application()
    return { pluginName, appName, ...(installationScope ? { installationScope } : {}) }
  }

  private credentialFormFor(
    method?: ConnectorAuthMethodDefinition | null
  ): ConnectorCredentialFormDefinition | undefined {
    if (!method) return undefined
    return method.type === 'oauth2' ? method.appCredentials : method.credentials
  }

  private configureCredentialControls(
    form: FormRecord<FormControl<string>>,
    method: ConnectorAuthMethodDefinition,
    isActiveBinding: boolean
  ) {
    for (const name of Object.keys(form.controls)) {
      if (name !== 'authMethodId') form.removeControl(name)
    }
    const definition = this.credentialFormFor(method)
    for (const field of definition?.fields ?? []) {
      const secret = this.isSecretField(field)
      // Never prefill secret controls with masked placeholders or defaults.
      const initialValue = secret
        ? ''
        : definition?.defaultValues?.[field.name] == null
          ? ''
          : String(definition.defaultValues[field.name])
      const requireInput = field.required && !(secret && isActiveBinding && method.type === 'api_key')
      form.addControl(
        field.name,
        new FormControl(initialValue, {
          nonNullable: true,
          validators: requireInput ? [Validators.required] : []
        })
      )
    }
  }

  private schedulePoll(workspaceId: string, connectorId: string, attempt: number, intervalSeconds: number) {
    this.clearPollTimer()
    this.#pollTimer = setTimeout(
      () => void this.pollAuthorization(workspaceId, connectorId, attempt, intervalSeconds),
      Math.max(2_000, intervalSeconds * 1_000)
    )
  }

  private async pollAuthorization(workspaceId: string, connectorId: string, attempt: number, intervalSeconds: number) {
    if (!this.isCurrentAttempt(attempt)) return
    try {
      const response = await firstValueFrom(this.#connectors.pollAuthorization(workspaceId, connectorId))
      if (!this.isCurrentAttempt(attempt)) return
      if (response.connector.status === 'pending') {
        if (response.authorizationUrl) {
          this.pendingAuthorizationUrl.set(response.authorizationUrl)
        }
        this.schedulePoll(workspaceId, connectorId, attempt, response.pollIntervalSeconds ?? intervalSeconds)
      } else {
        this.cancelEditor()
        this.refresh.emit()
      }
    } catch (error) {
      if (!this.isCurrentAttempt(attempt)) return
      this.cancelEditor()
      this.#toastr.error(getErrorMessage(error))
      this.refresh.emit()
    }
  }

  private clearPollTimer() {
    if (this.#pollTimer) {
      clearTimeout(this.#pollTimer)
      this.#pollTimer = null
    }
  }
}

function normalizeSelection(value: string | number | Array<string | number>) {
  const selected = Array.isArray(value) ? value[0] : value
  return selected == null ? '' : String(selected)
}
