import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'
import type { TCopilotModel } from '@xpert-ai/contracts'

/** Trusted server inputs, separate from HTTP initialization DTOs and authorization. */
export interface ApplicationInstallOptions {
    /** An existing delivery can only provision its originally bound installation. */
    expectedInstallationId?: string
    primaryModel?: TCopilotModel
    visionModel?: TCopilotModel
    knowledgebaseBindings?: ReadonlyMap<string, string>
    toolsetSourceIds?: readonly string[]
}

export function assertExpectedInstallation(options: ApplicationInstallOptions, installation?: { id?: string } | null) {
    if (options.expectedInstallationId && installation?.id !== options.expectedInstallationId)
        throw new ConflictException(t('server-ai:Error.ApplicationSetupConflict'))
}

/** Organization setup does not display screenshots or offer plugin updates. */
export interface ApplicationReadOptions {
    setup?: boolean
}
