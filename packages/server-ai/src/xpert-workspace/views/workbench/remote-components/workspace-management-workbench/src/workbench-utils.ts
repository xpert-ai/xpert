import type { RecordValue, ResourceKey } from './workbench-model'

export function text(item: RecordValue | null | undefined, key: string) {
    const value = item?.[key]
    return typeof value === 'string' && value ? value : ''
}

export function numberText(item: RecordValue | null | undefined, key: string) {
    const value = item?.[key]
    return typeof value === 'number' && Number.isFinite(value) ? String(value) : ''
}

export function isRecord(value: unknown): value is RecordValue {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

export function filePaths(value: unknown): string[] {
    if (!Array.isArray(value)) return []
    return value.flatMap((entry) => {
        if (!isRecord(entry)) return []
        const path = typeof entry.path === 'string' && entry.type === 'file' ? [entry.path] : []
        return [...path, ...filePaths(entry.children)]
    })
}

export function displayName(item: RecordValue, resource: ResourceKey = 'skills') {
    return resource === 'toolsets'
        ? text(item, 'name') || text(item, 'displayName') || text(item, 'id')
        : resource === 'connectors'
          ? text(item, 'label') ||
            text(item, 'displayName') ||
            text(item, 'name') ||
            text(item, 'provider') ||
            text(item, 'id')
          : text(item, 'displayName') || text(item, 'name') || text(item, 'skillId') || text(item, 'id')
}

export function resourceId(item: RecordValue | null | undefined, resource: ResourceKey) {
    if (resource !== 'connectors') return text(item, 'id')
    return (
        text(item, 'id') ||
        (isRecord(item?.connector) ? text(item?.connector as RecordValue, 'id') : '') ||
        text(item, 'provider')
    )
}

export function statusOf(item: RecordValue | null | undefined) {
    return text(item, 'status').toLowerCase() || 'unknown'
}

export function connectorStatus(item: RecordValue | null | undefined) {
    if (!item) return 'unknown'
    const health = isRecord(item.health) ? item.health : undefined
    const connector = isRecord(item.connector) ? item.connector : undefined
    return (
        text(item, 'status') ||
        text(health, 'status') ||
        text(connector, 'status') ||
        (item.available === false ? 'unavailable' : 'disconnected')
    ).toLowerCase()
}
