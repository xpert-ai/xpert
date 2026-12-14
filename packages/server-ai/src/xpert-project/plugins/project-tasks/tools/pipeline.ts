import { tool } from '@langchain/core/tools'
import { isGraphInterrupt } from '@langchain/langgraph'
import { HttpException } from '@nestjs/common'
import { TaskControlRejected } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { projectPipelineJsonSchema, resolveI18nText } from '@xpert-ai/contracts'
import { RequestContext, type IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { AgentInvocationAuthorizationError, AgentInvocationError } from '../../../../agent-invocation/invocation-errors'
import { ExecutionCancelledError } from '../../../../execution-control/execution-cancelled.error'
import type { ProjectPipelineBindingsService } from '../../../pipeline/configuration/pipeline-bindings.service'
import type { ProjectPipelineManagedStartService } from '../../../pipeline/runtime/pipeline-managed-start.service'
import { pipelineDigest } from '../../../pipeline/persistence/pipeline-identity'
import { ProjectToolEnum } from '../constants'

export function createStartPipelineTool(
    context: Pick<IAgentMiddlewareContext, 'projectId' | 'tenantId' | 'organizationId' | 'userId'>,
    bindings: Pick<ProjectPipelineBindingsService, 'list' | 'get'>,
    launch: Pick<ProjectPipelineManagedStartService, 'start'>,
    assertPermission: () => Promise<unknown>
) {
    return tool(
        async (input) => {
            await assertPermission()
            let startAttempted = false
            let bindingId = input.bindingId
            try {
                const scope = {
                    projectId: context.projectId,
                    actor: {
                        tenantId: context.tenantId,
                        organizationId: context.organizationId,
                        userId: context.userId
                    }
                }
                const page = bindingId ? null : await bindings.list(scope, { protocol: 3, limit: 2 })
                if (page && (page.items.length !== 1 || page.next))
                    return {
                        started: false,
                        code: 'PIPELINE_BINDING_REQUIRED',
                        bindings: page.items.map((binding) => ({
                            bindingId: binding.id,
                            title:
                                resolveI18nText(
                                    binding.configuration.template.title,
                                    RequestContext.getLanguageCode()
                                ) ?? binding.configuration.template.key
                        })),
                        hasMore: Boolean(page.next)
                    }
                const binding = bindingId ? await bindings.get(scope, bindingId, { protocol: 3 }) : page.items[0]
                const templateTitle =
                    resolveI18nText(binding.configuration.template.title, RequestContext.getLanguageCode()) ??
                    binding.configuration.template.key
                bindingId = binding.id
                const key = input.requestId ?? pipelineDigest({ bindingId, context: input.context })
                startAttempted = true
                return await launch.start(scope, {
                    bindingId,
                    context: input.context,
                    triggerKey: key,
                    title: input.title ?? templateTitle
                })
            } catch (error) {
                if (
                    isGraphInterrupt(error) ||
                    error instanceof TaskControlRejected ||
                    error instanceof ExecutionCancelledError ||
                    error instanceof AgentInvocationAuthorizationError ||
                    error instanceof AgentInvocationError ||
                    (error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError') ||
                    (error instanceof HttpException && [401, 403].includes(error.getStatus()))
                )
                    throw error
                // A lost start response can follow a durable commit. Preserve uncertainty and the chosen binding.
                return {
                    success: false,
                    bindingId,
                    outcome: startAttempted ? 'not_confirmed' : 'not_started',
                    error:
                        error instanceof HttpException
                            ? error.getResponse()
                            : {
                                  code: 'PIPELINE_START_UNAVAILABLE',
                                  message:
                                      error instanceof Error
                                          ? error.message.slice(0, 1500)
                                          : t('server-ai:Error.ProjectPipelineStartUnavailable')
                              },
                    recovery: t('server-ai:Error.ProjectPipelineStartRecovery')
                }
            }
        },
        {
            name: ProjectToolEnum.StartPipeline,
            schema: z
                .object({
                    bindingId: z.string().uuid().optional(),
                    context: projectPipelineJsonSchema.default({}),
                    requestId: z.string().uuid().optional(),
                    title: z.string().min(1).max(1000).optional()
                })
                .strict(),
            description:
                'Start a configured Project Pipeline with business context as JSON (text, object, array or scalar). The sole available binding is selected automatically. Otherwise select a binding explicitly from the Project pipeline configuration. The Pipeline interprets context; permissions and binding settings remain host-owned. Referenced files stay editable. The same binding and context reuse the start receipt by default; requestId distinguishes intentional new runs. A receipt confirms startup, not completion. The host continues stages in the background; report the receipt and end this turn instead of polling.'
        }
    )
}
