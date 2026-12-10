import type {
    AgentPipelineTemplate,
    AgentPipelineTemplateReference,
    ProjectPipelineContribution
} from '@xpert-ai/contracts'

export interface InstalledPipelineTemplate {
    packageName: string
    reference: AgentPipelineTemplateReference
    template: AgentPipelineTemplate
}

export function pipelineTemplateContribution({
    reference,
    template
}: InstalledPipelineTemplate): ProjectPipelineContribution {
    return {
        key: `agent-pipeline:${reference.bindingId}:${reference.key}`,
        configurations: [
            {
                ...template.configuration,
                binding: {
                    ...template.configuration.binding,
                    parameters: { ...template.configuration.binding.parameters, pipelineTemplate: { ...reference } }
                }
            }
        ],
        forms: [template.form],
        descriptors: []
    }
}
