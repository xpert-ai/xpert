import {
    directoryCategories,
    applicationBadge,
    matchesApplication,
    applicationState,
    applicationKeywords,
    type ApplicationState
} from '../../../../../../../libs/utils/application-directory'
import type {
    PluginApplicationDetail,
    PluginApplicationInitializeInput,
    PluginApplicationToolsetSelection
} from '@xpert-ai/contracts'
import { integrationChoice, integrationSelections } from './system-integrations'
import type { CardItem, ViewDetail } from './gateway'
import type { Message } from './i18n'
export const categoryKeys = directoryCategories satisfies readonly Message[]
export const identity = (row: CardItem) => ({
    pluginName: row.application.pluginName,
    appName: row.application.appName
})
export function matches(
    row: CardItem,
    key: string,
    term = '',
    text?: (value?: string | object | null) => string,
    status?: ApplicationState
) {
    const app = row.application
    const presentation = app.config.presentation
    const keywords = applicationKeywords({
        title: text?.(app.displayName) ?? app.appName,
        description: text?.(app.description),
        tagline: text?.(presentation?.tagline),
        appName: app.appName,
        pluginName: app.pluginName,
        developer: presentation?.developer,
        category: row.marketplace?.category,
        tags: row.marketplace?.tags
    })
    return matchesApplication(
        {
            keywords,
            category: row.marketplace?.category,
            featured: row.marketplace?.featured,
            state: applicationState(row.status)
        },
        term,
        key,
        status
    )
}
export function ready(row: CardItem) {
    return row.availability === 'available' && row.status?.status === 'ready'
}
export function state(row: CardItem): Message | undefined {
    return applicationBadge(row.availability, row.status)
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
export function selections(detail: ViewDetail, previous: Models = {}) {
    const models: Models = {}
    for (const { key, options, selected } of modelFields(detail)) {
        const available = (id?: string | null): id is string => !!id && options.some((item) => item.id === id)
        const saved = previous[key]
        if (key === 'primary' && (previous.primaryRole || detail.primaryDefaultHint)) {
            // A lost role must never turn into a fixed selection on refresh.
            if (!previous.primaryRole && available(saved)) models.primary = saved
            else if (!detail.primaryDefaultHint?.issue && available(selected)) {
                models.primary = selected
                models.primaryRole = 'primary'
            }
            continue
        }
        if (available(saved)) models[key] = saved
        else if (available(selected)) {
            models[key] = selected
            if (key === 'primary') models.primaryRole = 'primary'
        } else if (options.length === 1) models[key] = options[0].id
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
export type ConfigurationSection = 'roles' | 'maintenance'
export function pagesFor(detail: PluginApplicationDetail, section?: ConfigurationSection): Page[] {
    if (section === 'roles') return ['roles']
    const {
        application: { config },
        preflight: p
    } = detail
    const pages: Page[] = ['check']
    if (detail.status.status !== 'ready' && modelFields(detail).length) pages.push('models')
    if (integrationRequirements(detail).length) pages.push('integrations')
    if (config.organizationSetup?.length) pages.push('org')
    if (!section && detail.composition.some((c) => c.kind === 'assistant')) pages.push('roles')
    if (p.toolsetRequirements?.length || p.connectorRequirements?.length) pages.push('tools')
    if (config.notifications) pages.push('notice')
    return pages
}
