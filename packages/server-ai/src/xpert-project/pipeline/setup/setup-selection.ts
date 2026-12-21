import { v5 } from 'uuid'
import {
    configureProjectPipelineFromForm,
    type ProjectPipelineConfigurationDeclaration,
    type ProjectPipelineConfigurationForm,
    type ProjectSetupInitialSettings,
    type ProjectSetupPreview,
    type ProjectSetupNewPreviewInput,
    type ProjectSetupPreviewInput,
    type ProjectSetupAssistant,
    type IXpert
} from '@xpert-ai/contracts'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'
import type { EffectiveAppointment } from '../../../assistant-appointment/queries/index'
import { pipelineDigest, pipelineIdentity } from '../persistence/pipeline-identity'
import { pipelineConfigurationDefaults } from '../configuration/pipeline-configuration-defaults'

export function setupId(actor: ProjectAccessActor, requestId: string) {
    return v5(
        JSON.stringify([
            'xpert.project.setup.v1',
            actor.tenantId.toLowerCase(),
            actor.organizationId.toLowerCase(),
            actor.userId.toLowerCase(),
            requestId.toLowerCase()
        ]),
        v5.URL
    )
}
export function configurationId(projectId: string, requestId: string) {
    return v5(
        JSON.stringify(['xpert.project.setup.initial-binding.v1', projectId.toLowerCase(), requestId.toLowerCase()]),
        v5.URL
    )
}
export function visibleAssistant(x: IXpert): ProjectSetupAssistant {
    return { xpertId: x.id, title: x.title?.trim() || x.name }
}

export function setupSelection(
    actor: ProjectAccessActor,
    input: ProjectSetupPreviewInput | ProjectSetupNewPreviewInput,
    preview: ProjectSetupPreview,
    source: ProjectPipelineConfigurationDeclaration,
    form: ProjectPipelineConfigurationForm,
    rows: EffectiveAppointment[],
    visible: Map<string, IXpert>,
    linked: (x: IXpert) => boolean,
    add: (x: IXpert) => void
) {
    const defaults = pipelineConfigurationDefaults(source, form)
    const assistants: Record<string, { xpertId: string; appointmentId: string }> = {}
    const { binding } = defaults.configuration
    const slots = Object.entries(binding.executorBindings ?? {}).filter(([, value]) => value.kind === 'assistant')
    if (
        slots.length !== form.assistantSlots.length ||
        Object.keys(input.appointmentIds ?? {}).some((key) => !slots.some(([slot]) => slot === key))
    ) {
        preview.issues.push({ code: 'SELECTION_INVALID' })
    }
    for (const { slot, label } of form.assistantSlots) {
        const executor = binding.executorBindings?.[slot]
        if (!executor || executor.kind !== 'assistant') {
            preview.issues.push({ code: 'TARGET_UNAVAILABLE', slot })
            continue
        }
        const candidates = rows
            .flatMap((row) => {
                const x = visible.get(row.xpertId)
                return x && executor.roleKey === row.roleKey
                    ? [{ ...visibleAssistant(x), appointmentId: row.appointmentId, alreadyLinked: linked(x) }]
                    : []
            })
            .sort((a, b) => a.appointmentId.localeCompare(b.appointmentId))
        preview.slots.push({ slot, roleKey: executor.roleKey, label: { ...label, en_US: label.en_US }, candidates })
        const requested = input.appointmentIds?.[slot]
        const choice = requested
            ? candidates.find((row) => row.appointmentId === requested)
            : candidates.length === 1
              ? candidates[0]
              : undefined
        if (!choice) {
            preview.issues.push({
                code: !candidates.length
                    ? 'ROLE_UNAVAILABLE'
                    : requested
                      ? 'SELECTION_INVALID'
                      : 'APPOINTMENT_REQUIRED',
                slot
            })
            continue
        }
        add(visible.get(choice.xpertId)!)
        preview.appointmentIds[slot] = choice.appointmentId
        assistants[slot] = { xpertId: choice.xpertId, appointmentId: choice.appointmentId }
    }
    if (!('requestId' in input)) return
    // No project-scoped Runtime can be verified before creation.
    if (form.runtimeSlots?.length) {
        preview.issues.push({ code: 'TARGET_UNAVAILABLE' })
        return
    }
    const effective = defaults.form!
    const settings: ProjectSetupInitialSettings = input.initialSettings ?? {
        parameters: Object.fromEntries(effective.parameters.map((field) => [field.key, binding.parameters[field.key]])),
        ...(effective.nativeModelBudget ? { nativeModelBudget: binding.limits?.nativeModelBudget } : {})
    }
    const requestId = configurationId(preview.projectId, input.requestId)
    preview.initialPipeline = {
        form: effective,
        settings,
        expectedBindingId: pipelineIdentity({ actor, projectId: preview.projectId }, 'binding', requestId)
    }
    if (!preview.issues.length) {
        try {
            const config = configureProjectPipelineFromForm(defaults.configuration, effective, {
                ...settings,
                assistants
            })
            preview.initialPipeline.expectedConfigurationDigest = pipelineDigest({
                template: config.template,
                binding: config.binding
            })
        } catch {
            preview.issues.push({ code: 'SELECTION_INVALID' })
        }
    }
}
