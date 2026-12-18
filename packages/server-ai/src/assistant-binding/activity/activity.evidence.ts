import { z } from 'zod/v3'
import { redactCredentials } from '../../shared/redact-credentials'

// Keep execution handles, directories, raw prompts and input arguments out of the center.
export const activityEvidence = z.object({
    execution: z.object({
        id: z.string(),
        error: z.string().transform(redactCredentials).nullish(),
        progress: z
            .object({
                observedAt: z.string().nullish(),
                attention: z.object({ summary: z.string().transform(redactCredentials) }).nullish()
            })
            .nullish()
    }),
    activity: z.object({
        state: z.string(),
        gaps: z.array(z.string()),
        hasMore: z.boolean(),
        nextCursor: z.number(),
        items: z.array(
            z.object({
                seq: z.number(),
                occurredAt: z.string().nullish(),
                observedAt: z.string(),
                content: z.object({
                    kind: z.string(),
                    name: z.string().nullish(),
                    status: z.string().nullish(),
                    output: z
                        .string()
                        .transform((v) => redactCredentials(v).slice(0, 2048))
                        .nullish(),
                    truncated: z.boolean().optional(),
                    detail: z
                        .object({
                            type: z.string(),
                            exitCode: z.number().nullish(),
                            files: z
                                .array(
                                    z.object({
                                        path: z
                                            .string()
                                            .transform((value) =>
                                                /^(?:[a-z]:[\\/]|[\\/]|~[\\/])/i.test(value)
                                                    ? (value.split(/[\\/]/).at(-1) ?? '')
                                                    : value
                                            ),
                                        change: z.string()
                                    })
                                )
                                .optional()
                        })
                        .nullish()
                })
            })
        )
    })
})
