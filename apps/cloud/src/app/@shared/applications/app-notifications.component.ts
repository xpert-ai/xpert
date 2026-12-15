import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  computed,
  effect,
  inject,
  input,
  model,
  signal
} from '@angular/core'
import { TranslateModule } from '@ngx-translate/core'
import { XpI18nPipe, ZardButtonComponent, ZardSelectImports } from '@xpert-ai/headless-ui'
import type {
  ApplicationNotificationForm,
  ApplicationNotificationSettings,
  NotificationChannel,
  PluginApplicationSetupInput
} from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import { isEqual } from 'lodash-es'
import {
  notificationChannelForms,
  notificationFormValue,
  type NotificationChannelFormSection
} from '@cloud/app/@shared/notifications/channel-forms'
import { getErrorMessage, PluginApplicationService } from '@cloud/app/@core'

@Component({
  selector: 'xp-app-notifications',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [XpI18nPipe, TranslateModule, ZardButtonComponent, ...ZardSelectImports],
  template: `<section class="@container space-y-3 py-4">
    <h3 class="font-semibold">
      {{ 'XP.Notifications.ApplicationTitle' | translate: { Default: 'Approval notifications' } }}
    </h3>
    <p class="text-sm text-muted-foreground">
      {{
        'XP.Notifications.ApplicationHint'
          | translate
            : {
                Default:
                  'In-app approvals remain available. Select optional external channels; recipients use their linked account identities and notification preferences.'
              }
      }}
    </p>
    @if (error()) {
      <p role="alert" class="text-destructive">{{ error() }}</p>
    }
    @if (form()) {
      <div class="grid grid-cols-1 items-start gap-6 @2xl:grid-cols-2">
        @for (section of sections(); track section.channel) {
          <div class="min-w-0 space-y-3">
            <label class="block text-sm font-medium">{{ section.label | i18n }}</label>
            <z-select
              [attr.aria-label]="section.label | i18n"
              [zDisabled]="disabled() || busy()"
              [zValue]="section.value.enabled ? 'on' : 'off'"
              (zSelectionChange)="enable(section, $event)"
            >
              <z-select-item zValue="off">{{ 'XP.Notifications.Off' | translate }}</z-select-item>
              @if (section.available || section.value.enabled) {
                <z-select-item zValue="on">{{ 'XP.Notifications.On' | translate }}</z-select-item>
              }
            </z-select>
            @if (!section.available) {
              <p class="text-sm text-muted-foreground">
                {{
                  'XP.Notifications.ChannelUnavailable'
                    | translate
                      : { Default: 'Channel unavailable. Check the installed plugin and integration permissions.' }
                }}
              </p>
            }
            @if (section.value.enabled) {
              @for (field of section.fields; track field.key) {
                <label class="block text-sm">{{ field.label | i18n }}</label>
                <z-select
                  [attr.aria-label]="field.label | i18n"
                  [zDisabled]="disabled() || busy() || !section.available"
                  [zValue]="section.value.config[field.key]"
                  (zSelectionChange)="update(section, field.key, $event)"
                >
                  @for (option of field.options; track option.value) {
                    <z-select-item [zValue]="option.value">{{ option.label | i18n }}</z-select-item>
                  }
                </z-select>
              }
            }
          </div>
        }
      </div>
      @if (installed()) {
        <button z-button [zDisabled]="disabled() || busy() || !dirty()" (click)="save()">
          {{ 'XP.Notifications.SaveApplication' | translate: { Default: 'Save notification settings' } }}
        </button>
      }
      @if (saved()) {
        <p role="status">
          {{ 'XP.Notifications.SettingsSaved' | translate: { Default: 'Notification settings saved.' } }}
        </p>
      }
    }
  </section>`
})
export class AppNotificationsComponent {
  private readonly api = inject(PluginApplicationService)
  private readonly destroyed = inject(DestroyRef)
  readonly app = input.required<PluginApplicationSetupInput>()
  readonly channels = input.required<NotificationChannel[]>()
  readonly disabled = input(false)
  readonly installed = input(false)
  readonly value = model<ApplicationNotificationSettings | null>(null)
  readonly form = signal<ApplicationNotificationForm | null>(null)
  readonly error = signal('')
  readonly saved = signal(false)
  readonly busy = signal(false)
  readonly sections = computed(() => {
    const catalog = this.form()
    const value = this.value()
    return catalog && value ? notificationChannelForms(catalog, value, this.channels()) : []
  })
  readonly dirty = computed(() => {
    const catalog = this.form()
    if (!catalog || !this.value()) return false
    return !isEqual(
      notificationFormValue(this.value()!, catalog.channels),
      notificationFormValue(catalog.settings, catalog.channels)
    )
  })
  private request = 0
  constructor() {
    effect(() => {
      const app = this.app()
      void this.load(app)
    })
  }
  private async load(app: PluginApplicationSetupInput) {
    const request = ++this.request
    this.value.set(null)
    this.form.set(null)
    this.error.set('')
    this.saved.set(false)
    try {
      const form = await firstValueFrom(this.api.notificationSettings(app))
      if (this.destroyed.destroyed || request !== this.request) return
      this.form.set(form)
      this.value.set(form.settings)
    } catch (error) {
      if (request === this.request && !this.destroyed.destroyed) this.error.set(getErrorMessage(error))
    }
  }
  enable(section: NotificationChannelFormSection, selection: unknown) {
    if (selection !== 'off' && selection !== 'on') return
    if (selection === 'on' && !section.available) return
    this.change(section.channel, { ...section.value, enabled: selection === 'on' })
  }
  update(section: NotificationChannelFormSection, key: string, selection: unknown) {
    if (
      !section.available ||
      typeof selection !== 'string' ||
      !section.fields.find((f) => f.key === key)?.options.some((o) => o.value === selection)
    )
      return
    this.change(section.channel, { ...section.value, config: { ...section.value.config, [key]: selection } })
  }
  private change(channel: string, entry: NotificationChannelFormSection['value']) {
    const value = this.value()
    if (!value || this.disabled() || this.busy()) return
    this.saved.set(false)
    this.value.set({ ...value, channels: { ...value.channels, [channel]: entry } })
  }
  async save() {
    if (!this.value() || this.disabled() || this.busy() || !this.dirty()) return
    const request = this.request
    this.busy.set(true)
    this.error.set('')
    try {
      const form = await firstValueFrom(this.api.saveNotificationSettings(this.app(), this.value()!))
      if (request !== this.request || this.destroyed.destroyed) return
      this.form.set(form)
      this.value.set(form.settings)
      this.saved.set(true)
    } catch (error) {
      if (request === this.request && !this.destroyed.destroyed) this.error.set(getErrorMessage(error))
    } finally {
      if (!this.destroyed.destroyed) this.busy.set(false)
    }
  }
}
