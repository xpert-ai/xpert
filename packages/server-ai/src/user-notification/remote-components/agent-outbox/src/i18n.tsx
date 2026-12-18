import { createContext, useContext, type ReactNode } from 'react'
import { type OutboxRule } from '../../../agent-outbox/rules.schema'
import type { Channels } from './model'
import en from './locales/en.json'
import zh from './locales/zh-Hans.json'

export const Locale = createContext('en-US')

type MessageKey = keyof typeof en
type MessageParams = Record<string, string | number>

const scopeKeys: Record<OutboxRule['scope'], MessageKey> = {
    organization: 'outbox.scope_organization',
    both: 'outbox.scope_both',
    project: 'outbox.scope_project'
}

const statusKeys: Record<string, MessageKey> = {
    changes: 'outbox.status_changes',
    draft: 'outbox.status_draft',
    active: 'outbox.status_active',
    disabled: 'outbox.status_disabled',
    archived: 'outbox.status_archived',
    pending: 'outbox.status_pending',
    success: 'outbox.status_success',
    failed: 'outbox.status_failed',
    unknown: 'outbox.status_unknown',
    partial: 'outbox.status_partial',
    cancelled: 'outbox.status_cancelled',
    accepted: 'outbox.status_accepted',
    delivered: 'outbox.status_delivered',
    blocked: 'outbox.status_blocked',
    save: 'outbox.status_save',
    publish: 'outbox.status_publish',
    disable: 'outbox.status_disable',
    archive: 'outbox.status_archive',
    retry: 'outbox.status_retry'
}

function format(message: string, params?: MessageParams) {
    return message.replace(/\{(\w+)\}/g, (match, name: string) => {
        const value = params?.[name]
        return value === undefined ? match : String(value)
    })
}

export function RemoteI18nProvider({ locale, children }: { locale: string; children: ReactNode }) {
    return <Locale.Provider value={locale}>{children}</Locale.Provider>
}

export function useCopy() {
    const locale = useContext(Locale)
    const messages: typeof en = locale.startsWith('zh') ? zh : en
    const t = (key: MessageKey, params?: MessageParams) => format(messages[key], params)
    return {
        t,
        scopeName: (scope: OutboxRule['scope']) => t(scopeKeys[scope]),
        date: (value: string) =>
            new Date(value).toLocaleString(locale.startsWith('zh') ? 'zh-CN' : 'en-US', {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            }),
        channel: (channels: Channels, key: string) => {
            if (key === 'in_app') return t('outbox.channel_in_app')
            const item = channels.find((channel) => channel.channel === key)
            return (locale.startsWith('zh') ? item?.label.zh_Hans : item?.label.en_US) ?? key
        },
        status: (key: string) => (statusKeys[key] ? t(statusKeys[key]) : key)
    }
}
