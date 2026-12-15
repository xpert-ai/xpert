import { WorkerAdmission } from './worker-admission'
import { tool } from '@langchain/core/tools'
import type { RunnableConfig } from '@langchain/core/runnables'
import { interrupt, isGraphInterrupt } from '@langchain/langgraph'
import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import type { TAgentMiddlewareMeta, IXpertAgent } from '@xpert-ai/contracts'
import {
    AgentMiddlewareStrategy,
    DefaultRuntimeCapabilityRegistry,
    type IAgentMiddlewareStrategy,
    type IAgentMiddlewareContext,
    type AgentMiddleware,
    type AgentInvocationScope
} from '@xpert-ai/plugin-sdk'
import { getErrorMessage } from '@xpert-ai/server-common'
import { createHash } from 'node:crypto'
import z from 'zod'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { AgentInvocationRuntime, invocationError } from '../../agent-invocation/invocation-runtime'
import { NativeAgentExecution } from '../../agent-invocation/native-agent.strategy'
import { ExecutionCancelledError } from '../../execution-control/execution-cancelled.error'
import { GetXpertWorkflowQuery, type TXpertWorkflowQueryOutput } from '../../xpert/queries/get-xpert-workflow.query'
import { threadGraphRevision } from '../../chat-conversation/thread-graph-revision'
import { captureSeed, resolveTask, settingsSchema, type Task } from './worker-context'
import { SPAWN, WORKER_PROVIDER, workerHost, type WorkerHost } from './worker-host'
import { WorkerRunner } from './worker-runner'
import { configuredToolNames, resolveToolNames, toolMode, toolRequest } from './worker-tools'

const schema = z
    .object({
        input: z.string().trim().min(1).describe('A self-contained task and the expected result.'),
        title: z.string().trim().min(1).max(120).optional(),
        context: z
            .enum(['fork', 'task'])
            .optional()
            .describe('fork inherits visible history at dispatch. task uses only the task input.'),
        returnMode: z
            .enum(['sync', 'async'])
            .optional()
            .describe('sync returns the final result. async sends the result to this conversation on completion.'),
        tools: toolRequest.optional()
    })
    .strict()

@Injectable()
@AgentMiddlewareStrategy(WORKER_PROVIDER)
export class DynamicSubagentsMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKER_PROVIDER,
        icon: { type: 'svg', value: builtinIcon('agent') },
        label: { en_US: 'Dynamic sub-agents', zh_Hans: '动态子智能体' },
        description: {
            en_US: 'Delegate tasks with independent history, result delivery and tool limits.',
            zh_Hans: '动态创建子任务，分别设置消息继承、结果返回方式和工具范围。'
        },
        configSchema: {
            type: 'object',
            additionalProperties: false,
            properties: {
                context: {
                    type: 'string',
                    title: { en_US: 'Context', zh_Hans: '上下文' },
                    enum: ['fork', 'task'],
                    default: 'fork',
                    description: {
                        en_US: 'fork inherits visible messages. task starts with the task alone.',
                        zh_Hans: 'fork 继承当前消息，task 仅使用委派输入'
                    }
                },
                lockContext: {
                    type: 'boolean',
                    title: { en_US: 'Lock context', zh_Hans: '固定上下文模式' },
                    default: false
                },
                returnMode: {
                    type: 'string',
                    title: { en_US: 'Return mode', zh_Hans: '结果返回' },
                    enum: ['sync', 'async'],
                    default: 'sync',
                    description: {
                        en_US: 'sync waits. async notifies this Agent on completion.',
                        zh_Hans: 'sync 同步等待，async 完成后主动通知父智能体'
                    }
                },
                isolatedFollowers: {
                    type: 'string',
                    title: { en_US: 'Isolated local agent keys', zh_Hans: '启用隔离的本地子智能体键' },
                    description: {
                        en_US: 'Comma-separated keys of input-only local tools. Keeps task input and synchronous results. Leave empty to preserve existing behavior.',
                        zh_Hans:
                            '按逗号分隔，仅适用于只接收 input 的本地工具。保留仅任务输入和同步结果。留空维持原行为。'
                    }
                },
                lockReturnMode: {
                    type: 'boolean',
                    title: { en_US: 'Lock return mode', zh_Hans: '固定返回模式' },
                    default: false
                },
                toolMode: {
                    type: 'string',
                    title: { en_US: 'Worker tool policy', zh_Hans: '子智能体工具策略' },
                    enum: toolMode.options,
                    default: 'inherit',
                    description: {
                        en_US: 'inherit keeps existing tools, allowlist limits tools by name, none disables all tools. A task can only narrow this policy.',
                        zh_Hans:
                            'inherit 沿用现有工具，allowlist 仅允许指定工具，none 禁用全部工具。单次委派只能缩小范围。'
                    }
                },
                allowedTools: {
                    type: 'string',
                    title: { en_US: 'Allowed tool names', zh_Hans: '允许的工具名称' },
                    description: {
                        en_US: 'For allowlist, enter exact tool names separated by commas. Leave blank to disable all tools.',
                        zh_Hans:
                            '仅在 allowlist 下生效。填写工具的实际调用名称，用逗号分隔，区分大小写。留空则禁用全部工具。'
                    }
                }
            }
        }
    }
    constructor(
        private readonly runtime: AgentInvocationRuntime,
        private readonly runner: WorkerRunner,
        private readonly queries: QueryBus,
        private readonly admission: WorkerAdmission
    ) {}
    getToolNames() {
        return [SPAWN]
    }
    createMiddleware(options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const settings = settingsSchema.parse(options ?? {})
        const host = workerHost(context)
        if (!host) return { name: WORKER_PROVIDER }
        const ceiling = configuredToolNames(settings.toolMode, settings.allowedTools)
        for (const key of settings.isolatedFollowers?.split(',') ?? []) {
            const local = host.locals.get(key.trim())
            if (!local) continue
            local.route.run = (input, config) =>
                this.invoke(
                    {
                        input,
                        title: local.agent.title || local.agent.name,
                        context: 'task',
                        returnMode: 'sync',
                        toolNames: ceiling ? [...ceiling].sort() : undefined
                    },
                    host,
                    context,
                    config,
                    local.agent
                )
        }
        return {
            name: WORKER_PROVIDER,
            tools: [
                tool(
                    (input, config) => {
                        const task = resolveTask(settings, input)
                        // Middleware tools finish registering after this factory returns.
                        task.toolNames = resolveToolNames(ceiling, input.tools, context.tools)
                        return this.invoke(task, host, context, config)
                    },
                    {
                        name: SPAWN,
                        schema,
                        description: `Delegate one task to an isolated worker. Returns only its final answer or an asynchronous receipt. Default context ${settings.context}${settings.lockContext ? ' (fixed)' : ''}, returnMode ${settings.returnMode}${settings.lockReturnMode ? ' (fixed)' : ''}. Worker tool policy: ${settings.toolMode}. Omit tools to keep that policy.`
                    }
                )
            ]
        }
    }
    private async invoke(
        task: Task,
        host: WorkerHost,
        ctx: IAgentMiddlewareContext,
        config: RunnableConfig,
        local?: IXpertAgent
    ) {
        const { agent: caller, options, revision } = host
        const agent = local ? { ...local, team: caller.team } : caller
        const { tool_call_id: callId, executionId, runtimeState } = config.configurable ?? {}
        if (
            !callId ||
            typeof callId !== 'string' ||
            !executionId ||
            executionId !== ctx.executionId ||
            !ctx.threadId ||
            !ctx.conversationId ||
            !ctx.userId ||
            !ctx.organizationId ||
            !ctx.workspaceId ||
            !runtimeState ||
            ctx.xpertId !== agent.team.id ||
            ctx.agentKey !== caller.key
        )
            throw invocationError('InvalidScope')
        const scope: AgentInvocationScope = {
            tenantId: ctx.tenantId,
            organizationId: ctx.organizationId,
            userId: ctx.userId,
            workspaceId: ctx.workspaceId,
            projectId: ctx.projectId ?? undefined,
            conversationId: ctx.conversationId,
            parentExecutionId: executionId,
            callerAgentKey: caller.key,
            callerXpertId: ctx.xpertId
        }
        const seed = captureSeed(runtimeState, caller, callId, task.context)
        // Keep legacy receipts valid and distinguish retries with different tool restrictions.
        const digest = createHash('sha256')
            .update(JSON.stringify(task.toolNames === undefined ? seed : [seed, task.toolNames]))
            .digest('hex')
        const authorize = async () => {
            const current = await this.queries.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                new GetXpertWorkflowQuery(ctx.xpertId, agent.key, options.isDraft)
            )
            const team = current.agent?.team
            if (
                !team ||
                current.agent.key !== agent.key ||
                team.id !== ctx.xpertId ||
                team.tenantId !== ctx.tenantId ||
                team.organizationId !== ctx.organizationId ||
                team.workspaceId !== ctx.workspaceId ||
                threadGraphRevision(current.graph, undefined, team) !== revision
            )
                throw invocationError('InvalidScope')
        }
        if (task.returnMode === 'async')
            return this.admission.enqueue({
                scope,
                task,
                seed,
                revision,
                agent,
                options,
                callId,
                parent: config,
                authorize,
                digest
            })
        const capabilities = new DefaultRuntimeCapabilityRegistry().register(NativeAgentExecution, {
            execute: async (id) => {
                try {
                    const text = await this.runner.run({
                        id,
                        scope,
                        task,
                        seed,
                        revision,
                        agent,
                        options,
                        callId,
                        parent: config
                    })
                    return { status: 'succeeded', result: { text } }
                } catch (error) {
                    if (isGraphInterrupt(error) || error instanceof ExecutionCancelledError) throw error
                    return { status: 'failed', error: getErrorMessage(error) }
                }
            }
        })
        const api = this.runtime.scoped({
            scope,
            controlAdapter: 'native-graph',
            capabilities,
            signal: config.signal,
            authorize,
            isSuspension: isGraphInterrupt
        })
        const result = await api.start({
            callId: local ? `isolated:${local.key}:${callId}` : `${SPAWN}:${callId}`,
            target: {
                provider: 'xpert',
                bindingId: local ? `xpert:${ctx.xpertId}:${local.key}` : SPAWN,
                reference: ctx.xpertId,
                revision,
                configuration: {}
            },
            input: {
                prompt: task.input,
                parameters: { context: task.context, returnMode: task.returnMode, title: task.title ?? '', digest }
            }
        })
        if (result.status === 'succeeded') return result.result.text
        if (result.status === 'cancelled') throw new ExecutionCancelledError(result.id, result.error)
        if (result.status === 'failed' || result.status === 'unknown')
            throw new Error(result.error || 'Worker outcome unavailable.')
        return interrupt({ type: 'agent_invocation', invocationId: result.id, status: result.status })
    }
}
