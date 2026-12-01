import { Command } from '@nestjs/cqrs'
import type { AssistantFileAccess, AssistantFileEntry, AssistantFileOperation } from './assistant-file-access.types'

/**
 * Resolve the current user's file scope and capabilities for one Assistant before a file operation.
 * The trusted caller selects the entry point. Runtime follows publication grants.
 * Authoring requires permission to edit the Assistant in its workspace.
 */
export class ResolveAssistantFileAccessCommand extends Command<AssistantFileAccess> {
    constructor(
        readonly assistantId: string,
        readonly operation: AssistantFileOperation,
        readonly entry: AssistantFileEntry
    ) {
        super()
    }
}
