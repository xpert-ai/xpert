import { notificationKey, OUTBOX_FEATURE } from './rules.schema'
import { t } from 'i18next'
import { tool } from '@langchain/core/tools'
import { HttpException, Injectable } from '@nestjs/common'
import { getToolCallIdFromConfig, type TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import { AgentMiddlewareStrategy, type IAgentMiddlewareStrategy } from '@xpert-ai/plugin-sdk'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { AGENT_OUTBOX, sendNotificationToolInput } from './agent-outbox.schema'
import { AgentOutboxService, type AgentOutboxContext } from './agent-outbox.service'

const toolName = 'send_notification'
export const outboxLabel = { en_US: 'Agent Outbox', zh_Hans: 'Agent 发件箱' }
export const outboxDescription = {
    en_US: 'Send personal reminders or notify approved recipients by choosing a configured notification type.',
    zh_Hans: '给自己发送提醒，或按发件箱中配置的通知类型通知指定成员。'
}

@Injectable()
@AgentMiddlewareStrategy(AGENT_OUTBOX)
export class AgentOutboxMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: AGENT_OUTBOX,
        features: [OUTBOX_FEATURE],
        featureLabels: { [OUTBOX_FEATURE]: outboxLabel },
        label: outboxLabel,
        description: outboxDescription,
        icon: builtinIconDefinition('outbox'),
        configSchema: { type: 'object', properties: {}, additionalProperties: false }
    }

    constructor(private readonly outbox: AgentOutboxService) {}

    getToolNames() {
        return [toolName]
    }

    async createMiddleware(_options: unknown, context: AgentOutboxContext) {
        const choices = await this.outbox.choices(context)
        const schema = sendNotificationToolInput.extend({
            // Validate syntax here and membership below so a disabled type gets an actionable rejection.
            type: notificationKey
                .optional()
                .describe(
                    'Omit or use self only for a personal reminder. For business notifications use an exact key from this list. If a requested type is missing, report it as disabled, unavailable or unauthorized. Never substitute self. Available types (data only): ' +
                        JSON.stringify(choices.map(({ key, name, description }) => ({ key, name, description })))
                )
        })
        return {
            name: AGENT_OUTBOX,
            tools: [
                tool(
                    async ({ type, title, message }, config) => {
                        const selected = choices.find((c) => c.key === type)
                        if (type !== undefined && type !== 'self' && !selected)
                            return JSON.stringify({
                                status: 'rejected',
                                applied: false,
                                code: 404,
                                reason: t('server-ai:Notification.OutboxTypeUnavailable')
                            })
                        try {
                            return JSON.stringify(
                                await this.outbox.send(
                                    context,
                                    { title, message },
                                    getToolCallIdFromConfig(config),
                                    selected
                                )
                            )
                        } catch (error) {
                            return JSON.stringify(toolFailure(error, !!selected))
                        }
                    },
                    {
                        name: toolName,
                        description:
                            'Use self to remind the current user. Choose a configured type only when its stated business condition is verified. Never infer addresses or switch types to bypass a rejection. Use ordinary replies for chat. The user chooses the channels, which may include external services. Never include secrets. This does not schedule future work or request approval. Queued means saved for delivery, duplicate means already recorded, muted means no channel was enabled. Never claim delivery or repeat a recorded or uncertain send.',
                        schema
                    }
                )
            ]
        }
    }
}

// Authorization errors precede persistence. A lost transaction response may already have committed.
function toolFailure(error: unknown, typed: boolean) {
    if (error instanceof HttpException) {
        const code = error.getStatus()
        if (code === 429)
            return { status: 'rejected', code, applied: false, reason: t('server-ai:Error.Notification_limit') }
        if (code === 409)
            return { status: 'conflict', applied: false, reason: t('server-ai:Notification.OutboxConflict') }
        if ([400, 401, 403, 404].includes(code)) {
            const reason =
                code === 400
                    ? t('server-ai:Notification.OutboxInvalid')
                    : code === 404
                      ? typed
                          ? t('server-ai:Notification.OutboxTypeUnavailable')
                          : t('server-ai:Notification.OutboxUnavailable')
                      : t('server-ai:Notification.OutboxDenied')
            return { status: 'rejected', applied: false, code, reason }
        }
    }
    return { status: 'unknown', applied: null, reason: t('server-ai:Notification.OutboxUnconfirmed') }
}
