import { publicTaskTitle } from '../agent/delegation-title'
import { z } from 'zod/v3'

// Only these fields may leave execution metadata for the display snapshot.
// Missing or unknown kinds retain the legacy inline presentation.
const identity = z.object({
    worker: z
        .object({ context: z.enum(['fork', 'task']), returnMode: z.enum(['sync', 'async']) })
        .optional()
        .catch(undefined),
    taskTitle: z.unknown().transform(publicTaskTitle),
    invocationKind: z.enum(['sub_agent', 'external_assistant']),
    sourceToolCallId: z.string().min(1).optional().catch(undefined)
})

export function agentRunIdentity(metadata: unknown) {
    const result = identity.safeParse(metadata)
    if (!result.success) return
    const { worker, invocationKind, sourceToolCallId, taskTitle } = result.data
    return {
        invocationKind,
        ...(taskTitle ? { taskTitle } : {}),
        ...(sourceToolCallId ? { sourceToolCallId } : {}),
        ...(worker ? { worker: { context: worker.context, returnMode: worker.returnMode } } : {})
    }
}

export function runtimeSubAgentIdentity(metadata: unknown) {
    const fields = agentRunIdentity(metadata)
    return fields?.invocationKind === 'sub_agent' ? fields : undefined
}
