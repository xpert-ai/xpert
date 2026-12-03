import { z } from 'zod/v3'
import { gitChangeRequestSchema } from '@xpert-ai/contracts'
import type { ManagedSkill } from './skill-governance.entities'

// Evolution stores scalar candidate inputs. Decode the provider-neutral receipt once at that boundary.
const encodedChangeRequest = z.string().transform((value, ctx) => {
    try {
        return gitChangeRequestSchema.nullable().parse(JSON.parse(value))
    } catch {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid Git change request' })
        return z.NEVER
    }
})
export const skillEvolutionInputSchema = z
    .object({
        skillId: z.string().uuid(),
        snapshotId: z.string().uuid(),
        baselineSnapshotId: z.string().uuid(),
        suiteId: z.string().uuid(),
        revision: z.number().int().positive(),
        changeRequest: encodedChangeRequest.optional(),
        /** Historical candidates identified a GitHub pull request with this numeric field. */
        pullRequest: z.number().int().nonnegative().default(0),
        requestIds: z.array(z.string().uuid())
    })
    .strict()

export function currentSkillChangeRequest(skill: ManagedSkill) {
    if (skill.changeRequest) return gitChangeRequestSchema.parse(skill.changeRequest)
    if (!skill.pullRequest) return null
    // These persisted legacy columns predate provider-neutral receipts and represent GitHub only.
    return gitChangeRequestSchema.parse({
        provider: 'github',
        repositoryId: skill.repositoryId,
        externalId: String(skill.pullRequest),
        displayId: `#${skill.pullRequest}`,
        url: skill.pullRequestUrl
    })
}
