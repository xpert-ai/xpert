import type { NotificationChannelForm, NotificationChannelSettings } from '@xpert-ai/contracts'
export interface NotificationChannelFormSection extends NotificationChannelForm {
  value: NotificationChannelSettings
}
