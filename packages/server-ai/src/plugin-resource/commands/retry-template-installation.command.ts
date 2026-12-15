import { Command } from '@nestjs/cqrs'
import type { TemplateInstallation } from '@xpert-ai/contracts'
import type { TemplateInstallationAttempt } from '../queries/index'

/**
 * Retry only the explicitly approved attempt. The installation owner rechecks the
 * current author, source and attempt before dispatching any further work.
 */
export class RetryTemplateInstallationCommand extends Command<TemplateInstallation> {
    constructor(
        readonly id: string,
        readonly keyPrefix: string,
        readonly reviewed: TemplateInstallationAttempt
    ) {
        super()
    }
}
