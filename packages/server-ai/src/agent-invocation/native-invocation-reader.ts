import { isBackgroundWorker } from '../xpert-agent/dynamic-subagents/background-strategy'
import { AssistantTaskExecution } from './assistant-task-execution'
// Native execution and checkpoint recovery belong to the graph/task adapters.
// HTTP inspection reconciles native Task receipts without restarting or cancelling work.
import { Inject, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AgentInvocation,
    DefaultRuntimeCapabilityRegistry,
    ProjectAccessRuntimeCapability,
    RuntimeCapabilityRegistry,
    XPERT_RUNTIME_CAPABILITIES_TOKEN
} from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { assistantTaskGroupContext } from '@xpert-ai/contracts'
import { GetXpertWorkflowQuery, TXpertWorkflowQueryOutput } from '../xpert/queries/get-xpert-workflow.query'
import { AssertXpertAgentExecutionAccessQuery } from '../xpert-agent-execution/queries/assert-access.query'
import { ControlAssistantTaskCommand } from '../xpert-agent-execution/runtime/control-assistant-task.command'
import { AgentInvocationRuntime, invocationError } from './invocation-runtime'

export function isNativeInvocation(invocation: AgentInvocation): boolean {
    const provider = invocation.request.target.provider
    return (
        isBackgroundWorker(invocation) ||
        ((provider === 'xpert' || provider === 'xpert-task') && !assistantTaskGroupContext(invocation.request.target))
    )
}

@Injectable()
export class NativeAgentInvocationReader {
    constructor(
        private readonly queries: QueryBus,
        private readonly commands: CommandBus,
        private readonly runtime: AgentInvocationRuntime,
        @Inject(XPERT_RUNTIME_CAPABILITIES_TOKEN) private readonly capabilities: RuntimeCapabilityRegistry
    ) {}

    /** The controller must first load the record in the authenticated owner's scope. */
    async inspect(invocation: AgentInvocation): Promise<AgentInvocation> {
        await this.authorize(invocation)
        if (isBackgroundWorker(invocation)) {
            const view = structuredClone(invocation)
            if (view.handle) delete view.handle.metadata
            return view
        }
        if (
            invocation.request.target.provider !== 'xpert-task' ||
            !invocation.handle ||
            ['succeeded', 'failed', 'cancelled'].includes(invocation.status)
        )
            return structuredClone(invocation)
        // Passive native inspection must update the same durable Invocation projection.
        // This API has no launch or cancel path and reuses the original pinned scope/handle.
        const capabilities = new DefaultRuntimeCapabilityRegistry().register(AssistantTaskExecution, {
            start: async () => {
                throw invocationError('Unsupported')
            },
            inspect: async (handle) => ({
                ...(await this.commands.execute(new ControlAssistantTaskCommand(handle.runId, 'inspect'))),
                handle
            }),
            cancel: async () => {
                throw invocationError('Unsupported')
            }
        })
        return this.runtime
            .scoped({ scope: invocation.scope, capabilities, authorize: () => this.authorize(invocation) })
            .inspect(invocation.id)
    }

    private async authorize(invocation: AgentInvocation): Promise<void> {
        if (!isNativeInvocation(invocation)) throw invocationError('Unsupported')
        const {
            scope,
            request: { target }
        } = invocation
        const uuid = z.string().uuid()
        if (!uuid.safeParse(scope.callerXpertId).success || !uuid.safeParse(target.reference).success) {
            throw invocationError('InvalidRequest')
        }
        if (scope.projectId)
            await this.capabilities.require(ProjectAccessRuntimeCapability).assertEdit({
                actor: { userId: scope.userId, tenantId: scope.tenantId, organizationId: scope.organizationId },
                projectId: scope.projectId
            })
        const caller = await this.queries.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
            new GetXpertWorkflowQuery(scope.callerXpertId)
        )
        if (
            caller.agent?.team?.tenantId !== scope.tenantId ||
            caller.agent.team.organizationId !== scope.organizationId
        ) {
            throw invocationError('InvalidScope')
        }
        // The workflow query enforces current Assistant runtime access, including
        // published external targets. Do not infer authorization from the binding string.
        const destination =
            target.reference === scope.callerXpertId
                ? caller
                : await this.queries.execute<GetXpertWorkflowQuery, TXpertWorkflowQueryOutput>(
                      new GetXpertWorkflowQuery(target.reference)
                  )
        if (!destination.agent?.team || destination.agent.team.tenantId !== scope.tenantId) {
            throw invocationError('InvalidScope')
        }
        const workspace =
            target.provider === 'xpert-task' ? destination.agent.team.workspaceId : caller.agent.team.workspaceId
        if ((workspace ?? undefined) !== scope.workspaceId) throw invocationError('InvalidScope')
        if (target.provider === 'xpert' || isBackgroundWorker(invocation)) {
            if (!uuid.safeParse(scope.parentExecutionId).success) throw invocationError('InvalidScope')
            const parent = await this.queries.execute(new AssertXpertAgentExecutionAccessQuery(scope.parentExecutionId))
            if (parent.xpertId !== scope.callerXpertId) throw invocationError('InvalidScope')
        }
    }
}
