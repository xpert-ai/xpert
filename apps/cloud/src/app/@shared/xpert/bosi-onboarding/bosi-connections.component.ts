import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal
} from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { ZardButtonComponent, ZardSwitchComponent } from '@xpert-ai/headless-ui'
import type { BosiOnboardingCatalog, BosiOnboardingItem } from '@xpert-ai/contracts'
import { BosiService } from '@cloud/app/@core/services/bosi.service'
import { getErrorMessage } from '@cloud/app/@core'
import { injectBosiConnectorConnect } from '@cloud/app/features/assistant/bosi-connector-connect.runtime'

@Component({
  selector: 'xp-bosi-connections',
  standalone: true,
  imports: [TranslateModule, ZardButtonComponent, ZardSwitchComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="space-y-5">
      <p class="text-sm text-text-secondary">{{ 'XP.BosiSetup.ServicesHint' | translate }}</p>
      @if (busy()) {
        <p role="status">{{ 'XP.COMMON.Loading' | translate }}</p>
      }
      @for (item of catalog()?.items; track item.kind + item.id) {
        <div class="flex items-start gap-4 border-b border-components-panel-border py-4">
          <div class="min-w-0 flex-1">
            <h3 class="font-medium">{{ item.name }}</h3>
            <p class="mt-1 text-sm text-text-secondary">{{ item.description }}</p>
            <p class="mt-1 text-sm text-text-tertiary">
              {{ item.reason || ('XP.BosiSetup.ServiceStatus.' + item.status | translate) }}
            </p>
          </div>
          @if (item.canConnect) {
            <button z-button zType="outline" [zDisabled]="busy()" (click)="connect(item)">
              {{ 'XP.BosiSetup.Connect' | translate }}
            </button>
          }
          @if (item.canSelect) {
            <z-switch
              [checked]="item.selected"
              [disabled]="busy()"
              [attr.aria-label]="item.name"
              (change)="choose(item, $event.checked)"
              ><span class="sr-only">{{ item.name }}</span></z-switch
            >
          }
        </div>
      }
      @if (error()) {
        <p role="alert" class="text-sm text-text-destructive">{{ error() }}</p>
      }
      <div class="flex flex-wrap gap-3">
        <button z-button zType="outline" [zDisabled]="busy()" (click)="load()">
          {{ 'XP.ACTIONS.Refresh' | translate }}
        </button>
        <button z-button [zDisabled]="busy()" (click)="continued.emit()">{{ 'XP.ACTIONS.Next' | translate }}</button>
        <button z-button zType="ghost" [zDisabled]="busy()" (click)="continued.emit()">
          {{ 'XP.BosiSetup.Later' | translate }}
        </button>
      </div>
    </div>
  `
})
export class BosiConnectionsComponent {
  readonly scope = input.required<string>()
  readonly continued = output<void>()
  readonly empty = output<void>()
  private readonly api = inject(BosiService)
  private readonly destroy = inject(DestroyRef)
  readonly catalog = signal<BosiOnboardingCatalog | null>(null)
  readonly busy = signal(false)
  readonly error = signal('')
  private readonly workspaceId = computed(() => this.catalog()?.workspace.id ?? null)
  private readonly connection = injectBosiConnectorConnect(this.workspaceId, this.scope)
  private revision = 0
  constructor() {
    effect(() => {
      this.scope()
      void this.load()
    })
    this.destroy.onDestroy(() => this.revision++)
  }
  async load() {
    const revision = ++this.revision
    this.busy.set(true)
    this.error.set('')
    try {
      const catalog = await this.api.catalog()
      if (revision !== this.revision || this.destroy.destroyed) return
      this.catalog.set(catalog)
      if (!catalog.items.some((item) => item.canSelect || item.canConnect)) this.empty.emit()
    } catch (error) {
      if (revision === this.revision) this.error.set(getErrorMessage(error))
    } finally {
      if (revision === this.revision) this.busy.set(false)
    }
  }
  async choose(item: BosiOnboardingItem, selected: boolean) {
    if (this.busy() || !item.canSelect || !this.catalog()) return
    const revision = ++this.revision
    this.busy.set(true)
    this.error.set('')
    try {
      const catalog = await this.api.choose({
        revision: this.catalog().revision,
        kind: item.kind,
        id: item.id,
        selected
      })
      if (revision === this.revision && !this.destroy.destroyed) this.catalog.set(catalog)
    } catch (error) {
      if (revision === this.revision) this.error.set(getErrorMessage(error))
    } finally {
      if (revision === this.revision) this.busy.set(false)
    }
  }
  async connect(item: BosiOnboardingItem) {
    if (this.busy() || !item.canConnect) return
    const revision = ++this.revision
    this.busy.set(true)
    this.error.set('')
    try {
      const target = await this.api.connect(item.id)
      if (revision !== this.revision || this.destroy.destroyed) return
      await this.connection(target)
      if (revision === this.revision && !this.destroy.destroyed) await this.load()
    } catch (error) {
      if (revision === this.revision) this.error.set(getErrorMessage(error))
    } finally {
      if (revision === this.revision) this.busy.set(false)
    }
  }
}
