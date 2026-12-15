// Check both before performing an action and again under the run lock. A card left open
// in another tab must never resume a later approval on the same thread.
import type { CheckpointTuple } from '@langchain/langgraph-checkpoint'
import { ConflictException } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { z } from 'zod/v3'
import { CopilotCheckpointGetTupleQuery } from '../../copilot-checkpoint/queries/get-tuple.query'

const pending = z.object({
    id: z.string().min(1),
    value: z.object({ type: z.literal('mcp_access'), widgetId: z.string().uuid() })
})
export type McpAccessResume = { widgetId: string; checkpointId: string; interruptId: string }

export async function accessCheckpoint(
    queries: Pick<QueryBus, 'execute'>,
    threadId: string,
    widgetId: string,
    expected?: McpAccessResume
): Promise<McpAccessResume> {
    const tuple = await queries.execute<CopilotCheckpointGetTupleQuery, CheckpointTuple | undefined>(
        new CopilotCheckpointGetTupleQuery({ thread_id: threadId, checkpoint_ns: '' })
    )
    for (const [, channel, value] of tuple?.pendingWrites ?? []) {
        if (channel !== '__interrupt__') continue
        for (const raw of Array.isArray(value) ? value : [value]) {
            const parsed = pending.safeParse(raw)
            if (!parsed.success || parsed.data.value.widgetId !== widgetId) continue
            const interruptId = parsed.data.id
            const checkpointId = tuple.checkpoint.id
            if (expected && (expected.checkpointId !== checkpointId || expected.interruptId !== interruptId))
                throw new ConflictException()
            return { widgetId, checkpointId, interruptId }
        }
    }
    throw new ConflictException()
}
