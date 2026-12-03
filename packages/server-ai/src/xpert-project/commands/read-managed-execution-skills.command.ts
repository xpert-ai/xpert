import { Command } from '@nestjs/cqrs'
import type { TXpertProjectSkills } from '@xpert-ai/contracts'

/** Read existing version bindings when checking feedback against an execution.
 * Requires Project read access; never creates evidence or restores files.
 * Paths identify current workarea locations; historical bytes belong to platform snapshot storage. */
export class ReadManagedExecutionSkillsCommand extends Command<TXpertProjectSkills['items']> {
    constructor(
        readonly projectId: string,
        readonly executionId: string
    ) {
        super()
    }
}
