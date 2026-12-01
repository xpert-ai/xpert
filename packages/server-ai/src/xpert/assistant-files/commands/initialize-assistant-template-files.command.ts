import { Command } from '@nestjs/cqrs'
import type { AssistantFileEntry } from './assistant-file-access.types'

/**
 * Prepare an Assistant's authorized file volume with the starter files declared by its installed template.
 * Initialization may be repeated during authoring or runtime and preserves existing user content.
 */
export class InitializeAssistantTemplateFilesCommand extends Command<void> {
    constructor(
        readonly assistantId: string,
        readonly entry: AssistantFileEntry
    ) {
        super()
    }
}
