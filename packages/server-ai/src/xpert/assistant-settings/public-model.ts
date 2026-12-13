import type { TCopilotModel } from '@xpert-ai/contracts'

export function publicModel(value?: TCopilotModel) {
    if (!value) return null
    const { copilotId, referencedId, modelType, model, options } = value
    return {
        copilotId: copilotId ?? undefined,
        referencedId: referencedId ?? undefined,
        modelType: modelType ?? undefined,
        model: model ?? undefined,
        options: options ?? undefined
    }
}
