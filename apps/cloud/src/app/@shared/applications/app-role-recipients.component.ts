import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import type { PluginApplicationSetupInput } from '@xpert-ai/contracts'
import { ZardButtonComponent, ZardTagSelectComponent } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { getErrorMessage, PluginApplicationService } from '@cloud/app/@core'
import type { RoleRecipient, SharingTarget } from '@cloud/app/@core/services/plugin-application.service'

@Component({
  standalone: true,
  selector: 'xp-app-role-recipients',
  imports: [TranslateModule, ZardTagSelectComponent, ZardButtonComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <label class="block text-xs text-muted-foreground">
      {{ (target() === 'users' ? 'XP.Explore.Application.AssistantRoles.People' : 'XP.Sharing.Groups') | translate }}
      <z-tag-select
        class="mt-1 w-full"
        mode="multiple"
        [enableSuggestions]="true"
        [checkable]="true"
        [searchable]="false"
        [allowCreate]="false"
        [zDisabled]="disabled()"
        [options]="options()"
        [placeholder]="(target() === 'users' ? 'XP.Sharing.SearchMembers' : 'XP.Sharing.SearchGroups') | translate"
        [value]="ids()"
        [displayWith]="display"
        (focusin)="start()"
        (zSearchTermChange)="search($event)"
        (valueChange)="select($event)"
      />
    </label>
    @if (loading()) {
      <span role="status" class="text-xs text-muted-foreground">{{ 'XP.Sharing.Loading' | translate }}</span>
    } @else if (error()) {
      <span role="alert" class="text-xs text-destructive">{{ error() }}</span>
      <button z-button zType="link" type="button" [zDisabled]="disabled()" (click)="load()">
        {{ 'XP.Sharing.Retry' | translate }}
      </button>
    } @else if (total() > options().length) {
      <button z-button zType="link" type="button" [zDisabled]="disabled()" (click)="load(true)">
        {{ 'XP.Sharing.More' | translate }}
      </button>
    } @else if (total() === 0 && query) {
      <span role="status" class="text-xs text-muted-foreground">
        {{ 'XP.Explore.Application.AssistantRoles.NoMatches' | translate }}
      </span>
    }
  `
})
export class AppRoleRecipientsComponent {
  readonly #applications = inject(PluginApplicationService)
  readonly app = input.required<PluginApplicationSetupInput>()
  readonly target = input.required<SharingTarget>()
  readonly value = input.required<RoleRecipient[]>()
  readonly disabled = input(false)
  readonly valueChange = output<RoleRecipient[]>()
  readonly options = signal<RoleRecipient[]>([])
  readonly total = signal(0)
  readonly loading = signal(false)
  readonly error = signal('')
  readonly ids = computed(() => this.value().map(({ value }) => value))
  readonly display = (id: unknown) => this.value().find((item) => item.value === id)?.label ?? ''
  query = ''
  #request = 0
  #timer?: ReturnType<typeof setTimeout>

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      ++this.#request
      clearTimeout(this.#timer)
    })
  }

  start() {
    if (!this.#request && !this.disabled()) void this.load()
  }

  search(text: string) {
    const query = text.trim()
    if (this.disabled() || query === this.query) return
    ++this.#request
    this.query = query
    this.loading.set(true)
    this.options.set([])
    clearTimeout(this.#timer)
    this.#timer = setTimeout(() => void this.load(), 250)
  }

  async load(more = false) {
    const request = ++this.#request
    const previous = more ? this.options() : []
    this.loading.set(true)
    this.error.set('')
    try {
      const page = await firstValueFrom(
        this.#applications.roleSharingCandidates(this.app(), this.target(), this.query, previous.length)
      )
      if (request !== this.#request) return
      this.options.set([...previous, ...page.items])
      this.total.set(page.total)
    } catch (error) {
      if (request === this.#request) this.error.set(getErrorMessage(error))
    } finally {
      if (request === this.#request) this.loading.set(false)
    }
  }

  select(ids: unknown[]) {
    if (this.disabled()) return
    const known = new Map([...this.value(), ...this.options()].map((item) => [item.value, item]))
    const selected = []
    for (const id of new Set(ids)) {
      const item = typeof id === 'string' && known.get(id)
      if (!item) return
      selected.push(item)
    }
    this.valueChange.emit(selected)
  }
}
