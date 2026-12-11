import { IntegrationUsage } from '@xpert-ai/contracts'
import { Component, computed, effect, inject, input, model } from '@angular/core'
import { toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { injectIntegrationAPI } from '@cloud/app/@core'
import { ZardIconComponent, XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { NgxControlValueAccessor } from 'ngxtension/control-value-accessor'
import { derivedAsync } from 'ngxtension/derived-async'
import { map } from 'rxjs/operators'
import { IIntegration, IntegrationFeatureEnum, TSelectOption } from '../../../@core/types'
import { IconComponent } from '../../avatar'
import { XpSelectComponent } from '../../common'

@Component({
  standalone: true,
  imports: [ZardIconComponent, FormsModule, TranslateModule, XpSelectComponent, IconComponent, XpI18nPipe],
  selector: 'xp-integration-select',
  templateUrl: 'select.component.html',
  styleUrls: ['select.component.scss'],
  hostDirectives: [NgxControlValueAccessor]
})
export class IntegrationSelectComponent {
  protected cva = inject<NgxControlValueAccessor<string | null>>(NgxControlValueAccessor)

  readonly integrationAPI = injectIntegrationAPI()

  // Inputs
  readonly integrationList = model<IIntegration[]>()
  readonly usage = input<IntegrationUsage>('invoke')
  readonly provider = input<string | null>(null)
  readonly placeholder = input<string | null>(null)
  readonly features = input<IntegrationFeatureEnum[] | null>(null)
  readonly enterpriseH5Platform = input<string | null>(null)

  // States
  readonly #providers = toSignal(this.integrationAPI.getProviders(), { initialValue: [] })
  readonly selectOptions = computed(() => {
    const items: TSelectOption<string>[] =
      this.integrations()?.map((integration) => {
        const provider = this.#providers().find((p) => p.name === integration.provider)
        return {
          value: integration.id,
          label: integration.name || provider?.label,
          description: integration.description || provider?.description,
          _icon: provider?.icon,
          scopeLevel: integration.organizationId ? 'organization' : 'tenant'
        }
      }) ?? []
    // Make sure the current value is in the list, otherwise the listbox will broken
    if (this.integrationId() && !this.integrations()?.some((_) => _.id === this.integrationId())) {
      items.push({
        value: this.integrationId(),
        label: this.integrationId(),
        disabled: true
      })
    }
    return items
  })

  readonly integrationId = this.cva.value$

  readonly integrations = derivedAsync(() => {
    const providers = this.#providers()
    return this.integrationAPI
      .available({
        provider: this.provider() ?? undefined,
        features: this.features() ?? undefined,
        usage: this.usage()
      })
      .pipe(
        map((items) => {
          const enterpriseH5Platform = this.enterpriseH5Platform()
          return items.filter((item) => {
            if (enterpriseH5Platform) {
              const provider = providers.find((candidate) => candidate.name === item.provider)
              return provider?.enterpriseH5?.platform === enterpriseH5Platform
            }
            return true
          })
        })
      )
  })

  readonly integration = computed(() => {
    return this.integrations()?.find((integration) => integration.id === this.integrationId())
  })
  readonly integrationProvider = computed(() => {
    return this.#providers().find((provider) => provider.name === this.integration()?.provider)
  })

  constructor() {
    effect(() => {
      if (this.integrations()) {
        this.integrationList.set(this.integrations())
      }
    })
  }

  openIntegrations() {
    window.open(`/settings/integration/create${this.provider() ? `?provider=${this.provider()}` : ''}`, '_blank')
  }
}
