import {
    normalizeMiddlewareProvider,
    PluginMarketplaceAppConnectorConfig,
    PluginTemplateApplicationSummary,
    TXpertTemplate,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { parseTemplateDsl } from '../../xpert-template/utils/template-dsl'

const CONNECTOR_MIDDLEWARE_NAME = 'ConnectorMiddleware'

export interface ApplicationConnectorDependency {
    key: string
    provider: string
    label: PluginMarketplaceAppConnectorConfig['label']
    description?: PluginMarketplaceAppConnectorConfig['description']
    optional: boolean
}

export const applicationConnectorRef = (key: string) => `connector:${key}`

export function applicationConnectorDependencies(
    application: PluginTemplateApplicationSummary,
    templates: Array<Pick<TXpertTemplate, 'export_data'>>
): ApplicationConnectorDependency[] {
    const byProvider = new Map<string, ApplicationConnectorDependency>()
    const seenKeys = new Set<string>()

    for (const declared of application.config.connectors ?? []) {
        const key = declared.key?.trim()
        const provider = declared.provider?.trim()
        if (!key || !provider || seenKeys.has(key) || byProvider.has(provider)) {
            continue
        }
        seenKeys.add(key)
        byProvider.set(provider, {
            key,
            provider,
            label: declared.label ?? provider,
            ...(declared.description !== undefined ? { description: declared.description } : {}),
            optional: declared.optional === true
        })
    }

    for (const template of templates) {
        for (const provider of extractTemplateConnectorProviders(template.export_data)) {
            if (byProvider.has(provider)) continue
            const key = seenKeys.has(provider) ? `${provider}-connector` : provider
            seenKeys.add(key)
            byProvider.set(provider, {
                key,
                provider,
                label: provider,
                optional: false
            })
        }
    }

    return [...byProvider.values()]
}

export function extractTemplateConnectorProviders(exportData: string | null | undefined): string[] {
    if (!exportData?.trim()) return []
    let parsed: unknown
    try {
        parsed = parseTemplateDsl(exportData)
    } catch {
        return []
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return []
    const nodes = Reflect.get(parsed, 'nodes')
    if (!Array.isArray(nodes)) return []

    const providers = new Set<string>()
    for (const node of nodes) {
        if (!node || typeof node !== 'object') continue
        if (Reflect.get(node, 'type') !== 'workflow') continue
        const entity: unknown = Reflect.get(node, 'entity')
        if (!entity || typeof entity !== 'object') continue
        if (Reflect.get(entity, 'type') !== WorkflowNodeTypeEnum.MIDDLEWARE) continue
        const middlewareProvider: unknown = Reflect.get(entity, 'provider')
        if (
            typeof middlewareProvider !== 'string' ||
            normalizeMiddlewareProvider(middlewareProvider) !== CONNECTOR_MIDDLEWARE_NAME
        ) {
            continue
        }
        const options: unknown = Reflect.get(entity, 'options')
        if (!options || typeof options !== 'object') continue
        const connectorProvider: unknown = Reflect.get(options, 'provider')
        if (typeof connectorProvider === 'string' && connectorProvider.trim()) {
            providers.add(connectorProvider.trim())
        }
    }
    return [...providers]
}
