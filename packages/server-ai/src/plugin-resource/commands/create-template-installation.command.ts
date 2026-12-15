import { Command } from '@nestjs/cqrs'
import type { TemplateInstallation, TemplateInstallationInput } from '@xpert-ai/contracts'
import type { TemplateInstallationPreview } from '../queries/index'

/**
 * Start or recover a durable installation as the current workspace author.
 * Reuse the same key only for the same intent. A replay never retries a failed attempt.
 */
export class CreateTemplateInstallationCommand extends Command<TemplateInstallation> {
    constructor(
        readonly input: TemplateInstallationInput,
        readonly approved?: TemplateInstallationPreview
    ) {
        super()
    }
}
