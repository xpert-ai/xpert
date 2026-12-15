import { WorkerProgressQuery } from '../index'
import { QueryHandler } from '@nestjs/cqrs'
import { RequestContext, isAgentInvocationTerminal } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { AgentInvocationEntity } from '../../../../agent-invocation/invocation.entity'
import { InvocationActivityService } from '../../../../agent-invocation/activity/activity.service'
import { NativeAgentInvocationReader } from '../../../../agent-invocation/native-invocation-reader'
import { AgentRuntimeDelivery, AgentRuntimeInbox } from '../../../../handoff/runtime-messaging/runtime-message.entity'
import { isBackgroundWorker } from '../../background-strategy'
import { runtimeObservationEvent } from '../../../../handoff/runtime-messaging/runtime-message-outbox'
import { agentRuntimeEventMessageId } from '@xpert-ai/plugin-sdk'

@QueryHandler(WorkerProgressQuery)
export class WorkerProgressHandler {
    constructor(
        private readonly db: DataSource,
        private readonly reader: NativeAgentInvocationReader,
        private readonly activity: InvocationActivityService
    ) {}
    async execute({ id, threadId, restricted }: WorkerProgressQuery) {
        const owner = {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            ownerId: RequestContext.currentUserId()
        }
        if (!owner.tenantId || !owner.organizationId || !owner.ownerId) return
        const row = await this.db.getRepository(AgentInvocationEntity).findOneBy({ id, ...owner })
        if (
            !row ||
            row.providerSource.kind !== 'builtin' ||
            !isBackgroundWorker(row.invocation) ||
            row.invocation.request.dispatch.replyTo.threadId !== threadId
        )
            return
        const invocation = await this.reader.inspect(row.invocation)
        let notification: string =
            invocation.status === 'waiting' ? 'waiting' : invocation.status === 'unknown' ? 'unknown' : 'running'
        if (isAgentInvocationTerminal(invocation.status)) {
            const event = runtimeObservationEvent(invocation)
            const key = { ...owner, invocationId: id, messageId: agentRuntimeEventMessageId(event) }
            const inbox = await this.db.getRepository(AgentRuntimeInbox).findOneBy(key)
            const state = inbox?.state ?? (await this.db.getRepository(AgentRuntimeDelivery).findOneBy(key))?.state
            notification =
                state === 'processed' ? 'received' : state === 'failed' || state === 'blocked' ? 'blocked' : 'pending'
        }
        // Never return the private job, tool arguments, outputs, model thinking or prompt to this endpoint.
        const page = await this.activity.page(invocation, 0, 100)
        const items = page.items
            .sort((a, b) => a.firstSeq - b.firstSeq)
            .map(({ id, content }) => {
                if (content.kind === 'tool')
                    return {
                        id,
                        kind: 'tool',
                        name: restricted ? 'Tool' : (content.name ?? 'Tool'),
                        status: content.status
                    }
                if (content.kind === 'message' && !restricted) return { id, kind: 'message', text: content.text }
                return null
            })
            .filter(Boolean)
        return { notification, items, incomplete: page.hasMore || page.state === 'expired' || page.gaps.length > 0 }
    }
}
