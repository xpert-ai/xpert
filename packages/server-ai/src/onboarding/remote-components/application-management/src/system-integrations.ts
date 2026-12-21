import type {
    PluginApplicationSystemIntegrationRequirement as Requirement,
    PluginApplicationSystemIntegrationSelection as Selection
} from '@xpert-ai/contracts'

export function integrationChoice(selection: Selection): string {
    return selection.kind === 'integration'
        ? selection.integrationId
        : JSON.stringify([selection.transformerType, selection.transformerIntegration])
}

/** The only automatic first-time choice is the single eligible option for a required field. */
export function integrationSelections(requirements: Requirement[], choices: ReadonlyMap<string, string> = new Map()) {
    const entries: [string, Selection][] = []
    for (const requirement of requirements) {
        const { key, options, selected, optional } = requirement
        const match = (id?: string) => (id ? options.find((item) => integrationChoice(item) === id) : undefined)
        const option =
            match(choices.get(key)) ??
            match(selected && integrationChoice(selected)) ??
            (!optional && options.length === 1 ? options[0] : undefined)
        if (option)
            entries.push([
                key,
                option.kind === 'integration'
                    ? { kind: option.kind, integrationId: option.integrationId }
                    : {
                          kind: option.kind,
                          transformerType: option.transformerType,
                          transformerIntegration: option.transformerIntegration
                      }
            ])
    }
    return Object.fromEntries(entries)
}
