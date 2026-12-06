import type { ProjectPipelineContribution } from '@xpert-ai/contracts'
import type { InstalledProjectApp } from './queries/index'

export function projectAppContribution({ reference, app }: InstalledProjectApp): ProjectPipelineContribution {
    return {
        key: `agent-app:${reference.bindingId}:${reference.key}`,
        configurations: [
            {
                ...app.configuration,
                binding: {
                    ...app.configuration.binding,
                    parameters: { ...app.configuration.binding.parameters, agentProjectApp: { ...reference } }
                }
            }
        ],
        forms: [app.form],
        descriptors: [] // The host registers the fixed adapter descriptors exactly once.
    }
}
