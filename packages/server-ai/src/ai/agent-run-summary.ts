import { publicTaskTitle } from '../shared/agent/delegation-title'
import type { TChatAgentRunSummary } from '@xpert-ai/contracts'
import type { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { avatarForChat } from '../shared/avatar'
import { runtimeSubAgentIdentity } from '../shared/stream/agent-run-identity'
import { runtimePresentationError, usesRuntimePresentation } from './runtime-presentation'

export function toAgentRunSummary(
    execution: Partial<Omit<XpertAgentExecution, 'xpert'>> &
        Pick<XpertAgentExecution, 'id'> & { xpert?: Partial<XpertAgentExecution['xpert']> }
): TChatAgentRunSummary {
    const metadata = execution.metadata
    const summary: TChatAgentRunSummary = {
        id: execution.id,
        parentId: execution.parentId,
        type: execution.type,
        category: execution.category,
        agentKey: execution.agentKey,
        xpertId: execution.xpertId,
        xpertName: metadata?.assistantName,
        avatar: avatarForChat(metadata?.assistantAvatar ?? execution.xpert?.avatar),
        title: execution.title,
        taskTitle: publicTaskTitle(metadata?.taskTitle),
        ...runtimeSubAgentIdentity(metadata),
        invocationKind: metadata?.invocationKind,
        sourceToolCallId: metadata?.sourceToolCallId,
        model: metadata?.model,
        status: execution.status,
        businessOutcome: metadata?.businessOutcome,
        elapsedTime: execution.elapsedTime,
        inputs: execution.inputs,
        error: execution.error,
        createdAt: execution.createdAt?.toISOString(),
        updatedAt: execution.updatedAt?.toISOString()
    }
    return usesRuntimePresentation() ? runtimeAgentRunSummary(summary) : summary
}

/** Branch snapshots may have been sealed by a user with more access than the viewer. */
export function runtimeAgentRunSummary(run: TChatAgentRunSummary): TChatAgentRunSummary {
    return {
        id: run.id,
        ...(run.isRoot ? { isRoot: true } : {}),
        parentId: run.parentId,
        type: run.type,
        category: run.category,
        xpertId: run.xpertId,
        xpertName: run.xpertName,
        avatar: run.avatar,
        title: run.title,
        taskTitle: publicTaskTitle(run.taskTitle),
        ...runtimeSubAgentIdentity(run),
        status: run.status,
        businessOutcome: run.businessOutcome,
        ...(run.error ? { error: runtimePresentationError(run.error) } : {}),
        elapsedTime: run.elapsedTime,
        createdAt: run.createdAt,
        updatedAt: run.updatedAt
    }
}
