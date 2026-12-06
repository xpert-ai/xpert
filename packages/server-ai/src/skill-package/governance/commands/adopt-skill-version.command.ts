import { Command } from '@nestjs/cqrs'
import type { AdoptManagedSkill, TXpertProjectSkills } from '@xpert-ai/contracts'

/** Adopt a published skill in a business Project the caller may edit, without requiring engineering access.
 * Uses the Project binding revision and request ID to preserve local edits and make retries idempotent. */
export class AdoptSkillVersionCommand extends Command<TXpertProjectSkills['items'][number]> {
    constructor(
        readonly skillId: string,
        readonly input: AdoptManagedSkill
    ) {
        super()
    }
}
