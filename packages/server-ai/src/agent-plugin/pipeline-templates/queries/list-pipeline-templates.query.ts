import type { ProjectPluginRead } from '../../catalog/project-plugin-read'
import type { AgentPipelineTemplateReference } from '@xpert-ai/contracts'
export type { InstalledPipelineTemplate } from '../template-contribution'

/** Lists templates in the authenticated resource scope, or resolves an exact retained version. */
export class ListAgentPipelineTemplatesQuery {
    constructor(
        readonly reference?: AgentPipelineTemplateReference,
        readonly includeVersions = false,
        readonly read?: ProjectPluginRead
    ) {}
}
