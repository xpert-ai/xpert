import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { Between, type DataSource } from 'typeorm'
import { z } from 'zod'
import { XpertAgentExecutionStatusEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { CopilotCheckpoint } from '../../copilot-checkpoint/copilot-checkpoint.entity'
import { projectCheckpoint } from './checkpoint-projection'
import type { CheckpointData, CheckpointIndex, CheckpointMark, CheckpointQuery } from './checkpoint.schema'

const maxMarks = 500
const meta = z.object({ step: z.number().int().optional() })
function decode(buffer: Uint8Array): unknown {
    return JSON.parse(Buffer.from(buffer).toString('utf8'))
}

// Never walk past this execution's time window or cross over to another fork.
export function checkpointChain(
    rows: Pick<CopilotCheckpoint, 'checkpoint_id' | 'parent_id' | 'createdAt' | 'metadata'>[],
    head?: string | null
) {
    const lookup = new Map(rows.map((row) => [row.checkpoint_id, row]))
    const marks: CheckpointMark[] = []
    let row = head ? lookup.get(head) : undefined
    while (row && marks.length < maxMarks) {
        let step: number | undefined
        try {
            step = meta.safeParse(decode(row.metadata)).data?.step
        } catch {
            /* Legacy metadata may have no step. */
        }
        marks.push({ id: row.checkpoint_id, at: row.createdAt.getTime(), step })
        lookup.delete(row.checkpoint_id)
        row = row.parent_id ? lookup.get(row.parent_id) : undefined
    }
    marks.reverse()
    for (let i = 1; i < marks.length; i++) marks[i].parent = marks[i - 1].id
    return marks
}

// Called only after the view authorized the visible reply and verified the selected run's ancestry.
export async function readCheckpoints(
    db: DataSource,
    context: XpertResolvedViewHostContext,
    query: CheckpointQuery,
    root: boolean,
    active: boolean
): Promise<CheckpointIndex | CheckpointData> {
    if (!context.organizationId || !context.userId) throw new ForbiddenException()
    const identity = { tenantId: context.tenantId, organizationId: context.organizationId, createdById: context.userId }
    const run = await db.getRepository(XpertAgentExecution).findOne({
        where: { ...identity, id: query.executionId, threadId: query.threadId },
        select: { id: true, createdAt: true, completedAt: true, checkpointNs: true, checkpointId: true, status: true }
    })
    if (!run?.createdAt) throw new ForbiddenException()
    const namespace = run.checkpointNs ?? ''
    const index: CheckpointIndex = { executionId: run.id, namespace, marks: [], truncated: false }
    const live = active && run.status === XpertAgentExecutionStatusEnum.RUNNING && !run.completedAt
    if ((!run.completedAt && !live) || (!root && !namespace) || (!run.checkpointId && !live)) {
        if (query.checkpointId) throw new NotFoundException()
        return index
    }
    const where = {
        ...identity,
        thread_id: query.threadId,
        checkpoint_ns: namespace,
        type: 'json',
        createdAt: Between(run.createdAt, run.completedAt ?? new Date())
    }
    const repository = db.getRepository(CopilotCheckpoint)
    const rows = await repository.find({
        where,
        select: { checkpoint_id: true, parent_id: true, createdAt: true, metadata: true },
        order: { createdAt: 'DESC', checkpoint_id: 'DESC' },
        take: maxMarks + 1
    })
    index.marks = checkpointChain(rows, live ? rows[0]?.checkpoint_id : run.checkpointId)
    index.truncated = rows.length > maxMarks
    if (!query.checkpointId) return index
    if (!index.marks.some((m) => m.id === query.checkpointId)) throw new NotFoundException()
    const snapshot = await repository.findOne({
        where: { ...where, checkpoint_id: query.checkpointId },
        select: { checkpoint_id: true, checkpoint: true }
    })
    if (!snapshot) throw new NotFoundException()
    try {
        return { executionId: run.id, id: snapshot.checkpoint_id, ...projectCheckpoint(decode(snapshot.checkpoint)) }
    } catch {
        throw new NotFoundException()
    }
}
