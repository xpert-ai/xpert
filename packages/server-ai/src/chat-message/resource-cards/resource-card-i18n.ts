import { t } from 'i18next'

export function resourceCardRecordLabel() {
    const key = 'server-ai:ResourceCard.Record'
    const value = t(key)
    return typeof value === 'string' && value !== key && value.trim() ? value : 'Record'
}

export function resourceCardRefreshLabel(reason: 'forbidden' | 'not_found' | 'refresh_failed') {
    const key = `server-ai:ResourceCard.Refresh.${reason}`
    const value = t(key)
    if (typeof value === 'string' && value !== key && value.trim()) return value
    return {
        forbidden: 'You do not have access to this resource',
        not_found: 'Resource deleted or not found',
        refresh_failed: 'Resource temporarily unavailable; status could not be refreshed'
    }[reason]
}
