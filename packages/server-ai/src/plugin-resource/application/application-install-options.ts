import type { TCopilotModel } from '@xpert-ai/contracts'

/** Trusted server inputs, separate from HTTP initialization DTOs and authorization. */
export interface ApplicationInstallOptions {
    primaryModel?: TCopilotModel
    visionModel?: TCopilotModel
    knowledgebaseBindings?: ReadonlyMap<string, string>
    toolsetSourceIds?: readonly string[]
}

/** Organization setup does not display screenshots or offer plugin updates. */
export interface ApplicationReadOptions {
    setup?: boolean
}
