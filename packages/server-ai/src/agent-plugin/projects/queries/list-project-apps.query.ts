import type { ProjectPluginRead } from '../../catalog/project-plugin-read'
import type { AgentProjectApp, AgentProjectAppReference } from '@xpert-ai/contracts'

export interface InstalledProjectApp {
    packageName: string
    reference: AgentProjectAppReference
    app: AgentProjectApp
}

/** Uses authenticated RequestContext, never a package-supplied tenant or organization. */
export class ListAgentProjectAppsQuery {
    constructor(
        readonly verifyFiles = false,
        readonly read?: ProjectPluginRead
    ) {}
}
