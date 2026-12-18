import { z } from 'zod/v3'

export const activityQuery = z
    .object({
        assistant: z.string().uuid().optional(),
        scope: z.enum(['mine', 'projects']).default('mine'),
        mode: z.enum(['current', 'history', 'badges']).default('current'),
        role: z.enum(['all', 'owner', 'executor']).default('all'),
        filter: z
            .enum([
                'all',
                'attention',
                'running',
                'waiting',
                'unknown',
                'service',
                'invocation',
                'pipeline',
                'thread',
                'task'
            ])
            .default('all'),
        search: z.string().trim().max(160).default(''),
        page: z.coerce.number().int().min(1).max(10000).default(1),
        selected: z.string().max(200).optional()
    })
    .strict()
    .refine((q) => !q.assistant || q.scope === 'mine')
export type ActivityQuery = z.output<typeof activityQuery>

export function selectedExecution(selection?: string) {
    if (!selection?.startsWith('execution/')) return undefined
    const parsed = z.string().uuid().safeParse(selection.slice('execution/'.length))
    return parsed.success ? parsed.data : undefined
}
