import { configureProjectPipelineFromForm, type ProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { pipelineConfigurationDefaults } from '../../xpert-project/pipeline/configuration/pipeline-configuration-defaults'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'
import type { InstalledPipelineTemplate } from './template-contribution'
import { pipelineTemplateContribution } from './template-contribution'
import { publicationError } from '../publication/publication-error'

/** Every binding entry point preserves the published graph and all fields outside its declared form. */
export function assertTemplateConfiguration(
    source: InstalledPipelineTemplate,
    configuration: ProjectPipelineConfiguration
) {
    const contribution = pipelineTemplateContribution(source)
    const defaults = pipelineConfigurationDefaults(contribution.configurations[0], source.template.form)
    const { binding } = configuration
    try {
        const expected = configureProjectPipelineFromForm(defaults.configuration, defaults.form, {
            assistants: Object.fromEntries(
                defaults.form.assistantSlots.map(({ slot }) => {
                    const executor = binding.executorBindings?.[slot]
                    if (executor?.kind !== 'assistant' || !executor.selectionKey || !executor.appointmentId)
                        throw new Error('executor')
                    return [slot, { xpertId: executor.selectionKey, appointmentId: executor.appointmentId }]
                })
            ),
            runtimes: Object.fromEntries(
                (defaults.form.runtimeSlots ?? []).map(({ slot }) => {
                    const executor = binding.executorBindings?.[slot]
                    if (executor?.kind !== 'runtime_binding') throw new Error('executor')
                    return [slot, { bindingId: executor.selectionKey, workspaceId: executor.workspaceId }]
                })
            ),
            parameters: Object.fromEntries(defaults.form.parameters.map(({ key }) => [key, binding.parameters?.[key]])),
            ...(defaults.form.nativeModelBudget ? { nativeModelBudget: binding.limits?.nativeModelBudget } : {})
        })
        if (pipelineDigest(expected) !== pipelineDigest(configuration)) throw new Error('content')
    } catch {
        throw publicationError('PIPELINE_TEMPLATE_CONFIGURATION_MISMATCH')
    }
}
