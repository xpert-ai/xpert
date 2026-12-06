import type { PluginApplicationScope } from '@xpert-ai/contracts'

/** Discovers only packages visible through the current authenticated installation catalog. */
export class ListAgentPluginApplicationsQuery {
    constructor(
        readonly scope?: PluginApplicationScope,
        readonly resolveImages = true,
        readonly target?: { pluginName: string; appName: string }
    ) {}
}
