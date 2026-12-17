import { PROJECT_CONTEXT } from '../shared/agent/project-context'
// Invariants: keep native checkpoint configuration and stable tool/node names.
// Authorization runs outside the child graph, including on checkpoint resume.
import { Runnable } from '@langchain/core/runnables'
import { DynamicStructuredTool } from '@langchain/core/tools'
import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import type { RuntimeResourcesSelection } from '@xpert-ai/contracts'
import { t } from 'i18next'
import type { RuntimeResourceService } from '../agent-plugin/runtime/runtime-resource.service'
import { collaboratorToolDeclaration } from '../xpert-agent/collaborators/collaborators.middleware'
import { nativeInvocationTool } from './graph-tool'
import type { IXpertSubAgent } from '../shared/agent/types'
import { XpertCollaborator } from '../shared/agent/xpert'
import { GetAccessiblePublishedXpertQuery } from '../xpert/published-agent/get-accessible-published-xpert.query'
import { runWithPublishedAgent } from '../xpert/published-agent/with-published-agent'
import type { XpertAgentSubgraphCommand } from '../xpert-agent/commands/subgraph.command'
import { AgentInvocationRuntime } from './invocation-runtime'
import { NativeAgentCompiler } from './native-agent.compiler'
import { wrapNativeAgentInvocation } from './native-graph-adapter'
import { RequestContext, type WrapToolCallHook } from '@xpert-ai/plugin-sdk'
import type { IXpert, IXpertAgent } from '@xpert-ai/contracts'
import { createHash } from 'crypto'
import { ExecutionCancelService } from '../execution-control/execution-cancel.service'
import { parallelDelegationTool, PARALLEL_DELEGATION_TOOL } from './parallel-delegation'
import { isPublicVisitorSession } from '@xpert-ai/server-core'

export interface AgentInvocationGraphScope {
    xpertId: string
    caller: Partial<IXpert>
    agentKey: string
    projectId?: string | null
    selection?: RuntimeResourcesSelection
}

export interface AgentInvocationBuildContext extends AgentInvocationGraphScope {
    agentKey: string
    options: XpertAgentSubgraphCommand['options']
    occupiedNames: Iterable<string>
    parallelToolCalls?: boolean
    wrapToolCall?: WrapToolCallHook
}

@Injectable()
export class AgentInvocationGraphService {
    constructor(
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        @Inject('XpertRuntimeResourceService') private readonly resources: RuntimeResourceService,
        private readonly invocations: AgentInvocationRuntime,
        private readonly nativeCompiler: NativeAgentCompiler,
        private readonly executionCancellations: ExecutionCancelService
    ) {}

    async compileExperts(experts: readonly IXpert[], context: AgentInvocationBuildContext) {
        const delegations = experts.map((target) => ({ target, tool: collaboratorToolDeclaration(target) }))
        const names = new Set(context.occupiedNames)
        for (const delegation of delegations) {
            if (names.has(delegation.tool.name))
                throw new BadRequestException(t('server-ai:Error.AgentResourceToolConflict'))
            names.add(delegation.tool.name)
        }

        const result: IXpertSubAgent[] = []
        const unavailableTools: DynamicStructuredTool[] = []
        const { options } = context
        for (const delegation of delegations) {
            if (isPublicVisitorSession(RequestContext.currentApiPrincipal())) {
                try {
                    await this.queryBus.execute(new GetAccessiblePublishedXpertQuery(delegation.target.id))
                } catch (error) {
                    if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error
                    // A denied dependency cannot execute, but must not prevent the public Agent from replying.
                    // Keep the token audience unchanged and never compile the inaccessible child graph.
                    unavailableTools.push(
                        new DynamicStructuredTool({
                            name: delegation.tool.name,
                            description: delegation.tool.description,
                            schema: delegation.tool.schema,
                            func: async () =>
                                JSON.stringify({
                                    status: 'error',
                                    code: 'assistant_access_denied',
                                    message: error.message,
                                    execution: 'not_started',
                                    retryable: false
                                })
                        })
                    )
                    continue
                }
            }
            const child = await XpertCollaborator.build({
                xpert: delegation.target,
                tool: delegation.tool,
                config: {
                    mute: options.mute,
                    unmutes: options.unmutes,
                    store: options.store,
                    options: {
                        leaderKey: context.agentKey,
                        isDraft: false,
                        subscriber: options.subscriber,
                        conversationId: options.conversationId,
                        [PROJECT_CONTEXT]: options[PROJECT_CONTEXT],
                        projectId: options.projectId,
                        workspaceRoot: options.workspaceRoot,
                        workspacePath: options.workspacePath
                    },
                    thread_id: options.thread_id,
                    rootController: options.rootController,
                    signal: options.signal,
                    partners: options.partners,
                    isDraft: options.isDraft,
                    subscriber: options.subscriber,
                    environment: options.environment
                },
                commandBus: this.commandBus,
                queryBus: this.queryBus,
                cancellations: this.executionCancellations
            })
            result.push({
                ...child,
                stateGraph: this.wrap(child.stateGraph, context, delegation.target, child.name, options.signal, false)
            })
            options.mute?.push(
                ...(delegation.target.agentConfig?.mute ?? []).map((tags) => [delegation.target.id, ...tags])
            )
        }
        const tools: DynamicStructuredTool[] = [
            ...result.map((child) => nativeInvocationTool(child.tool, child.stateGraph)),
            ...unavailableTools
        ]
        // These tools have explicit caller graph control semantics. Keep using their
        // original nodes so a collection cannot bypass approval or an end node.
        const controls = context.caller.agentConfig
        const singleOnly = new Set([
            ...(controls?.interruptBefore ?? []),
            ...(controls?.interruptAfter ?? []),
            ...(controls?.endNodes ?? [])
        ])
        const parallelTargets = result.filter((child) => !singleOnly.has(child.tool.name))
        if (context.parallelToolCalls && parallelTargets.length) {
            if (names.has(PARALLEL_DELEGATION_TOOL))
                throw new BadRequestException(t('server-ai:Error.AgentResourceToolConflict'))
            tools.push(parallelDelegationTool(parallelTargets, context.wrapToolCall))
        }
        return tools
    }

    async compileLocal(
        agent: IXpertAgent,
        config: Parameters<NativeAgentCompiler['compile']>[1],
        scope: AgentInvocationGraphScope
    ) {
        const child = await this.nativeCompiler.compile(agent, config)
        return {
            ...child,
            stateGraph: this.wrap(
                child.stateGraph,
                scope,
                config.xpert,
                agent.key,
                config.signal,
                config.options.isDraft
            )
        }
    }

    private wrap<Input, Output>(
        graph: Runnable<Input, Output>,
        scope: AgentInvocationGraphScope,
        target: Partial<IXpert>,
        entry: string,
        signal: AbortSignal,
        isDraft: boolean
    ) {
        const snapshot = scope.selection ? structuredClone(scope.selection) : undefined
        const revision = createHash('sha256')
            .update(
                JSON.stringify({
                    publishAt: target.publishAt,
                    graph: target.graph,
                    // Editing an unpublished draft must not invalidate a paused published run.
                    ...(isDraft ? { draft: target.draft } : {}),
                    entry
                })
            )
            .digest('hex')
        const authorizeTarget = async () => {
            if (snapshot?.resources.length) await this.resources.resolve(scope.xpertId, snapshot, scope.projectId)
            if (target.id !== scope.xpertId) {
                await this.queryBus.execute(new GetAccessiblePublishedXpertQuery(target.id, ['agent'], scope.xpertId))
            }
        }
        return wrapNativeAgentInvocation(graph, this.invocations, {
            target: {
                bindingId: `xpert:${target.id}:${entry}`,
                provider: 'xpert',
                revision,
                reference: target.id,
                configuration: { entry }
            },
            scope: {
                tenantId: scope.caller.tenantId,
                organizationId: scope.caller.organizationId,
                userId: RequestContext.currentUserId(),
                workspaceId: scope.caller.workspaceId,
                projectId: scope.projectId ?? undefined,
                callerAgentKey: scope.agentKey,
                callerXpertId: scope.xpertId
            },
            signal,
            authorize: authorizeTarget,
            run:
                target.id === scope.xpertId
                    ? undefined
                    : (operation) => runWithPublishedAgent(scope.xpertId, { xpertId: target.id }, operation)
        })
    }
}
