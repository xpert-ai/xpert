import type { AgentPipelineTemplateReference, ProjectPipelineConfiguration } from '@xpert-ai/contracts'

/** Retains an authorized immutable template version for project bindings and historical runs. */
export class RetainAgentPipelineTemplateCommand {
    constructor(
        readonly reference: AgentPipelineTemplateReference,
        readonly configuration?: ProjectPipelineConfiguration
    ) {}
}
