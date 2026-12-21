import type { PluginMarketplaceAppConfig } from '@xpert-ai/contracts'

export function invalidDocumentTransformer(
    config: Pick<PluginMarketplaceAppConfig, 'knowledgebases' | 'systemIntegrations'>
) {
    for (const library of config.knowledgebases ?? []) {
        for (const [fileType, key] of Object.entries(library.documentTransformers ?? {})) {
            const integration = config.systemIntegrations?.find((item) => item.key === key)
            if (
                !/^[a-z0-9]+$/.test(fileType) ||
                integration?.kind !== 'document-transformer' ||
                !(integration.fileTypes ?? ['pdf']).includes(fileType)
            )
                return key
        }
    }
}
