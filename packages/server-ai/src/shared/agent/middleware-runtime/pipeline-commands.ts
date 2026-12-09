import { ForbiddenException } from '@nestjs/common'
import type { CommandBus } from '@nestjs/cqrs'
import type { ProjectPipelineCommandsApi, ProjectPipelineContext, RuntimeIdentityScope } from '@xpert-ai/plugin-sdk'
import type { ConversationTurn } from '../../../chat-conversation/conversation-turn'
import { StartConversationPipelineCommand } from '../../../xpert-project/commands/index'
import { t } from 'i18next'

/** The closure belongs to one invocation; tool arguments cannot redirect its actor or callback. */
export function scopedPipelineCommands(
    api: ProjectPipelineCommandsApi,
    commands: Pick<CommandBus, 'execute'>,
    scope: RuntimeIdentityScope,
    turn?: ConversationTurn
): ProjectPipelineCommandsApi {
    const bound = { ...scope }
    const origin = turn && { ...turn }
    const check = (context: ProjectPipelineContext) => {
        if (
            context.projectId !== bound.projectId ||
            context.actor.userId !== bound.userId ||
            context.actor.tenantId !== bound.tenantId ||
            (context.actor.organizationId ?? null) !== (bound.organizationId ?? null)
        )
            throw new ForbiddenException(
                t('server-ai:Error.PipelineOriginUnavailable', {
                    defaultValue: 'The initiating conversation is unavailable.'
                })
            )
    }
    return {
        configure: (c, input) => {
            check(c)
            return api.configure(c, input)
        },
        start: (c, input) => {
            check(c)
            return origin
                ? commands.execute(new StartConversationPipelineCommand(c, input, bound, origin))
                : api.start(c, input)
        },
        decide: (c, input) => {
            check(c)
            return api.decide(c, input)
        },
        nextRound: (c, input) => {
            check(c)
            return api.nextRound(c, input)
        },
        cancel: (c, input) => {
            check(c)
            return api.cancel(c, input)
        },
        retry: (c, input) => {
            check(c)
            return api.retry(c, input)
        }
    }
}
