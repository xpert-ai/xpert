import { Command } from '@nestjs/cqrs'
import type { TXpertProjectSkills } from '@xpert-ai/contracts'
export type ManagedProjectRuntimeSkill = TXpertProjectSkills['items'][number] & { localPath: string }

/** Resolve current adopted files and record version references privately for a native execution.
 * Reapply Project access/enabled state; require a new execution after an adopted version changes. */
export class ResolveManagedProjectSkillsCommand extends Command<ManagedProjectRuntimeSkill[]> {
    constructor(
        readonly projectId: string,
        readonly executionId: string,
        readonly skillIds?: string[]
    ) {
        super()
    }
}
