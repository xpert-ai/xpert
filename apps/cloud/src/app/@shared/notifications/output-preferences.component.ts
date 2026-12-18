import { HttpClient } from '@angular/common/http'
import { Component, inject, signal } from '@angular/core'
import { FormControl, ReactiveFormsModule } from '@angular/forms'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import type { OutputPreference, OutputPreferenceForm, NotificationConfiguration } from '@xpert-ai/contracts'
import {
  XpDialogActionGroupDirective,
  XpI18nPipe,
  ZardAlertComponent,
  ZardButtonComponent,
  ZardIconComponent,
  ZardInputDirective,
  ZardSelectImports
} from '@xpert-ai/headless-ui'
import { firstValueFrom } from 'rxjs'
import { API_PREFIX } from '../../@core/state/constants'

@Component({
  selector: 'xp-output-preferences',
  standalone: true,
  imports: [
    XpDialogActionGroupDirective,
    XpI18nPipe,
    ZardAlertComponent,
    ZardIconComponent,
    TranslateModule,
    ReactiveFormsModule,
    ZardButtonComponent,
    ZardInputDirective,
    ...ZardSelectImports
  ],
  templateUrl: './output-preferences.component.html'
})
export class OutputPreferencesComponent {
  private readonly http = inject(HttpClient)
  private readonly language = inject(TranslateService)
  private readonly url = API_PREFIX + '/user-notifications/preferences'
  readonly channelKey = (form: OutputPreferenceForm['channels'][number]) => form.channel
  readonly configuration = signal<NotificationConfiguration>({})
  readonly data = signal<OutputPreferenceForm | null>(null)
  readonly selected = signal<OutputPreference | null>(null)
  readonly loading = signal(false)
  readonly busy = signal(false)
  readonly open = signal(false)
  readonly loadFailed = signal(false)
  readonly saveFailed = signal(false)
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
    if (this.open()) await this.load()
  }
  async load() {
    if (this.loading() || this.busy()) return
    this.loading.set(true)
    this.loadFailed.set(false)
    try {
      this.data.set(await firstValueFrom(this.http.get<OutputPreferenceForm>(this.url)))
    } catch {
      this.data.set(null)
      this.loadFailed.set(true)
    } finally {
      this.loading.set(false)
    }
  }
  cancel() {
    this.selected.set(null)
    this.saveFailed.set(false)
  }
  select(kind: string, channel: OutputPreference['channel']) {
    this.saveFailed.set(false)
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
    this.saveFailed.set(false)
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
      this.saveFailed.set(true)
    } finally {
      this.busy.set(false)
    }
  }
}
