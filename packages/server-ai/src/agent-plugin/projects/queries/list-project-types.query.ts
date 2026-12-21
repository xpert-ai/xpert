import type { ProjectPluginRead } from '../../catalog/project-plugin-read'
import type { XpertProjectTypeSummary } from '@xpert-ai/contracts'

export type InstalledProjectType = Pick<
    XpertProjectTypeSummary,
    'applicationKey' | 'projectTypeKey' | 'applicationTitle' | 'title' | 'binding'
> & { pluginName?: string; appName?: string }

/** Lists Project classifications from enabled packages in the authenticated installation scope. */
export class ListAgentPluginProjectTypesQuery {
    constructor(readonly read?: ProjectPluginRead) {}
}
