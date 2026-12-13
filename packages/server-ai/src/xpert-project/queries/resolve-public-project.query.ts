import { Query } from '@nestjs/cqrs'
import { z } from 'zod/v3'

const id = z
    .string()
    .min(1)
    .refine((value) => value === value.trim())
export const publicProjectScopeSchema = z.object({ tenantId: id, organizationId: id, projectId: id }).strict()
export type PublicProjectScope = z.infer<typeof publicProjectScopeSchema>

/** Recheck a project's current visibility within the authenticated credential's persisted scope. */
export class ResolvePublicProjectQuery extends Query<PublicProjectScope | null> {
    constructor(
        readonly projectId: string,
        readonly tenantId: string,
        readonly organizationId: string
    ) {
        super()
    }
}
