import { z } from 'zod/v3'

const jsonValue = z.string().transform((value, context): unknown => {
    try {
        return JSON.parse(value)
    } catch {
        context.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid JSON' })
        return z.NEVER
    }
})
const relations = z.array(z.string().min(1))

// Only normalize relation options here; organizationId and $select keep their own pipes.
// Missing options must remain undefined, while explicit null/malformed options are rejected.
export const conversationDetailRelationsSchema = z
    .object({
        $relations: jsonValue.pipe(relations).optional(),
        data: jsonValue.pipe(z.object({ relations: relations.optional() }).strip()).optional()
    })
    .strip()
    .refine((query) => query.$relations === undefined || query.data?.relations === undefined)
    .transform((query) => query.$relations ?? query.data?.relations)

export type ConversationDetailRelations = z.output<typeof conversationDetailRelationsSchema>
