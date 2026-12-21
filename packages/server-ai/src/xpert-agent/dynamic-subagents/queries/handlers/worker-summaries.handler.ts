// Each read re-authorizes the caller. Only the committed row at the captured
// waterline may become a preview; private payloads and expired content stay out.
import { QueryHandler } from '@nestjs/cqrs'
import { DataSource, In } from 'typeorm'
import { executionActivityItemSchema, type TChatAgentRunSummary } from '@xpert-ai/contracts'
import { RequestContext, agentRuntimeEventMessageId, isAgentInvocationTerminal } from '@xpert-ai/plugin-sdk'
import { AgentInvocationEntity } from '../../../../agent-invocation/invocation.entity'
import { InvocationActivityItem, InvocationActivityState } from '../../../../agent-invocation/activity/activity.entity'
import { NativeAgentInvocationReader } from '../../../../agent-invocation/native-invocation-reader'
import { AgentRuntimeDelivery, AgentRuntimeInbox } from '../../../../handoff/runtime-messaging/runtime-message.entity'
import { runtimeObservationEvent } from '../../../../handoff/runtime-messaging/runtime-message-outbox'
import { isBackgroundWorker } from '../../background-strategy'
import { WorkerSummariesQuery } from '../index'

export type WorkerPreview = {
    notification: string
    continuationExecutionId?: string
    transcriptVersion: number
    lastActivity?: TChatAgentRunSummary['lastActivity']
}

@QueryHandler(WorkerSummariesQuery)
export class WorkerSummariesHandler {
    constructor(
        private readonly db: DataSource,
        private readonly reader: NativeAgentInvocationReader
    ) {}

    async execute({ ids, threadId, restricted }: WorkerSummariesQuery) {
        const result = new Map<string, WorkerPreview>()
        const scope = { tenantId: RequestContext.currentTenantId(), organizationId: RequestContext.getOrganizationId() }
        const owner = { ...scope, ownerId: RequestContext.currentUserId() }
        if (!ids.length || !owner.tenantId || !owner.organizationId || !owner.ownerId) return result
        const rows = await this.db.getRepository(AgentInvocationEntity).find({
            where: { ...owner, id: In(ids) },
            select: ['id', 'providerSource', 'invocation']
        })
        const checked = new Set<string>()
        const terminal = new Map<string, { messageId: string; revision: number }>()
        for (const { id, invocation, providerSource } of rows) {
            if (
                providerSource.kind !== 'builtin' ||
                invocation.id !== id ||
                !isBackgroundWorker(invocation) ||
                invocation.request.dispatch.replyTo.threadId !== threadId ||
                invocation.scope.organizationId !== scope.organizationId ||
                invocation.scope.tenantId !== scope.tenantId ||
                invocation.scope.userId !== owner.ownerId
            )
                continue
            // Native authorization depends on the complete scope and target. Never share it across requests.
            const key = JSON.stringify([invocation.scope, invocation.request.target])
            if (!checked.has(key)) {
                await this.reader.inspect(invocation)
                checked.add(key)
            }
            const event = isAgentInvocationTerminal(invocation.status) && runtimeObservationEvent(invocation)
            if (event && event.kind === 'result')
                terminal.set(id, { messageId: agentRuntimeEventMessageId(event), revision: event.revision })
            const notification = event
                ? 'pending'
                : invocation.status === 'waiting'
                  ? 'waiting'
                  : invocation.status === 'unknown'
                    ? 'unknown'
                    : 'running'
            result.set(id, { notification, transcriptVersion: 1 })
        }
        if (!result.size) return result
        if (terminal.size) {
            const where = Array.from(terminal, ([invocationId, { messageId }]) => ({
                ...owner,
                invocationId,
                messageId
            }))
            const [inbox, deliveries] = await Promise.all([
                this.db
                    .getRepository(AgentRuntimeInbox)
                    .find({ where, select: ['invocationId', 'state', 'phase', 'claim'] }),
                this.db.getRepository(AgentRuntimeDelivery).find({ where, select: ['invocationId', 'state'] })
            ])
            // Only a started follow-up owns a new assistant turn. A synchronous wait
            // consumes the same result without creating a second conversation entry.
            for (const { invocationId, state, phase, claim } of inbox) {
                if (
                    phase === 'started' &&
                    (state === 'processing' || state === 'processed') &&
                    claim?.invocationId === invocationId &&
                    'resultRevision' in claim &&
                    claim.resultRevision === terminal.get(invocationId)?.revision &&
                    claim.recipient.threadId === threadId &&
                    claim.consumer.type === 'follow_up'
                ) {
                    result.get(invocationId).continuationExecutionId = claim.consumer.executionId
                }
            }
            for (const row of [...deliveries, ...inbox]) {
                result.get(row.invocationId).notification =
                    row.state === 'processed'
                        ? 'received'
                        : row.state === 'failed' || row.state === 'blocked'
                          ? 'blocked'
                          : 'pending'
            }
        }
        const states = await this.db.getRepository(InvocationActivityState).find({
            where: { ...scope, id: In([...result.keys()]) },
            select: ['id', 'seq', 'expired', 'expiresAt']
        })
        const current = states.filter(
            (s) => s.seq > 0 && !s.expired && (!s.expiresAt || s.expiresAt.getTime() > Date.now())
        )
        if (!current.length) return result
        const records = await this.db.getRepository(InvocationActivityItem).find({
            where: current.map((s) => ({ ...scope, invocationId: s.id, seq: s.seq })),
            select: ['invocationId', 'seq', 'item', 'createdAt']
        })
        for (const row of records) {
            const item = executionActivityItemSchema.parse(row.item).content
            const info = result.get(row.invocationId)
            info.transcriptVersion = row.seq + 1
            const createdAt = row.createdAt.toISOString()
            if (item.kind === 'tool')
                info.lastActivity = {
                    type: 'tool',
                    preview: restricted ? 'Tool' : (item.name ?? 'Tool').slice(0, 240),
                    createdAt
                }
            if (item.kind === 'message' && !restricted && item.text.trim())
                info.lastActivity = { type: 'message', preview: item.text.trim().slice(0, 240), createdAt }
        }
        return result
    }
}
