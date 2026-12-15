import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { PluginMarketplaceItem, PluginMarketplaceResponse } from '@xpert-ai/contracts'
import {
  ZardIconComponent,
  XpI18nPipe,
  ZardButtonComponent,
  ZardInputDirective,
  ZardLoaderComponent
} from '@xpert-ai/headless-ui'
import { lastValueFrom } from 'rxjs'
import { getErrorMessage } from '../../../../@core'
import { injectActiveScope, PluginAPIService } from '../../../../@core/state'
import { SettingsPluginComponent } from '../../plugins/plugin/plugin.component'
import {
  PLUGIN_MARKETPLACE_TARGET_APP,
  resolvePluginMarketplaceGrouping
} from '../../plugins/marketplace/plugin-marketplace-categories'
import { normalizeMarketplacePlugin } from '../../plugins/marketplace/plugin-marketplace-normalize'

@Component({
  standalone: true,
  selector: 'xp-provider-marketplace',
  imports: [
    ZardIconComponent,
    FormsModule,
    XpI18nPipe,
    RouterLink,
    TranslateModule,
    ZardButtonComponent,
    ZardInputDirective,
    ZardLoaderComponent,
    SettingsPluginComponent
  ],
  templateUrl: './provider-marketplace.component.html',
  host: { class: 'block mt-8 border-t border-border pt-6' }
})
export class ProviderMarketplaceComponent {
  readonly #api = inject(PluginAPIService)
  readonly #scope = injectActiveScope()
  readonly #destroyRef = inject(DestroyRef)
  readonly #i18n = new XpI18nPipe()
  readonly providersChanged = output<void>()
  readonly onboarding = input(false)
  readonly compact = input(false)
  readonly providerInstalled = output<string>()
  readonly expanded = signal(false)
  readonly activePluginNames = input<string[]>([])
  readonly pendingProviders = computed(() =>
    this.onboarding()
      ? (this.manifest()?.items ?? [])
          .filter(
            (item) => item.installed && this.isModelProvider(item) && !this.activePluginNames().includes(item.name)
          )
          .map(normalizeMarketplacePlugin)
      : []
  )
  readonly manifest = signal<PluginMarketplaceResponse | null>(null)
  readonly loading = signal(true)
  readonly error = signal('')
  readonly search = signal('')
  readonly available = computed(() =>
    (this.manifest()?.items ?? [])
      .filter((item) => !item.installed && !item.deprecated && this.isModelProvider(item))
      .map(normalizeMarketplacePlugin)
  )
  readonly filtered = computed(() => {
    const query = this.search().trim().toLowerCase()
    return this.available().filter(
      (plugin) =>
        !query ||
        [
          plugin.name,
          this.#i18n.transform(plugin.displayName),
          this.#i18n.transform(plugin.description),
          plugin.author.name
        ]
          .join(' ')
          .toLowerCase()
          .includes(query)
    )
  })
  readonly reload = () => void this.load()
  readonly visibleProviders = computed(() =>
    this.compact() && !this.expanded() && !this.search() ? this.filtered().slice(0, 5) : this.filtered()
  )
  readonly refreshProviders = () => this.providersChanged.emit()
  private request = 0

  constructor() {
    effect(() => {
      this.#scope()
      untracked(() => void this.load())
    })
  }

  private isModelProvider(item: PluginMarketplaceItem) {
    const type = resolvePluginMarketplaceGrouping(item).subcategory
    return (
      item.category === 'model' ||
      type === 'model' ||
      (!this.onboarding() && (item.category === 'vlm' || type === 'vlm'))
    )
  }

  async load() {
    const request = ++this.request
    this.loading.set(true)
    this.error.set('')
    this.manifest.set(null)
    try {
      // The marketplace cache can emit a snapshot followed by fresh scoped data.
      const manifest = await lastValueFrom(
        this.#api.getMarketplace({ targetApp: PLUGIN_MARKETPLACE_TARGET_APP, view: 'summary' })
      )
      if (this.#destroyRef.destroyed || request !== this.request) return
      this.manifest.set(manifest)
    } catch (error) {
      if (!this.#destroyRef.destroyed && request === this.request) this.error.set(getErrorMessage(error))
    } finally {
      if (!this.#destroyRef.destroyed && request === this.request) this.loading.set(false)
    }
  }
}
