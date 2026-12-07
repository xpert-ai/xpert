import type { XpertProjectTypeSummary } from '@xpert-ai/contracts'

export type InstalledProjectType = Pick<
    XpertProjectTypeSummary,
    'applicationKey' | 'projectTypeKey' | 'applicationTitle' | 'title' | 'binding'
> & { pluginName?: string; appName?: string }

/** Lists Project classifications from enabled packages in the authenticated installation scope. */
export class ListAgentPluginProjectTypesQuery {}
