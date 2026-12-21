import type {
    IPluginApplicationInstallation,
    KnowledgebaseParserConfig,
    PluginMarketplaceAppKnowledgebaseConfig,
    PluginMarketplaceAppConfig
} from '@xpert-ai/contracts'
import type { Repository } from 'typeorm'
import type { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { invalidDocumentTransformer } from '../../agent-plugin/applications/agent-plugin-app-config.schema'
import { systemIntegrationError } from './application-system-integration.service'

export function assertApplicationParsers(config: PluginMarketplaceAppConfig) {
    const key = invalidDocumentTransformer(config)
    if (key !== undefined) throw systemIntegrationError(key, 'system_integration_unavailable')
}

export function applicationParserChanges(
    config: PluginMarketplaceAppKnowledgebaseConfig,
    bindings: Record<string, string>,
    current?: KnowledgebaseParserConfig
): KnowledgebaseParserConfig | undefined {
    const parsers = { ...current?.parsers }
    let changed = false
    for (const [type, key] of Object.entries(config.documentTransformers ?? {})) {
        const transformerType = bindings?.[`system-integration:${key}:transformer`]
        const transformerIntegration = bindings?.[`system-integration:${key}:integration`]
        if (!transformerType || !transformerIntegration) continue
        const installed = parsers[type]
        if (
            installed?.transformerType === transformerType &&
            installed.transformerIntegration === transformerIntegration
        )
            continue
        parsers[type] = { transformerType, transformerIntegration }
        changed = true
    }
    return changed ? { chunkSize: null, chunkOverlap: null, delimiter: null, ...current, parsers } : undefined
}

export async function applicationLibrariesHealthy(
    repo: Repository<Knowledgebase>,
    installation: IPluginApplicationInstallation,
    config: PluginMarketplaceAppConfig
) {
    const { tenantId, organizationId, workspaceId, knowledgebaseIds = [], resourceRefs: refs = {} } = installation
    const libraries = config.knowledgebases ?? []
    if (invalidDocumentTransformer(config) !== undefined) return false
    if (!libraries.length) return true
    if (knowledgebaseIds?.length !== libraries.length) return false
    const checks = await Promise.all(
        libraries.map(async (library, index) => {
            const id = knowledgebaseIds[index]
            if (!id) return false
            const shared = refs?.[`shared:knowledgebase:${library.key}`] === id
            const where = { id, tenantId, organizationId, ...(shared ? {} : { workspaceId }) }
            if (!library.documentTransformers) return repo.exists({ where })
            if (!workspaceId || shared || refs?.[`knowledgebase:${library.key}`] !== id) return false
            const row = await repo.findOne({ where, select: { id: true, parserConfig: true } })
            return !!row && !applicationParserChanges(library, refs, row.parserConfig)
        })
    )
    return checks.every(Boolean)
}
