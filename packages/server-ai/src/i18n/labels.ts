import { t } from 'i18next'
import type { NotificationLabel } from '@xpert-ai/contracts'
import type messages from './en.json'

export function notificationLabel(key: keyof typeof messages.Notification): NotificationLabel {
    return {
        en_US: t(`server-ai:Notification.${key}`, { lng: 'en-US' }),
        zh_Hans: t(`server-ai:Notification.${key}`, { lng: 'zh-Hans' })
    }
}
