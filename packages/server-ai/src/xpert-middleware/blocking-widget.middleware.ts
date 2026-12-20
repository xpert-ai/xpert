import { ToolMessage, isBaseMessage, isToolMessage } from '@langchain/core/messages'
import { pendingWidgetId } from '../chat-message/widgets/inline-widget-wait'
import { interrupt } from '@langchain/langgraph'
import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import type { TAgentMiddlewareMeta, TMessageContentWidget } from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    type AgentMiddleware,
    type IAgentMiddlewareContext,
    type IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { usesRuntimePresentation } from '../ai/runtime-presentation'
import {
    assertConversationTurnAccess,
    CONVERSATION_TURN,
    matchesConversationTurn,
    type ConversationMiddlewareContext,
    type ConversationTurn
} from '../chat-conversation/conversation-turn'
import { MessageWidgets } from '../chat-message/widgets/message-widgets'
import { builtinIcon } from '../shared/icons/builtin-icons'

const name = 'BlockingWidgetMiddleware'
// Client interrupt discriminator only. This is not a model-facing tool.
const widgetInteraction = 'widget_interaction'

// The caller only signals that a server action finished. Never accept its choice as the result.
export function widgetState(widget: TMessageContentWidget | undefined, provider: string) {
    const surfaces = widget?.data.widgets
    if (surfaces?.length !== 1) return null
    const surface = surfaces[0]
    if (surface.agentActions?.length) return null
    if (surface.serverActions?.length) {
        return surface.serverActions.includes(provider + '.cancel') ? 'pending' : null
    }
    return surface.name === 'submitted' || surface.name === 'cancelled' ? surface.name : null
}

@Injectable()
@AgentMiddlewareStrategy(name)
export class BlockingWidgetMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name,
        builtin: true,
        icon: { type: 'svg', value: builtinIcon('question') },
        label: { en_US: 'Wait for a message widget', zh_Hans: '等待消息卡片选择' },
        description: {
            en_US: 'Resume an issued interactive card in the same run.',
            zh_Hans: '等待当前消息内的交互卡片完成，继续原任务。'
        },
        configSchema: { type: 'object', properties: {}, additionalProperties: false }
    }
    constructor(
        private readonly db: DataSource,
        private readonly queries: QueryBus,
        private readonly widgets: MessageWidgets
    ) {}

    private async current(turn: ConversationTurn, widgetId: string) {
        await assertConversationTurnAccess(this.queries, turn)
        const rows: { messageId: string; provider: string }[] = await this.db.query(
            `SELECT w.message_id AS "messageId", w.provider FROM chat_message_widget_reference w
             JOIN chat_message m ON m.id=w.message_id
             WHERE w.widget_id=$1 AND w.thread_id=$2 AND m."conversationId"=$3 AND m."executionId"=$4
               AND m.role IN ('ai','assistant') LIMIT 2`,
            [widgetId, turn.threadId, turn.conversationId, turn.executionId]
        )
        if (rows.length !== 1) return null
        const { messageId, provider } = rows[0]
        const cards = await this.widgets.resolve(turn.threadId, [messageId], usesRuntimePresentation())
        const state = widgetState(
            cards.find((c) => c.messageId === messageId && c.widget.id === widgetId)?.widget,
            provider
        )
        return state && { state, messageId }
    }

    createMiddleware(
        _options: unknown,
        context: IAgentMiddlewareContext & ConversationMiddlewareContext
    ): AgentMiddleware {
        const turn = context[CONVERSATION_TURN]
        return {
            name,
            wrapToolCall: async (request, handler) => {
                // LangGraph re-enters the node with the same tool call on resume.
                // The tool reads its server-side decision before any business operation.
                const output = await handler(request)
                if (!isBaseMessage(output) || !isToolMessage(output)) return output
                const widgetId = pendingWidgetId(output.content)
                if (!widgetId) return output

                const call = request.toolCall
                const unavailable = (status: string) =>
                    new ToolMessage({
                        name: call.name,
                        tool_call_id: call.id,
                        content: JSON.stringify({ ok: false, status, executed: false })
                    })
                if (
                    !turn ||
                    !matchesConversationTurn(context, turn.executionId) ||
                    !call.id ||
                    output.tool_call_id !== call.id
                )
                    return unavailable('widget_unavailable')
                const offer = await this.current(turn, widgetId)
                if (!offer) return unavailable('widget_unavailable')
                if (offer.state === 'pending') {
                    interrupt({
                        clientToolCalls: [
                            { name: widgetInteraction, id: call.id, args: { widgetId, messageId: offer.messageId } }
                        ]
                    })
                    // A wake-up alone is never proof of a user's selection.
                    const updated = await this.current(turn, widgetId)
                    if (!updated || updated.messageId !== offer.messageId) return unavailable('widget_unavailable')
                    if (updated.state === 'pending') return unavailable('widget_still_pending')
                }
                // An action can win the race between publication and interrupt. Only
                // an explicitly unexecuted tool may be continued here, under the same ID.
                return handler(request)
            }
        }
    }
}
