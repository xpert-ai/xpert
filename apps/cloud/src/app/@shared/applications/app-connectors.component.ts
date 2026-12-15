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
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import type { PluginApplicationConnectorRequirement, PluginApplicationSetupInput } from '@xpert-ai/contracts'
import type { ConnectorAuthMethodDefinition, ConnectorStrategyDefinition } from '@xpert-ai/plugin-sdk/connector'
import { XpI18nPipe, ZardBadgeComponent, ZardButtonComponent, ZardIconComponent } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { ConnectorCredentialFieldsComponent } from '@cloud/app/@shared/connectors/connector-credential-fields.component'
import {
  type ConnectorCredentialForm,
  configureConnectorCredentialControls,
  connectorAccountSummary,
  connectorAuthMethods,
  connectorStatusLabel,
  createConnectorCredentialForm,
  extractConnectorCredentialValues,
  normalizeConnectorSelection
} from '@cloud/app/@shared/connectors/connector-credential-form.util'
import { getErrorMessage, injectToastr, PluginApplicationService, XpertConnectorService } from '@cloud/app/@core'

@Component({
  standalone: true,
  selector: 'xp-application-connectors',
  imports: [
    ConnectorCredentialFieldsComponent,
    TranslateModule,
    XpI18nPipe,
    ZardBadgeComponent,
    ZardButtonComponent,
    ZardIconComponent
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
  readonly activeForm = signal<ConnectorCredentialForm | null>(null)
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

  readonly authMethodsFor = connectorAuthMethods
  readonly statusLabel = connectorStatusLabel

  accountSummary(requirement: PluginApplicationConnectorRequirement) {
    return connectorAccountSummary(requirement.profile)
  }

  statusBadgeType(status: PluginApplicationConnectorRequirement['status']) {
    if (status === 'active') return 'default'
    if (status === 'error' || status === 'expired') return 'destructive'
    return 'secondary'
  }

  selectedAuthMethod(definition: ConnectorStrategyDefinition | null): ConnectorAuthMethodDefinition | null {
    const form = this.activeForm()
    const id = form?.controls.authMethodId?.value
    const methods = this.authMethodsFor(definition)
    return methods.find((item) => item.id === id) ?? methods[0] ?? null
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
      const form = createConnectorCredentialForm(this.authMethodsFor(definition)[0], requirement.status === 'active')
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
    const selectedId = normalizeConnectorSelection(value)
    const definition = this.activeDefinition()
    const form = this.activeForm()
    if (!definition || !form) return
    const method = this.authMethodsFor(definition).find((item) => item.id === selectedId)
    if (!method) return
    this.invalidateAuthorization()
    form.controls.authMethodId?.setValue(method.id)
    configureConnectorCredentialControls(form, method, requirement.status === 'active')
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

    const values = extractConnectorCredentialValues(form, method)
    this.invalidateAuthorization()
    const attempt = this.#attempt
    const popup = method.type === 'oauth2' ? window.open('', '_blank') : null
    this.configuring.set(true)
    this.busyKey.set(requirement.key)
    try {
      const response = await firstValueFrom(
        this.#connectors.connect(workspaceId, requirement.provider, {
          authMethodId: method.id,
          ...values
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
