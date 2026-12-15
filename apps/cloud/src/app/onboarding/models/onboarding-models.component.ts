import { Component, DestroyRef, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core'
import { ActivatedRoute, Router } from '@angular/router'
import { applicationSetupTarget } from '../../@core/routing/application-setup-target'
import { FormsModule } from '@angular/forms'
import { toSignal } from '@angular/core/rxjs-interop'
import { TranslateModule } from '@ngx-translate/core'
import {
  AiModelTypeEnum,
  DefaultModelRole,
  IAiProviderEntity,
  ICopilot,
  usesModelScopedCredentials
} from '@xpert-ai/contracts'
import { XpI18nPipe, ZardButtonComponent, ZardLoaderComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { CopilotServerService, getErrorMessage } from '../../@core'
import { OnboardingProgressService } from '../../@core/services/onboarding-progress.service'
import { CopilotConfigFormComponent } from '../../@shared/copilot/copilot-config-form/form.component'
import {
  CopilotAiProviderAuthComponent,
  ProviderAuthorizationDraft
} from '../../@shared/copilot/provider-authorization/authorization.component'
import { CopilotProviderComponent } from '../../@shared/copilot/copilot-provider/provider.component'
import { ProviderMarketplaceComponent } from '../../features/setting/copilot/basic/provider-marketplace.component'
import { PluginRuntimeRestartService } from '@cloud/app/@core/services/plugin-runtime-restart.service'
import { OnboardingHeaderComponent } from '@cloud/app/@shared/onboarding/onboarding-header.component'

@Component({
  standalone: true,
  selector: 'xp-onboarding-models',
  imports: [
    TranslateModule,
    FormsModule,
    OnboardingHeaderComponent,
    ...ZardSelectImports,
    XpI18nPipe,
    ZardButtonComponent,
    ZardLoaderComponent,
    CopilotConfigFormComponent,
    CopilotAiProviderAuthComponent,
    CopilotProviderComponent,
    ProviderMarketplaceComponent
  ],
  templateUrl: './onboarding-models.component.html',
  host: { class: 'flex min-h-0 w-full flex-1 flex-col items-center overflow-y-auto' }
})
export class OnboardingModelsComponent implements OnInit {
  readonly #server = inject(CopilotServerService)
  readonly #onboarding = inject(OnboardingProgressService)
  readonly #router = inject(Router)
  readonly #route = inject(ActivatedRoute)
  readonly #destroy = inject(DestroyRef)
  readonly #i18n = new XpI18nPipe()
  private refreshVersion = 0
  private readonly drafts = new Map<string, ProviderAuthorizationDraft>()
  readonly runtime = inject(PluginRuntimeRestartService)
  readonly marketplace = viewChild(ProviderMarketplaceComponent)
  readonly form = viewChild(CopilotConfigFormComponent)
  readonly authorization = viewChild(CopilotAiProviderAuthComponent)
  readonly copilot = toSignal(this.#server.getDefaultModelSetup(DefaultModelRole.Primary), { initialValue: null })
  readonly providers = signal<IAiProviderEntity[]>([])
  readonly connections = signal<ICopilot[]>([])
  readonly selectedProviderName = signal<string | null>(null)
  readonly selectedConnectionId = signal<string | null>(null)
  readonly pendingPluginName = signal<string | null>(null)
  readonly selectedProvider = computed(() =>
    this.providers().find((item) => item.provider === this.selectedProviderName())
  )
  readonly providerConnections = computed(() =>
    this.connections().filter((item) => item.modelProvider?.providerName === this.selectedProviderName())
  )
  readonly selectedConnection = computed(
    () =>
      this.providerConnections().find((item) => item.id === this.selectedConnectionId()) ??
      this.providerConnections().find((item) => item.id === this.copilot()?.copilotModel?.copilotId) ??
      this.providerConnections()[0]
  )
  readonly modelConnection = computed(() => {
    const connection = this.selectedConnection()
    if (!connection) return null
    const model = this.copilot()?.copilotModel
    return { ...connection, copilotModel: model?.copilotId === connection.id ? model : null }
  })
  readonly authorizationPanels = computed(() => {
    const provider = this.selectedProvider()
    if (!provider) return []
    const existing = this.selectedConnection()
    const setup = this.copilot()
    const connection =
      existing ?? (!setup?.modelProvider ? { ...setup, name: this.#i18n.transform(provider.label) } : undefined)
    return [
      {
        key: provider.provider + ':' + (existing?.id ?? 'new'),
        data: { provider, copilot: connection, providerId: existing?.modelProvider?.id }
      }
    ]
  })
  readonly activePluginNames = computed(() =>
    this.providers().flatMap((provider) => (provider.plugin ? [provider.plugin.name] : []))
  )
  readonly modelScoped = computed(
    () => !!this.selectedProvider() && usesModelScopedCredentials(this.selectedProvider())
  )
  readonly loading = signal(true)
  readonly saving = signal(false)
  readonly error = signal('')
  readonly busy = computed(() => this.saving() || !!this.authorization()?.busy())

  constructor() {
    effect(() => {
      if (this.runtime.completedRevision()) untracked(() => void this.refreshAll())
    })
  }

  async ngOnInit() {
    try {
      await firstValueFrom(this.#server.prepareDefaultModelSetup(DefaultModelRole.Primary))
      this.#server.refresh()
      await this.refreshProviders()
    } catch (error) {
      this.error.set(getErrorMessage(error))
    } finally {
      this.loading.set(false)
    }
  }

  async refreshProviders() {
    const version = ++this.refreshVersion
    this.loading.set(true)
    this.error.set('')
    try {
      const [providers, connections] = await Promise.all([
        this.#server.refreshAiProviders(),
        firstValueFrom(this.#server.getAllInOrg())
      ])
      if (this.#destroy.destroyed || version !== this.refreshVersion) return
      const available = providers.filter(
        (provider) => !provider.not_implemented && provider.supported_model_types?.includes(AiModelTypeEnum.LLM)
      )
      this.providers.set(available)
      this.connections.set(connections.items)
      const installed = available.find((provider) => provider.plugin?.name === this.pendingPluginName())
      if (installed && !this.authorization()?.dirty()) {
        this.selectProvider(installed)
        this.pendingPluginName.set(null)
      } else if (!available.some((provider) => provider.provider === this.selectedProviderName())) {
        const restored = available.find((provider) => provider.provider === this.copilot()?.modelProvider?.providerName)
        if (restored ?? available[0]) this.selectProvider(restored ?? available[0])
        else this.selectedProviderName.set(null)
      }
    } catch (error) {
      if (version === this.refreshVersion) this.error.set(getErrorMessage(error))
    } finally {
      if (version === this.refreshVersion) this.loading.set(false)
    }
  }

  async refreshAll() {
    if (this.busy()) return
    if (!this.copilot()) await this.ngOnInit()
    else {
      this.#server.refresh()
      await this.refreshProviders()
    }
    await this.marketplace()?.load()
  }

  providerState(provider: IAiProviderEntity) {
    const connections = this.connections().filter((item) => item.modelProvider?.providerName === provider.provider)
    if (!connections.length) return 'XP.Onboarding.NeedsAuthorization'
    if (connections.every((item) => item.modelProvider?.isValid === false))
      return 'XP.Copilot.Management.ConnectionError'
    return usesModelScopedCredentials(provider) ? 'XP.Onboarding.ConnectionSaved' : 'XP.Onboarding.AuthorizationSaved'
  }

  private rememberDraft() {
    const panel = this.authorizationPanels()[0]
    const auth = this.authorization()
    if (panel && auth?.dirty())
      this.drafts.set(panel.key, { credentials: { ...auth.credentials() }, connectionName: auth.connectionName() })
  }

  draftFor(key: string) {
    return this.drafts.get(key)
  }

  selectProvider(provider: IAiProviderEntity) {
    if (this.busy() || this.selectedProviderName() === provider.provider) return
    this.rememberDraft()
    this.selectedProviderName.set(provider.provider)
    this.selectedConnectionId.set(null)
  }

  selectConnection(id: string) {
    if (this.busy()) return
    this.rememberDraft()
    this.selectedConnectionId.set(id)
  }

  async providerInstalled(name: string) {
    this.pendingPluginName.set(name)
    await this.refreshProviders()
  }

  async authorizationSaved() {
    const key = this.authorizationPanels()[0]?.key
    if (key) this.drafts.delete(key)
    this.#server.refresh()
    await this.refreshProviders()
  }

  blockingReason() {
    if (this.loading()) return 'XP.Onboarding.LoadingProviders'
    if (!this.providers().length) return 'XP.Onboarding.InstallFirst'
    if (!this.selectedConnection() || this.authorization()?.dirty()) return 'XP.Onboarding.SaveAuthorizationFirst'
    if (!this.form()?.hasSelectedModel()) return 'XP.Onboarding.ChooseDefaultFirst'
    if (!this.form()?.canSubmit(true)) return 'XP.Onboarding.ModelNotReady'
    return null
  }

  async continue() {
    if (this.busy() || this.blockingReason()) return
    this.saving.set(true)
    this.error.set('')
    try {
      const form = this.form()
      if (form?.canSubmit() && !(await form.submit())) return
      await this.#onboarding.completeModel()
      const returnUrl = applicationSetupTarget(this.#route.snapshot.queryParamMap.get('returnUrl'))
      await this.#router.navigate(['/onboarding/apps'], { queryParams: returnUrl ? { returnUrl } : undefined })
    } catch (error) {
      this.error.set(getErrorMessage(error))
    } finally {
      this.saving.set(false)
    }
  }
}
