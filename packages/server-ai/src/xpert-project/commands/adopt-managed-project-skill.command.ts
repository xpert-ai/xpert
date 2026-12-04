import { Command } from '@nestjs/cqrs'
import type { TXpertProjectSkills } from '@xpert-ai/contracts'
import type { SkillVersionBinding } from '@xpert-ai/contracts'
import type { SkillPackageBytes } from '../../skill-package/governance/package-snapshot'

export type ManagedProjectSkillAdoption = {
    binding: SkillVersionBinding
    bundle: SkillPackageBytes
    expectedRevision: number
    name: string
    description: string
    version: string
}

/** Adopt an already approved, published package in a Project the caller may edit.
 * Governance callers validate publication and supply the expected Project revision. */
export class AdoptManagedProjectSkillCommand extends Command<TXpertProjectSkills['items'][number]> {
    constructor(
        readonly projectId: string,
        readonly input: ManagedProjectSkillAdoption
    ) {
        super()
    }
}
