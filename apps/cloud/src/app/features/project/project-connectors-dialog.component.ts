import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { Component, DestroyRef, computed, inject, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import type {
  ConnectorAuthorizationMode,
  ConnectorBinding,
  ConnectorStrategyDefinition
} from '@xpert-ai/plugin-sdk/connector'
import {
  ZardIconComponent,
  XpI18nPipe,
  ZardBadgeComponent,
  ZardButtonComponent,
  ZardSelectImports,
  XpDialogFrameImports,
  XpDialogActionGroupDirective
} from '@xpert-ai/headless-ui'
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
import { getErrorMessage, ToastrService, XpertConnectorService } from '../../@core'

type ProjectConnectorsDialogData = {
  projectId: string
  canManage: boolean
}

@Component({
  standalone: true,
  selector: 'xp-project-connectors-dialog',
  imports: [
    ZardIconComponent,
    ...XpDialogFrameImports,
    XpDialogActionGroupDirective,
    ConnectorCredentialFieldsComponent,
    TranslateModule,
    XpI18nPipe,
    ZardBadgeComponent,
    ZardButtonComponent,
    ...ZardSelectImports
  ],
  template: `
    <section xpDialogLayout="wide" class="max-h-[84vh]">
      <header xpDialogHeader>
        <h2 xpDialogHeading>{{ 'XP.XProject.ProjectConnectors' | translate }}</h2>
        <p xpDialogDescription>{{ 'XP.XProject.ProjectConnectorsDescription' | translate }}</p>
        <button
          z-button
          zType="ghost"
          zSize="icon"
          xpDialogCloseButton
          type="button"
          [attr.aria-label]="'XP.XProject.Close' | translate"
          (click)="close()"
        >
          <z-icon zType="huge-close" aria-hidden="true" />
        </button>
      </header>

      <div xpDialogBody>
        @if (data.canManage) {
          <section class="space-y-3">
            <div>
              <h3 class="text-sm font-semibold text-text-primary">
                {{ 'XP.XProject.AddProjectConnector' | translate }}
              </h3>
              <p class="mt-1 text-xs text-text-secondary">
                {{ 'XP.XProject.AddProjectConnectorDescription' | translate }}
              </p>
            </div>
            <div xpDialogActionGroup="inline" class="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
              <z-select
                [zValue]="selectedProvider()"
                [zDisabled]="busy() || !availableDefinitions().length"
                [zPlaceholder]="'XP.XProject.SelectConnector' | translate"
                (zSelectionChange)="selectProvider($event)"
              >
                @for (definition of availableDefinitions(); track definition.provider) {
                  <z-select-item [zValue]="definition.provider">{{ definition.label | i18n }}</z-select-item>
                }
              </z-select>
              <button
                z-button
                zType="default"
                type="button"
                [zDisabled]="busy() || !selectedProvider()"
                (click)="createBinding()"
              >
                {{ 'XP.XProject.AddConnector' | translate }}
              </button>
            </div>
          </section>
        }

        <section class="space-y-3">
          @for (binding of bindings(); track binding.id) {
            @let definition = definitionFor(binding.provider);
            @let authMethods = definition ? authMethodsFor(definition) : [];
            @let authMethod = definition ? selectedAuthMethod(binding, definition) : null;
            <article class="space-y-3 rounded-xl border border-divider-subtle p-4">
              <div xpDialogActionGroup="inline" class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <div xpDialogActionGroup="inline" class="flex flex-wrap items-center gap-2">
                    <h3 class="truncate text-sm font-semibold text-text-primary">
                      {{ definition ? (definition.label | i18n) : binding.provider }}
                    </h3>
                    <z-badge zType="outline">{{ modeLabel(binding.authorizationMode) | translate }}</z-badge>
                    <z-badge [zType]="binding.status === 'active' ? 'default' : 'secondary'">
                      {{ connectorStatusLabel(binding.status) | translate }}
                    </z-badge>
                  </div>
                  <p class="mt-1 text-xs text-text-secondary">
                    {{ modeDescription(binding.authorizationMode) | translate }}
                  </p>
                  @if (accountSummary(binding); as account) {
                    @let accountLabel = 'Connected account: {{account}}';
                    <p class="mt-1 text-xs text-text-tertiary">
                      {{
                        'XP.Explore.Application.Connectors.ConnectedAccount'
                          | translate: { account, Default: accountLabel }
                      }}
                    </p>
                  }
                </div>
                @if (data.canManage) {
                  <button
                    z-button
                    zType="ghost"
                    zSize="icon"
                    type="button"
                    [attr.aria-label]="'XP.ACTIONS.Delete' | translate"
                    [zDisabled]="busy()"
                    (click)="deleteBinding(binding)"
                  >
                    <z-icon
                      zType="huge-trash"
                      class="inline-flex size-[1em] text-[length:inherit] text-text-destructive"
                      aria-hidden="true"
                    />
                  </button>
                }
              </div>

              @if (definition && canConnect(binding)) {
                <xp-connector-credential-fields
                  [form]="formFor(binding, definition)"
                  [authMethods]="authMethods"
                  [method]="authMethod"
                  [preserveSecrets]="
                    binding.status === 'active' &&
                    authMethod?.type === 'api_key' &&
                    authMethod?.id === binding.authMethodId
                  "
                  (methodChange)="selectAuthMethod(binding, definition, $event)"
                />
                <div xpDialogActionGroup="inline" class="flex flex-wrap items-center gap-2">
                  <button
                    z-button
                    zType="default"
                    type="button"
                    [zDisabled]="busy() || (binding.authorizationMode === 'shared' && !data.canManage)"
                    (click)="connect(binding, definition)"
                  >
                    {{
                      (binding.status === 'active'
                        ? 'XP.XProject.RotateTeamCredential'
                        : 'XP.XProject.ConnectTeamAccount'
                      ) | translate
                    }}
                  </button>
                  @if (pendingAuthorizationUrls()[binding.id]; as authorizationUrl) {
                    <button z-button zType="ghost" type="button" (click)="openAuthorizationUrl(authorizationUrl)">
                      {{ 'XP.XProject.ContinueAuthorization' | translate }}
                    </button>
                  }
                </div>
              } @else if (binding.authorizationMode === 'shared' && !data.canManage) {
                <p class="text-xs text-text-tertiary">{{ 'XP.XProject.TeamConnectorManagedByManager' | translate }}</p>
              }
            </article>
          } @empty {
            <div
              class="rounded-xl border border-dashed border-divider-subtle p-8 text-center text-sm text-text-tertiary"
            >
              {{ 'XP.XProject.NoProjectConnectors' | translate }}
            </div>
          }
        </section>
      </div>

      <footer xpDialogFooter>
        <button z-button zType="outline" type="button" (click)="close()">{{ 'XP.XProject.Done' | translate }}</button>
      </footer>
    </section>
  `,
  host: { class: 'block w-full min-w-0' }
})
export class XpertProjectConnectorsDialogComponent {
  readonly #dialogRef = inject<DialogRef<void>>(DialogRef)
  readonly #connectorService = inject(XpertConnectorService)
  readonly #toastr = inject(ToastrService)
  readonly #destroyRef = inject(DestroyRef)
  readonly data = inject<ProjectConnectorsDialogData>(DIALOG_DATA)
  readonly definitions = signal<ConnectorStrategyDefinition[]>([])
  readonly bindings = signal<ConnectorBinding[]>([])
  readonly selectedProvider = signal('')
  readonly busy = signal(false)
  readonly pendingAuthorizationUrls = signal<Record<string, string>>({})
  readonly availableDefinitions = computed(() => {
    const providers = new Set(this.bindings().map((binding) => binding.provider))
    return this.definitions().filter((definition) => !providers.has(definition.provider))
  })
  readonly #forms = new Map<string, ConnectorCredentialForm>()
  readonly #pollTimers = new Map<string, ReturnType<typeof setTimeout>>()

  readonly #attempts = new Map<string, number>()
  #generation = 0
  #loadGeneration = 0
  #closed = false

  constructor() {
    this.#destroyRef.onDestroy(() => this.dispose())
    void this.load()
  }

  async load() {
    if (this.#closed) return
    const generation = ++this.#loadGeneration
    this.busy.set(true)
    try {
      const [definitions, bindings] = await Promise.all([
        firstValueFrom(this.#connectorService.scopedDefinitions('project', this.data.projectId)),
        firstValueFrom(this.#connectorService.listBindings('project', this.data.projectId))
      ])
      if (this.#closed || generation !== this.#loadGeneration) return
      for (const id of this.#attempts.keys()) {
        if (!bindings.some((binding) => binding.id === id)) this.clearAttempt(id)
      }
      this.definitions.set(definitions)
      this.bindings.set(bindings)
      this.#forms.clear()
      const selected = this.selectedProvider() || this.availableDefinitions()[0]?.provider || ''
      this.selectedProvider.set(selected)
    } catch (error) {
      if (!this.#closed && generation === this.#loadGeneration) this.#toastr.error(getErrorMessage(error))
    } finally {
      if (!this.#closed && generation === this.#loadGeneration) this.busy.set(false)
    }
  }

  selectProvider(value: string | number | Array<string | number>) {
    const next = normalizeConnectorSelection(value)
    if (next !== this.selectedProvider()) {
      this.clearAttempts()
      this.#forms.clear()
    }
    this.selectedProvider.set(next)
  }

  async createBinding() {
    const provider = this.selectedProvider()
    if (!provider || !this.data.canManage) return
    await this.runMutation(async () => {
      await firstValueFrom(
        this.#connectorService.createBinding({
          scope: { type: 'project', projectId: this.data.projectId },
          provider,
          authorizationMode: 'shared'
        })
      )
      this.selectedProvider.set('')
      await this.load()
    })
  }

  async deleteBinding(binding: ConnectorBinding) {
    if (this.#closed || !this.data.canManage) return
    this.clearAttempt(binding.id)
    ++this.#loadGeneration
    await this.runMutation(async () => {
      await firstValueFrom(this.#connectorService.deleteBinding(binding.id))
      if (this.#closed) return
      ++this.#loadGeneration
      this.clearAttempt(binding.id)
      this.bindings.update((items) => items.filter((item) => item.id !== binding.id))
    })
  }

  async connect(binding: ConnectorBinding, definition: ConnectorStrategyDefinition) {
    if (this.#closed || !this.canConnect(binding) || definition.unavailable) return
    const form = this.formFor(binding, definition)
    form.markAllAsTouched()
    if (form.invalid) return
    const authMethod = this.selectedAuthMethod(binding, definition)
    if (!authMethod) return

    const values = extractConnectorCredentialValues(form, authMethod)
    this.clearAttempts()
    const attempt = ++this.#generation
    this.#attempts.set(binding.id, attempt)
    const popup = authMethod.type === 'oauth2' ? window.open('', '_blank') : null
    await this.runMutation(
      async () => {
        const response = await firstValueFrom(
          this.#connectorService.connectBinding(binding.id, {
            authMethodId: authMethod.id,
            ...values
          })
        )
        if (this.#attempts.get(binding.id) !== attempt) {
          popup?.close()
          return
        }
        if (response.authorizationUrl) {
          this.pendingAuthorizationUrls.update((urls) => ({
            ...urls,
            [binding.id]: response.authorizationUrl as string
          }))
          if (popup) {
            popup.opener = null
            popup.location.href = response.authorizationUrl
            popup.focus()
          }
          this.scheduleAuthorizationPoll(binding.id, response.pollIntervalSeconds ?? 5, attempt)
        } else {
          popup?.close()
          this.clearAttempt(binding.id)
          await this.load()
        }
      },
      popup,
      () => this.#attempts.get(binding.id) === attempt
    )
  }

  readonly authMethodsFor = connectorAuthMethods
  readonly connectorStatusLabel = connectorStatusLabel

  formFor(binding: ConnectorBinding, definition: ConnectorStrategyDefinition) {
    let form = this.#forms.get(binding.id)
    if (!form) {
      const methods = this.authMethodsFor(definition)
      const method = methods.find((item) => item.id === binding.authMethodId) ?? methods[0]
      form = createConnectorCredentialForm(method, binding.status === 'active' && binding.authMethodId === method?.id)
      this.#forms.set(binding.id, form)
    }
    return form
  }

  selectedAuthMethod(binding: ConnectorBinding, definition: ConnectorStrategyDefinition) {
    const id = this.formFor(binding, definition).controls.authMethodId?.value
    return this.authMethodsFor(definition).find((method) => method.id === id) ?? null
  }

  selectAuthMethod(
    binding: ConnectorBinding,
    definition: ConnectorStrategyDefinition,
    value: string | number | Array<string | number>
  ) {
    const method = this.authMethodsFor(definition).find((item) => item.id === normalizeConnectorSelection(value))
    if (!method) return
    this.clearAttempts()
    const form = this.formFor(binding, definition)
    form.controls.authMethodId?.setValue(method.id)
    configureConnectorCredentialControls(
      form,
      method,
      binding.status === 'active' && binding.authMethodId === method.id
    )
  }

  accountSummary(binding: ConnectorBinding) {
    return connectorAccountSummary(binding.profile)
  }

  definitionFor(provider: string) {
    return this.definitions().find((definition) => definition.provider === provider) ?? null
  }

  canConnect(binding: ConnectorBinding) {
    return (
      this.data.canManage &&
      binding.authorizationMode === 'shared' &&
      !this.definitionFor(binding.provider)?.unavailable
    )
  }

  modeLabel(mode: ConnectorAuthorizationMode) {
    return mode === 'personal' ? 'XP.Xpert.ConnectorStatusDisconnected' : 'XP.XProject.TeamAuthorization'
  }

  modeDescription(mode: ConnectorAuthorizationMode) {
    return mode === 'personal' ? 'XP.Xpert.ConnectorWorkspaceMigration' : 'XP.XProject.TeamAuthorizationDescription'
  }

  openAuthorizationUrl(url: string) {
    window.open(url, '_blank', 'noopener,noreferrer')
  }

  close() {
    this.dispose()
    this.#dialogRef.close()
  }

  private clearAttempt(id: string) {
    this.#attempts.delete(id)
    const timer = this.#pollTimers.get(id)
    if (timer !== undefined) clearTimeout(timer)
    this.#pollTimers.delete(id)
    this.#forms.delete(id)
    this.pendingAuthorizationUrls.update((urls) => {
      const next = { ...urls }
      delete next[id]
      return next
    })
  }

  private clearAttempts() {
    for (const id of this.#attempts.keys()) this.clearAttempt(id)
  }

  private dispose() {
    this.#closed = true
    this.clearAttempts()
    this.#forms.clear()
  }

  private scheduleAuthorizationPoll(bindingId: string, intervalSeconds: number, attempt: number) {
    const current = this.#pollTimers.get(bindingId)
    if (current) clearTimeout(current)
    this.#pollTimers.set(
      bindingId,
      setTimeout(
        () => void this.pollAuthorization(bindingId, intervalSeconds, attempt),
        Math.max(2_000, intervalSeconds * 1_000)
      )
    )
  }

  private async pollAuthorization(bindingId: string, intervalSeconds: number, attempt: number) {
    if (this.#attempts.get(bindingId) !== attempt) return
    try {
      const response = await firstValueFrom(this.#connectorService.bindingAuthorizationStatus(bindingId))
      if (this.#attempts.get(bindingId) !== attempt) return
      if (response.connector.status === 'pending') {
        if (response.authorizationUrl) {
          this.pendingAuthorizationUrls.update((urls) => ({
            ...urls,
            [bindingId]: response.authorizationUrl as string
          }))
        }
        this.scheduleAuthorizationPoll(bindingId, response.pollIntervalSeconds ?? intervalSeconds, attempt)
      } else {
        this.clearAttempt(bindingId)
        await this.load()
      }
    } catch (error) {
      if (this.#attempts.get(bindingId) !== attempt) return
      this.clearAttempt(bindingId)
      this.#toastr.error(getErrorMessage(error))
    }
  }

  private async runMutation(operation: () => Promise<void>, popup?: Window | null, current = () => !this.#closed) {
    this.busy.set(true)
    try {
      await operation()
    } catch (error) {
      popup?.close()
      if (current()) this.#toastr.error(getErrorMessage(error))
    } finally {
      this.busy.set(false)
    }
  }
}
