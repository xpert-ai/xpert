import { z } from 'zod'

export const treeParameters = z
    .object({
        operation: z.literal('conversation-tree'),
        projectId: z.string().uuid(),
        conversationId: z.string().uuid(),
        section: z.enum([
            'overview',
            'tasks',
            'attempts',
            'attempt-children',
            'executions',
            'children',
            'outputs',
            'pending'
        ]),
        parentId: z.string().uuid().optional()
    })
    .strict()
    .superRefine((value, context) => {
        if (['attempts', 'attempt-children', 'children'].includes(value.section) !== !!value.parentId)
            context.addIssue({ code: 'custom', path: ['parentId'], message: 'Invalid parent' })
    })
export type TreeParameters = z.infer<typeof treeParameters>
export const treeNode = z.object({
    id: z.string().max(256),
    kind: z.enum(['tasks', 'executions', 'outputs', 'pending', 'task', 'attempt', 'execution', 'output', 'attention']),
    title: z.string(),
    status: z.string().nullish(),
    updatedAt: z.string().nullish(),
    expandable: z.boolean(),
    count: z.number().int().nonnegative().nullable().optional(),
    relations: z.array(z.string()).optional(),
    attempt: z.number().optional(),
    executionId: z.string().nullish(),
    threadId: z.string().nullish(),
    messageId: z.string().nullish(),
    outputKind: z.string().optional(),
    versionId: z.string().optional(),
    resourceType: z.enum(['artifact', 'workspace_file', 'url']).optional()
})
export type TreeNode = z.infer<typeof treeNode>
export const treePage = z.object({
    items: z.array(treeNode),
    nextCursor: z.string().nullable(),
    coverage: z.enum(['recorded_outputs', 'current_thread']).optional()
})
export type TreePage = z.infer<typeof treePage>

// UI state is opaque to domain queries, bounded and validated before restoration.
export const treeStateSchema = z
    .object({
        expanded: z.array(z.string().max(220)).max(100).default([]),
        pages: z.record(z.string().max(220), z.number().int().min(1).max(100)).default({}),
        projectPages: z.record(z.string().uuid(), z.number().int().min(1).max(100)).default({})
    })
    .strict()
export function parseTreeState(value?: string) {
    try {
        return treeStateSchema.parse(value ? JSON.parse(value) : {})
    } catch {
        return treeStateSchema.parse({})
    }
}
