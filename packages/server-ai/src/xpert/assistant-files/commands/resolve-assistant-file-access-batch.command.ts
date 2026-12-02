import { Command } from '@nestjs/cqrs'
import type { AssistantFileAccess } from './assistant-file-access.types'

/**
 * Discover which published Assistants in the current organization grant the current user runtime file access.
 * The result contains only authorized candidates, each with its own file scope and capabilities.
 */
export class ResolveAssistantFileAccessBatchCommand extends Command<Map<string, AssistantFileAccess>> {
    constructor(readonly assistantIds: string[]) {
        super()
    }
}
