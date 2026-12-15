import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import {
    RequestContext,
    WidgetActionProvider,
    type IWidgetActionProvider,
    type WidgetActionContext
} from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { RunCreateStreamCommand } from '../../ai/commands/run-create-stream.command'
import { AssertChatConversationAccessQuery } from '../../chat-conversation/queries/conversation-assert-access.query'
import { accessCheckpoint, type McpAccessResume } from './access-resume'
import { provider } from './access-widget'
import { McpAccessWidgets, type StoredOffer, type Decision } from './access-widgets'
import { McpAccessWorkflow, selection, type Action } from './access-workflow'

const refresh = { refresh: 'thread' } as const

@WidgetActionProvider(provider)
@Injectable()
export class McpAccessActions implements IWidgetActionProvider {
    private readonly logger = new Logger(McpAccessActions.name)
    constructor(
        private readonly cards: McpAccessWidgets,
        private readonly workflow: McpAccessWorkflow,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}
    readonly actions = {
        configure: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'configure') },
        save: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'save') },
        continue: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'continue') },
        check: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'check') },
        cancel: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'cancel') },
        resume: { execute: (ctx: WidgetActionContext) => this.submit(ctx, 'resume') }
    }

    // Only the signed-in host may retrieve a redirect or open the existing Connector UI.
    // The callback is a hint to recheck the grant, never a claim that authorization succeeded.
    async browser(assistant: string, id: string, nonce: string, returned: boolean) {
        const card = await this.cards.require(id, nonce)
        if (
            RequestContext.currentApiPrincipal() ||
            card.scope.xpertId !== assistant ||
            card.busy ||
            card.step.kind !== 'login' ||
            !card.launch ||
            !card.messageId
        )
            throw new ForbiddenException()
        await this.queries.execute(new AssertChatConversationAccessQuery({ threadId: card.threadId }, 'contribute'))
        if (returned)
            return this.submit(
                { threadId: card.threadId, messageId: card.messageId, widgetId: id, fields: { nonce } },
                'check'
            )
        await accessCheckpoint(this.queries, card.threadId, id)
        const service = await this.workflow.service(card)
        // A prior consent must not open a stale authorization URL after the service changes.
        if ((await this.workflow.loginState(card, service)) !== 'pending') throw new ConflictException()
        return 'url' in card.launch ? { url: card.launch.url } : { bindingId: card.launch.bindingId }
    }

    private async submit(ctx: WidgetActionContext, action: Action) {
        const offer = await this.cards.require(ctx.widgetId, ctx.fields.nonce)
        if (offer.threadId !== ctx.threadId || (offer.messageId && offer.messageId !== ctx.messageId))
            throw new ConflictException()
        const choice = selection(offer, action, ctx.fields)
        const checkpoint = await accessCheckpoint(this.queries, offer.threadId, offer.id)
        if (offer.decision) {
            const claimed = await this.cards.change(offer, { busy: true })
            return this.resume(claimed, checkpoint)
        }

        // Cancellation has no authoring side effects. Keep it available when the target was
        // removed or permissions changed while the owner had the card open.
        if (action === 'cancel') {
            const claimed = await this.cards.change(offer, { busy: true, messageId: ctx.messageId })
            await this.workflow.discard(offer)
            return this.resume(await this.record(claimed, { status: 'cancelled' }), checkpoint)
        }

        // First check the original Assistant audience and real membership. For an accepted card only,
        // resolve the stored actor again so authoring uses their own grants, never the synthetic Assistant key.
        const { tenantId, organizationId, userId } = offer.scope
        await this.workflow.service(offer)
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ kind: 'user', tenantId, organizationId, userId })
        )
        const updated = await runWithExecutionIdentity(identity, async () => {
            const entry = await this.workflow.service(offer)
            const status =
                action === 'check' ? await this.workflow.loginState(offer, entry).catch(() => 'error') : undefined
            const claimed = await this.cards.change(offer, { busy: true, messageId: ctx.messageId })
            const transition = await this.workflow
                .advance(offer, entry, choice, status)
                .catch((): Decision => ({ status: 'failed', reason: 'unavailable' }))
            if ('status' in transition) return this.record(claimed, transition)
            return this.cards.change(claimed, {
                busy: false,
                issue: transition.issue,
                step: transition.step,
                input: transition.input,
                launch: transition.launch
            })
        })
        if (updated.decision) return this.resume(updated, checkpoint)
        return refresh
    }

    // Persist completion before starting the run. If run admission fails, a retry can
    // only resume this receipt; it cannot create the same toolset a second time.
    private record(claimed: StoredOffer, decision: Decision) {
        return this.cards.change(claimed, {
            decision,
            receipt: randomUUID(),
            input: undefined,
            launch: undefined,
            issue: undefined,
            step: { kind: 'resume' }
        })
    }

    private async resume(offer: StoredOffer, checkpoint: McpAccessResume) {
        try {
            const { stream } = await this.commands.execute(
                new RunCreateStreamCommand(
                    offer.threadId,
                    {
                        assistant_id: offer.scope.xpertId,
                        stream_mode: ['values'],
                        stream_subgraphs: true,
                        on_disconnect: 'continue',
                        multitask_strategy: 'reject',
                        if_not_exists: 'reject',
                        input: {
                            action: 'resume',
                            target: { aiMessageId: offer.messageId },
                            decision: {
                                type: 'confirm',
                                payload: { [checkpoint.interruptId]: { receipt: offer.receipt } }
                            }
                        }
                    },
                    undefined,
                    undefined,
                    checkpoint
                )
            )
            stream.subscribe({ error: () => this.logger.warn('MCP continuation stream failed') })
        } catch {
            await this.cards.change(offer, { busy: false })
            return refresh
        }
        await this.cards.change(offer, {
            busy: false,
            step: { kind: offer.decision.status },
            issue: offer.decision.status === 'failed' ? offer.decision.reason : undefined
        })
        return refresh
    }
}
