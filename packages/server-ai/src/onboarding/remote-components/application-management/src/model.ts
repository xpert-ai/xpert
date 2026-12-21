import type {
    PluginApplicationDetail,
    PluginApplicationInitializeInput,
    PluginApplicationToolsetSelection
} from '@xpert-ai/contracts'
import { integrationChoice, integrationSelections } from './system-integrations'
import type { CardItem } from './gateway'
import type { Message } from './i18n'
export const categoryKeys = [
    'featured',
    'business-operations',
    'communication',
    'creativity',
    'data-analytics',
    'developer-tools',
    'education-research',
    'finance',
    'productivity',
    'research',
    'security',
    'travel',
    'sales',
    'other'
] as const satisfies readonly Message[]
export const identity = (row: CardItem) => ({
    pluginName: row.application.pluginName,
    appName: row.application.appName
})
export function matches(row: CardItem, key: string) {
    return key === 'all' || (key === 'featured' ? row.marketplace?.featured : row.marketplace?.category === key)
}
export function ready(row: CardItem) {
    return row.availability === 'available' && row.status?.status === 'ready'
}
export function state(row: CardItem): Message | undefined {
    if (row.availability === 'activating' || row.availability === 'unavailable') return row.availability
    const status = row.status?.status
    if (status === 'failed' || status === 'degraded') return 'degraded'
    if (status === 'initializing' || status === 'configuring' || status === 'ready') return status
    return undefined
}
export const capabilities = ['primary', 'embedding', 'vision', 'speechToText'] as const
export type Capability = (typeof capabilities)[number]
export function modelFields(detail: PluginApplicationDetail) {
    const p = detail.preflight
    return capabilities
        .filter((k) => p.modelRequirements[k])
        .map((key) => ({
            key,
            options: p[`${key}Models`] ?? [],
            selected:
                key === 'speechToText'
                    ? undefined
                    : key === 'primary'
                      ? p.defaultPrimaryModelId
                      : key === 'vision'
                        ? p.defaultVisionModelId
                        : p.defaultEmbeddingModelId
        }))
}
export type Models = Partial<Record<Capability, string>> & { primaryRole?: 'primary' }
export function selections(detail: PluginApplicationDetail, previous: Models = {}) {
    const models: Models = {}
    for (const { key, options, selected } of modelFields(detail)) {
        const id = [previous[key], selected, options.length === 1 ? options[0].id : undefined].find(
            (id) => id && options.some((v) => v.id === id)
        )
        if (
            key === 'primary' &&
            selected &&
            options.some((option) => option.id === selected) &&
            (!previous.primary || previous.primaryRole)
        ) {
            models.primary = selected
            models.primaryRole = 'primary'
        } else if (id) models[key] = id
    }
    return models
}
export function modelInput(models: Models) {
    return {
        ...(models.primaryRole ? { primaryModelRole: models.primaryRole } : { primaryModelId: models.primary }),
        embeddingModelId: models.embedding,
        visionModelId: models.vision,
        speechToTextModelId: models.speechToText
    } satisfies Partial<PluginApplicationInitializeInput>
}
export function toolSelections(detail: PluginApplicationDetail, choices: Record<string, string>) {
    const selections: PluginApplicationToolsetSelection[] = []
    for (const item of detail.preflight.toolsetRequirements ?? []) {
        const toolsetId = item.configuredToolsetId || choices[item.key]
        if (!item.providerAvailable || !item.options.some((o) => o.id === toolsetId)) return undefined
        selections.push({ key: item.key, toolsetId })
    }
    return selections
}
export function integrationRequirements(detail?: PluginApplicationDetail) {
    return detail?.status.status === 'ready' ? [] : (detail?.preflight.systemIntegrationRequirements ?? [])
}
export function retainIntegrationChoices(detail: PluginApplicationDetail, choices: ReadonlyMap<string, string>) {
    const retained = new Map<string, string>()
    for (const { key, options } of integrationRequirements(detail)) {
        const id = choices.get(key)
        if (id && options.some((option) => integrationChoice(option) === id)) retained.set(key, id)
    }
    return retained
}
export function integrationForm(detail: PluginApplicationDetail | undefined, choices: ReadonlyMap<string, string>) {
    const requirements = integrationRequirements(detail)
    const selected = integrationSelections(requirements, choices)
    const missing = requirements.find(({ optional, key }) => !optional && !Object.hasOwn(selected, key))
    return { requirements, selected, missing }
}
export type Page = 'check' | 'models' | 'integrations' | 'org' | 'roles' | 'tools' | 'notice'
export function pagesFor(detail: PluginApplicationDetail) {
    const {
        application: { config },
        preflight: p
    } = detail
    const pages: Page[] = ['check']
    if (detail.status.status !== 'ready' && modelFields(detail).length) pages.push('models')
    if (integrationRequirements(detail).length) pages.push('integrations')
    if (config.organizationSetup?.length) pages.push('org')
    if (detail.composition.some((c) => c.kind === 'assistant')) pages.push('roles')
    if (p.toolsetRequirements?.length || p.connectorRequirements?.length) pages.push('tools')
    if (config.notifications) pages.push('notice')
    return pages
}
