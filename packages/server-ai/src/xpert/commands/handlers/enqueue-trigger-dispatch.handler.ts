import { STATE_VARIABLE_HUMAN, type IWFNTrigger } from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import { UserService } from '@xpert-ai/server-core'
import { ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common'
import { t } from 'i18next'
import { CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import {
    AGENT_CHAT_DISPATCH_MESSAGE_TYPE,
    HandoffMessage,
    RunSource,
    AgentChatDispatchPayload,
    RequestContext
} from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'crypto'
import { HandoffQueueService } from '../../../handoff/message-queue.service'
import { AGENT_CHAT_CALLBACK_NOOP_MESSAGE_TYPE } from '../../../handoff/plugins/agent-chat/agent-chat-callback-noop.processor'
import { XpertService } from '../../xpert.service'
import { XpertEnqueueTriggerDispatchCommand } from '../enqueue-trigger-dispatch.command'
import { authenticatedRuntimeUserHeaders } from '../../../shared/runtime-user-headers'

@Injectable()
@CommandHandler(XpertEnqueueTriggerDispatchCommand)
export class XpertEnqueueTriggerDispatchHandler implements ICommandHandler<XpertEnqueueTriggerDispatchCommand> {
    readonly #logger = new Logger(XpertEnqueueTriggerDispatchHandler.name)

    constructor(
        private readonly xpertService: XpertService,
        private readonly userService: UserService,
        private readonly handoffQueue: HandoffQueueService
    ) {}

    async execute(command: XpertEnqueueTriggerDispatchCommand): Promise<void> {
        const { xpertId, userId, state, params } = command
        const xpert = await this.xpertService.findOne(xpertId)
        if (!xpert) {
            throw new NotFoundException(`Xpert "${xpertId}" not found`)
        }
        if (xpert.active === false) {
            throw new ForbiddenException(t('server-ai:Error.AssistantArchived'))
        }
        if (!xpert.tenantId) {
            throw new Error(`Missing tenantId for xpert "${xpertId}"`)
        }

        const resolvedUserId = userId || null
        // Only the current actor may carry authenticated provenance; workers reload live grants in the target scope.
        const authenticatedUserHeaders =
            resolvedUserId === RequestContext.currentUserId() &&
            xpert.tenantId === RequestContext.currentTenantId() &&
            (!xpert.organizationId || xpert.organizationId === RequestContext.getOrganizationId())
                ? authenticatedRuntimeUserHeaders()
                : {}
        let language: string | undefined
        if (resolvedUserId) {
            try {
                const user = await this.userService.findOne(resolvedUserId)
                language = user?.preferredLanguage
            } catch (error) {
                this.#logger.warn(
                    `Load trigger user "${resolvedUserId}" failed for xpert "${xpertId}": ${getErrorMessage(error)}`
                )
            }
        }

        const from = params.from
        const source = this.toRunSource(from)
        const runId = `xpert-trigger-${randomUUID()}`
        const sessionKey = params.executionId ?? `${xpertId}:trigger:${runId}`
        const input = this.normalizeHumanInput(state)
        const message: HandoffMessage<AgentChatDispatchPayload> = {
            id: runId,
            type: AGENT_CHAT_DISPATCH_MESSAGE_TYPE,
            version: 1,
            tenantId: xpert.tenantId,
            sessionKey,
            businessKey: sessionKey,
            attempt: 1,
            maxAttempts: 1,
            enqueuedAt: Date.now(),
            traceId: runId,
            payload: {
                request: {
                    action: 'send',
                    message: {
                        input
                    },
                    state
                },
                options: {
                    xpertId,
                    from,
                    ...(!resolvedUserId
                        ? {
                              runtimePrincipal: {
                                  type: 'assistant',
                                  xpertId
                              }
                          }
                        : {}),
                    ...(params.isDraft ? { isDraft: true } : {}),
                    ...(params.executionId ? { execution: { id: params.executionId } } : {})
                } as AgentChatDispatchPayload['options'],
                callback: params.callback ?? {
                    messageType: AGENT_CHAT_CALLBACK_NOOP_MESSAGE_TYPE
                }
            },
            headers: {
                ...(xpert.organizationId ? { organizationId: xpert.organizationId } : {}),
                ...(resolvedUserId ? { userId: resolvedUserId } : {}),
                ...authenticatedUserHeaders,
                ...(language ? { language } : {}),
                source
            }
        }

        await this.handoffQueue.enqueue(message)
    }

    private normalizeHumanInput(state: { [STATE_VARIABLE_HUMAN]: Record<string, any>; [key: string]: any }) {
        const input = state?.[STATE_VARIABLE_HUMAN]
        if (input && typeof input === 'object') {
            return input
        }
        return {
            input: ''
        }
    }

    private toRunSource(from: IWFNTrigger['from']): RunSource {
        switch (from) {
            case 'api':
                return 'api'
            case 'lark':
            case 'feishu':
                return 'lark'
            default:
                return 'xpert'
        }
    }
}
