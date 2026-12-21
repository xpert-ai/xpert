import { tool } from '@langchain/core/tools'
import { QueryBus } from '@nestjs/cqrs'
import { HttpException } from '@nestjs/common'
import { emitResourceCard, IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { ReadPipelineResultQuery } from '../../../queries/index'
import { ProjectToolEnum } from '../constants'

const selection = z.object({
    instanceId: z.string().uuid(),
    roundId: z.string().uuid().optional(),
    eventId: z.string().uuid().optional(),
    changeSummary: z.string().max(200).optional()
})
export function createPipelineResultTools(
    context: IAgentMiddlewareContext,
    queries: Pick<QueryBus, 'execute'>,
    assertPermission: () => Promise<unknown>
) {
    const recover = async (read: () => Promise<unknown>) => {
        await assertPermission()
        try {
            return await read()
        } catch (error) {
            if (error instanceof HttpException && [401, 403].includes(error.getStatus())) throw error
            return {
                available: false,
                applied: false,
                code: 'PIPELINE_RESULT_UNAVAILABLE',
                cause:
                    error instanceof HttpException
                        ? error.getResponse()
                        : error instanceof Error
                          ? error.message.slice(0, 1500)
                          : 'unknown'
            }
        }
    }
    return [
        tool(
            async (input) =>
                recover(async () => {
                    const { changeSummary, ...request } = input
                    const { cards, ...result } = await queries.execute(
                        new ReadPipelineResultQuery(context.projectId, { ...request, instanceId: input.instanceId })
                    )
                    return result
                }),
            {
                name: ProjectToolEnum.GetPipeline,
                schema: selection
                    .extend({
                        offset: z.number().int().min(0).default(0),
                        limit: z.number().int().min(1).max(50).default(20),
                        outputKey: z.string().min(1).max(300).optional()
                    })
                    .strict(),
                description:
                    'Read a Project Pipeline state, persisted conditions and committed output index. Specify roundId from an event to read that exact generation. Use outputKey to read bounded evidence content. Condition detail separates project taskIds and delegatedTaskIds from nodeInstanceId. Use only task IDs with project_get_task. sameRoundRetry is current eligibility, not authorization to replay. Reads do not advance or retry work. Background lifecycle events are facts; use the original request and current state to decide next steps.'
            }
        ),
        tool(
            async (input, config) =>
                recover(async () => {
                    const result = await queries.execute(
                        new ReadPipelineResultQuery(context.projectId, {
                            instanceId: input.instanceId,
                            roundId: input.roundId,
                            eventId: input.eventId,
                            presentKeys: input.outputKeys
                        })
                    )
                    let emitted = 0
                    for (const card of result.cards) {
                        await emitResourceCard(card, config)
                        emitted++
                    }
                    return {
                        emitted,
                        presentation:
                            emitted > 0
                                ? 'Resource cards have already been sent to this reply. They render separately from text. You can now refer to them in your final answer without calling this tool again. Any unavailable outputs are listed separately.'
                                : 'No card was sent. Explain the unavailable outputs or use the evidence to choose another presentation.',
                        unavailable: result.presentationUnavailable,
                        outputs: result.outputs,
                        businessStateChanged: false
                    }
                }),
            {
                name: ProjectToolEnum.PresentPipelineResults,
                schema: selection
                    .extend({
                        outputKeys: z.array(z.string().min(1).max(300)).min(1).max(20)
                    })
                    .strict(),
                description:
                    'Present selected committed Pipeline outputs as resource/file cards in this reply. Select exact keys from the event or project_get_pipeline. A positive emitted count means the cards are already part of this reply. Repeating the same selection does not add another copy. No arbitrary URLs, paths, task acceptance, export or new execution. If no renderer is available, read the evidence and explain what is available. Choose presentation appropriate to the user.'
            }
        )
    ]
}
