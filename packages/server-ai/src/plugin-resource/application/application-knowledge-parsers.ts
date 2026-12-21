import type {
    IPluginApplicationInstallation,
    KnowledgebaseParserConfig,
    PluginMarketplaceAppKnowledgebaseConfig,
    PluginMarketplaceAppConfig
} from '@xpert-ai/contracts'
import { invalidDocumentTransformer } from '../../shared/application-document-transformers'
import { readBinding, systemIntegrationError } from './application-system-integration-bindings'

export function assertApplicationParsers(config: PluginMarketplaceAppConfig) {
    const key = invalidDocumentTransformer(config)
    if (key !== undefined) throw systemIntegrationError(key, 'system_integration_unavailable')
}

export function applicationParserChanges(
    config: PluginMarketplaceAppKnowledgebaseConfig,
    bindings: Record<string, string>,
    current?: KnowledgebaseParserConfig,
    previous?: Record<string, string> | null
): KnowledgebaseParserConfig | undefined {
    const parsers = { ...current?.parsers }
    let changed = false
    for (const [type, key] of Object.entries(config.documentTransformers ?? {})) {
        const binding = readBinding(key, bindings)
        const installed = parsers[type]
        if (binding?.kind !== 'document-transformer') {
            const prior = readBinding(key, previous)
            // Only release a rule still owned by this binding. Null masks legacy PDF defaults.
            if (
                prior?.kind === 'document-transformer' &&
                !installed?.transformer &&
                installed?.transformerType === prior.transformerType &&
                installed.transformerIntegration === prior.transformerIntegration
            ) {
                parsers[type] = null
                changed = true
            }
            continue
        }
        const { transformerType, transformerIntegration } = binding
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

export function hasLibraryKeys(refs?: Record<string, string> | null) {
    return Object.keys(refs ?? {}).some((key) => key.startsWith('knowledgebase:'))
}

/** Migrate positional receipts together before saving progress. A new key can never claim another key's library. */
export function applicationLibraryRefs(
    installation: Pick<IPluginApplicationInstallation, 'resourceRefs' | 'knowledgebaseIds'>,
    libraries: PluginMarketplaceAppKnowledgebaseConfig[],
    shared?: ReadonlyMap<string, string>
) {
    const refs = { ...installation.resourceRefs }
    const keyed = hasLibraryKeys(refs)
    const used = new Set(shared?.values())
    for (const [index, library] of libraries.entries()) {
        const ref = `knowledgebase:${library.key}`
        const id = keyed ? refs[ref] : installation.knowledgebaseIds?.[index]
        if (shared?.has(library.key)) continue
        if (!id || used.has(id)) delete refs[ref]
        else {
            refs[ref] = id
            used.add(id)
        }
    }
    return refs
}
