import { CommandBus } from '@nestjs/cqrs'
import { HttpException } from '@nestjs/common'
import type { RunnableConfig } from '@langchain/core/runnables'
import { emitResourceCard } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { CollectProjectPipelineTaskCommand } from '../../../commands/index'

/** Task acceptance is already committed. Evidence/presentation failures must preserve that receipt. */
export async function presentPipelineTaskResult(
    commands: CommandBus,
    projectId: string,
    conversationId: string,
    taskId: string,
    config?: RunnableConfig
) {
    try {
        const result = await commands.execute(new CollectProjectPipelineTaskCommand(projectId, conversationId, taskId))
        if (!result) return undefined
        for (const card of result.cards) await emitResourceCard(card, config)
        return { collected: result.collected, delivery: result.cards.length ? 'emitted' : 'not-applicable' }
    } catch (error) {
        return {
            status: 'unavailable',
            taskAcceptancePreserved: true,
            error:
                error instanceof HttpException
                    ? error.getResponse()
                    : {
                          code: 'PIPELINE_RESULT_UNAVAILABLE',
                          message:
                              error instanceof Error
                                  ? error.message.slice(0, 1500)
                                  : t('server-ai:Error.ProjectPipelineResultUnavailable')
                      },
            recovery: t('server-ai:Error.ProjectPipelineResultRecovery')
        }
    }
}
