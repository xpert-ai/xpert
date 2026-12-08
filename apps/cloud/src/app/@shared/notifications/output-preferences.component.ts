import { HttpClient } from '@angular/common/http'
import { Component, inject, signal } from '@angular/core'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { OutputPreference, type OutputPreferenceForm, type NotificationConfiguration } from '@xpert-ai/contracts'
import { XpI18nPipe, ZardButtonComponent, ZardInputDirective, ZardSelectImports } from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX } from '../../@core/state/constants'

@Component({
  selector: 'xp-output-preferences',
  standalone: true,
  imports: [
    XpI18nPipe,
    TranslateModule,
    ReactiveFormsModule,
    ZardButtonComponent,
    ZardInputDirective,
    ...ZardSelectImports
  ],
  template: `
    <button z-button zType="outline" (click)="toggle()">{{ 'XP.Notifications.DeliverySettings' | translate }}</button>
    @if (open() && data(); as state) {
      <div class="grid gap-3">
        @for (kind of state.kinds; track kind.key) {
          <section>
            <h4>{{ kind.label | i18n }}</h4>
            @for (channel of kind.channels ?? ['in_app'].concat(state.channels.map(channelKey)); track channel) {
              <button z-button zType="ghost" [disabled]="busy()" (click)="select(kind.key, channel)">
                {{ channelLabel(channel) | i18n }}
                · {{ (enabled(kind.key, channel) ? 'XP.Notifications.On' : 'XP.Notifications.Off') | translate }}
              </button>
            }
          </section>
        }
        @if (selected(); as current) {
          @if (!managed(current.kind) && descriptor(current.channel); as channel) {
            @for (field of channel.fields; track field.key) {
              <label>{{ field.label | i18n }}</label>
              <z-select
                [zDisabled]="busy() || !channel.available"
                [zValue]="configuration()[field.key] ?? channel.defaults[field.key]"
                (zSelectionChange)="configure(field.key, $event)"
              >
                @for (option of field.options; track option.value) {
                  <z-select-item [zValue]="option.value">{{ option.label | i18n }}</z-select-item>
                }
              </z-select>
            }
          }
          <label>{{ 'XP.Notifications.Timezone' | translate }}<input z-input [formControl]="zone" /></label>
          <div class="flex gap-2">
            <label
              >{{ 'XP.Notifications.QuietStart' | translate }}<input z-input type="time" [formControl]="start"
            /></label>
            <label
              >{{ 'XP.Notifications.QuietEnd' | translate }}<input z-input type="time" [formControl]="end"
            /></label>
          </div>
          <div class="flex gap-2">
            <button z-button [disabled]="busy()" (click)="save(true)">
              {{ 'XP.Notifications.Enable' | translate }}
            </button>
            <button z-button zType="outline" [disabled]="busy()" (click)="save(false)">
              {{ 'XP.Notifications.Disable' | translate }}
            </button>
          </div>
        }
      </div>
    }
    @if (failed()) {
      <p role="alert">{{ 'XP.Notifications.PreferenceError' | translate }}</p>
    }
  `
})
export class OutputPreferencesComponent {
  private readonly http = inject(HttpClient)
  private readonly language = inject(TranslateService)
  private readonly url = API_PREFIX + '/user-notifications/preferences'
  readonly channelKey = (form: OutputPreferenceForm['channels'][number]) => form.channel
  readonly configuration = signal<NotificationConfiguration>({})
  readonly data = signal<OutputPreferenceForm | null>(null)
  readonly selected = signal<OutputPreference | null>(null)
  readonly busy = signal(false)
  readonly open = signal(false)
  readonly failed = signal(false)
  readonly zone = new FormControl('', { nonNullable: true })
  readonly start = new FormControl('', { nonNullable: true })
  readonly end = new FormControl('', { nonNullable: true })
  descriptor(channel: string) {
    return this.data()?.channels.find((c) => c.channel === channel)
  }
  channelLabel(channel: string) {
    const form = this.descriptor(channel)
    return form ? form.label : channel === 'in_app' ? this.language.instant('XP.Notifications.InApp') : channel
  }
  configure(key: string, value: unknown) {
    const form = this.descriptor(this.selected()?.channel)
    if (
      this.busy() ||
      !form?.available ||
      typeof value !== 'string' ||
      !form.fields.find((f) => f.key === key)?.options.some((o) => o.value === value)
    )
      return
    this.configuration.update((config) => ({ ...config, [key]: value }))
  }
  managed(kind: string) {
    return !!this.data()?.kinds.find((k) => k.key === kind)?.applicationManaged
  }
  enabled(kind: string, channel: OutputPreference['channel']) {
    return (
      this.data()?.preferences.find((p) => p.kind === kind && p.channel === channel)?.enabled ??
      (this.managed(kind) || channel === 'in_app')
    )
  }
  async toggle() {
    this.open.update((v) => !v)
    if (!this.open()) return
    try {
      this.failed.set(false)
      this.data.set(await firstValueFrom(this.http.get<OutputPreferenceForm>(this.url)))
    } catch {
      this.failed.set(true)
    }
  }
  select(kind: string, channel: OutputPreference['channel']) {
    const p = this.data().preferences.find((row) => row.kind === kind && row.channel === channel) ?? {
      kind,
      channel,
      enabled: channel === 'in_app' || this.managed(kind),
      quiet: null,
      delivery: null
    }
    this.selected.set(p)
    this.zone.setValue(p.quiet?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone)
    this.start.setValue(p.quiet?.start ?? '')
    this.end.setValue(p.quiet?.end ?? '')
    this.configuration.set({ ...this.descriptor(channel)?.defaults, ...p.delivery?.config })
  }
  async save(enabled: boolean) {
    const p = this.selected()
    if (!p || this.busy()) return
    this.busy.set(true)
    this.failed.set(false)
    const quiet =
      enabled && (this.start.value || this.end.value)
        ? { zone: this.zone.value, start: this.start.value, end: this.end.value }
        : null
    try {
      const next = {
        ...p,
        enabled,
        quiet,
        delivery:
          p.channel !== 'in_app' && !this.managed(p.kind)
            ? {
                enabled,
                configVersion: this.descriptor(p.channel)?.configVersion ?? p.delivery?.configVersion ?? 1,
                config: this.configuration()
              }
            : null
      }
      await firstValueFrom(this.http.put(this.url, next))
      this.data.update((state) => ({
        ...state,
        preferences: [...state.preferences.filter((x) => x.kind !== p.kind || x.channel !== p.channel), next]
      }))
      this.selected.set(null)
    } catch {
      this.failed.set(true)
    } finally {
      this.busy.set(false)
    }
  }
}
