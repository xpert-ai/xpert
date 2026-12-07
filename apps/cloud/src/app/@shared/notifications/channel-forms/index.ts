import type { ApplicationNotificationForm, ApplicationNotificationSettings } from '@xpert-ai/contracts'
import type { NotificationChannelFormSection } from './types'
export type { NotificationChannelFormSection } from './types'
export { notificationSettingsValue as notificationFormValue } from '@xpert-ai/contracts'

/** Presentation is supplied by installed providers, never a host channel registry. */
export function notificationChannelForms(
  catalog: ApplicationNotificationForm,
  settings: ApplicationNotificationSettings,
  channels: string[]
): NotificationChannelFormSection[] {
  return catalog.channels
    .filter((form) => channels.includes(form.channel))
    .map((form) => ({
      ...form,
      value: {
        enabled: false,
        configVersion: form.configVersion,
        ...settings.channels[form.channel],
        config: { ...form.defaults, ...settings.channels[form.channel]?.config }
      }
    }))
}
