import { ForbiddenException } from '@nestjs/common'
import type { CommandBus } from '@nestjs/cqrs'
import type { AgentEventContext, EventDecision, PluginAgentEventSource } from '@xpert-ai/plugin-sdk'
import { DeliverGroupEvent } from '../chat-group/group-event.command'
import type { AgentEventBinding } from './agent-event.entity'
import type { AgentEventStore, EventClaim } from './agent-event.store'

/** A group step belongs to the original receipt and lease. Completed receipts are never scanned or reopened. */
export async function continueGroupDelivery(input: {
    binding: AgentEventBinding
    claim: EventClaim
    decision: EventDecision
    context: AgentEventContext
    source: PluginAgentEventSource
    store: Pick<AgentEventStore, 'checkpoint'>
    commands: Pick<CommandBus, 'execute'>
}) {
    const { binding, claim, decision, context, source, store, commands } = input
    const route = binding.groupTarget
    if (!claim.handledDecision && (decision.status !== 'handled' || !route || route.revision !== binding.revision))
        return
    if (
        !binding.capture ||
        !route ||
        route.revision !== binding.revision ||
        decision.status !== 'handled' ||
        !source.describe ||
        !(Date.parse(claim.event.occurredAt) >= Date.parse(route.since))
    )
        throw new ForbiddenException('group_target_unavailable')
    if (!claim.handledDecision && !(await store.checkpoint(claim, decision)))
        throw new ForbiddenException('group_lease_expired')
    context.signal.throwIfAborted()
    const description = await source.describe(context, claim.event, decision)
    if (!description) throw new ForbiddenException('group_target_unavailable')
    context.signal.throwIfAborted()
    await commands.execute(new DeliverGroupEvent(binding, claim, description, context.signal))
}
