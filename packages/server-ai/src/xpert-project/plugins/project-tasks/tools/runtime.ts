import { presentPipelineTaskResult } from './pipeline-result'
import type { ProjectTaskRuntimeReadService } from '../../../runtime/project-task-runtime-read.service'
import { ControlProjectTaskExecutionCommand } from '../../../commands/control-project-task-execution.command'
import { projectTaskModelView } from '../task-result-context'
import { taskResultReadToolSchema } from '../../../runtime/project-task-result-page'
import { projectTaskPlanSchema } from '../../../project-task-plan.schema'
import { defineAgentTool, emitResourceCard } from '@xpert-ai/plugin-sdk'
import { HttpException, Logger } from '@nestjs/common'
import { t } from 'i18next'
import { AgentInvocationError } from '../../../../agent-invocation/invocation-errors'
import type { ProjectTaskDispatchService } from '../../../runtime/project-task-dispatch.service'
import { RunnableConfig } from '@langchain/core/runnables'
import { tool } from '@langchain/core/tools'
import { CommandBus } from '@nestjs/cqrs'
import {
    type ProjectTaskDecision,
    getToolCallFromConfig,
    projectTaskDispatchToolInputSchema,
    projectTaskDecisionToolInputSchema,
    agentDeliveryRecoverySchema
} from '@xpert-ai/contracts'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { v5 as uuidv5 } from 'uuid'
import {
    UpdateProjectTaskPlanCommand,
    DispatchProjectTaskCommand,
    DecideProjectTaskReferenceCommand,
    GetProjectRuntimeTaskCommand,
    ReadProjectTaskResultCommand,
    RecoverProjectTaskDeliveryCommand,
    ListProjectRuntimeBindingsCommand
} from '../../../runtime/project-task-dispatch.command'
import { ProjectTaskCaller, projectTaskCallerSchema } from '../../../runtime/project-task-dispatch.schema'
import { projectTaskRuntimeError } from '../../../runtime/project-task-runtime.errors'
import { ProjectToolEnum } from '../constants'
import { ProjectTaskResultUnavailable } from '../../../runtime/project-task-result-unavailable'

// Checkpoint replay can use a new Agent run. Keep identity tied to the persisted tool call,
// not the current executionId or mutable arguments; changed arguments must still conflict.
function requestId(projectId: string, operation: ProjectToolEnum, caller: ProjectTaskCaller) {
    return uuidv5(
        JSON.stringify([
            'xpert.project-tasks.tool.v1',
            projectId,
            caller.conversationId,
            caller.threadId,
            caller.type,
            caller.xpertId ?? null,
            caller.agentKey,
            operation,
            caller.sourceMessageId
        ]),
        uuidv5.URL
    )
}

export function createProjectRuntimeTools(
    context: Pick<
        IAgentMiddlewareContext,
        'projectId' | 'conversationId' | 'threadId' | 'executionId' | 'callerType' | 'xpertId' | 'agentKey'
    >,
    commandBus: CommandBus,
    assertPermission: (action: 'view' | 'edit') => Promise<unknown>
) {
    const caller = (config?: RunnableConfig) => {
        // Runnable config is host-owned, separate from model input. Legacy middleware hosts are Assistant callers.
        const configurable = config?.configurable
        const parsed = projectTaskCallerSchema.safeParse({
            type: context.callerType ?? 'xpert',
            executionId: configurable?.executionId ?? context.executionId,
            conversationId: context.conversationId,
            threadId: configurable?.thread_id ?? context.threadId,
            xpertId: context.xpertId ?? undefined,
            agentKey: context.agentKey,
            sourceMessageId: getToolCallFromConfig(config)?.id ?? configurable?.tool_call_id
        })
        if (!parsed.success) throw projectTaskRuntimeError('Scope')
        return parsed.data
    }
    return [
        tool(
            async (input) => {
                await assertPermission('edit')
                try {
                    return await commandBus.execute(
                        new ControlProjectTaskExecutionCommand(
                            context.projectId,
                            input.taskId,
                            input.executionId,
                            input.action
                        )
                    )
                } catch (error) {
                    if (
                        error instanceof AgentInvocationError &&
                        [
                            'ProviderChanged',
                            'ProviderUnavailable',
                            'ConcurrentUpdate',
                            'Unsupported',
                            'DispatchUnknown'
                        ].includes(error.code)
                    )
                        return {
                            taskId: input.taskId,
                            executionId: input.executionId,
                            action: input.action,
                            error: error.code,
                            message: error.message,
                            outcome: 'unknown',
                            recovery:
                                input.action === 'retry-result-delivery'
                                    ? 'Result delivery retry is unverified. Read project_get_task and inspect delivery evidence; do not rerun development or assume a notification was delivered.'
                                    : 'The control outcome is unverified. A stop intent may already be recorded. Read the current task before further action; do not claim termination or start replacement work without exit evidence. Explain the original error if operator assistance is needed.'
                        }
                    throw error
                }
            },
            {
                name: ProjectToolEnum.ControlExecution,
                schema: z
                    .object({
                        taskId: z.string().uuid(),
                        executionId: z.string().uuid(),
                        action: z.enum(['cancel', 'retry-result-delivery']),
                        reason: z.string().trim().min(1).max(2000),
                        changeSummary: z
                            .string()
                            .optional()
                            .describe('Concise summary of the requested action in the user’s language.')
                    })
                    .strict(),
                description:
                    'Control one existing execution after reading project_get_task. Use progress.summary, progress.observedAt, runtimeStartedAt, error and existing evidence to judge whether to keep waiting, investigate, or cancel; a live process alone does not prove productive work. Recoverable CLI errors are observations, not an automatic cancellation rule. action="cancel" requests termination of this exact execution and its owned processes; it does not cancel the project, delete files or accept the task. Explain the decision in reason. Only status="cancelled" with controlEvidence confirms termination; cancelling or unknown means completion is unverified. Read current state before any new attempt and never replay uncertain work. action="retry-result-delivery" retries eligible blocked/failed result notifications to the pinned recipient. It does not replay consumed results, clear stop barriers, rerun development or recollect report files; use project_recover_task_delivery for file recollection. retry-requested acknowledges the request, not confirmed delivery. Read project_get_task for current execution and delivery observations. This is an edit-authorized operation and cannot control another project or owner.'
            }
        ),
        defineAgentTool(
            async (input) => {
                await assertPermission('edit')
                const { taskId, executionId, expectedRevision, paths } = input
                try {
                    return await commandBus.execute(
                        new RecoverProjectTaskDeliveryCommand(context.projectId, taskId, executionId, {
                            expectedRevision,
                            paths
                        })
                    )
                } catch (error) {
                    // File recollection can reject a stale or ineligible result. Let the
                    // coordinator reassess it; authorization/control and launch errors stay fatal.
                    if (
                        error instanceof AgentInvocationError &&
                        ['InvalidRequest', 'ConcurrentUpdate', 'DeliveryRecoveryUnavailable', 'NotFound'].includes(
                            error.code
                        )
                    )
                        throw new HttpException(
                            t('server-ai:Error.ProjectTaskDeliveryRecoveryRejected', { reason: error.code }),
                            error.getStatus()
                        )
                    throw error
                }
            },
            {
                name: ProjectToolEnum.RecoverDelivery,
                schema: agentDeliveryRecoverySchema.extend({
                    taskId: z.string().uuid(),
                    executionId: z.string().uuid()
                }),
                description:
                    'Recover requested report-file or artifact delivery only for a succeeded execution with a stored result. Read project_get_task first and supply its invocation revision. Failed execution without a result is ineligible: inspect any existing report through authorized Project file tools, then decide continuation or blockage; do not repeat recovery unchanged. If artifact delivery was requested without fixed paths, supply exact relative file paths. No pending file delivery returns the current invocation unchanged; unsupported rereading returns DeliveryRecoveryUnavailable. This only reads the original authorized workspace; it does not restart coding, deployment or tests, create missing files, change the report path, or accept the task. After recovery, use the new result revision for independent review and acceptance.'
            }
        ),
        defineAgentTool(
            async (input) => {
                await assertPermission('edit')
                return commandBus.execute(
                    new UpdateProjectTaskPlanCommand(context.projectId, {
                        ...input,
                        taskId: input.taskId!,
                        expectedRevision: input.expectedRevision!
                    })
                )
            },
            {
                name: ProjectToolEnum.UpdatePlan,
                schema: projectTaskPlanSchema.extend({
                    predecessorIds: z.array(z.string().uuid()).max(100).optional()
                }),
                description:
                    'Persist task dependencies and schedule using the latest task revision. Set predecessorIds to the exact earlier task IDs before dispatching a dependent batch. Rejects cycles, cross-project dependencies and stale revisions. Does not start execution.'
            }
        ),
        tool(
            async (input, config) => {
                await assertPermission('edit')
                const actor = caller(config)
                const { changeSummary: _changeSummary, ...decisionInput } = input
                const decision: ProjectTaskDecision = await commandBus.execute(
                    new DecideProjectTaskReferenceCommand(
                        context.projectId,
                        {
                            ...decisionInput,
                            decisionRef: input.decisionRef,
                            outcome: input.outcome,
                            rationale: input.rationale,
                            requestId: requestId(context.projectId, ProjectToolEnum.DecideTask, actor)
                        },
                        actor
                    )
                )
                const pipeline =
                    decision.outcome === 'accept'
                        ? await presentPipelineTaskResult(
                              commandBus,
                              context.projectId,
                              context.conversationId,
                              decision.taskId,
                              config
                          )
                        : undefined
                return { ...decision, ...(pipeline ? { pipeline } : {}) }
            },
            {
                name: ProjectToolEnum.DecideTask,
                schema: projectTaskDecisionToolInputSchema.extend({
                    changeSummary: z
                        .string()
                        .max(240)
                        .optional()
                        .describe('Concise operation summary in the user’s language.')
                }),
                description:
                    'Assess the current requirements, delivered files and any assigned independent review, then decide accept or rework. Execution status is not a quality verdict: a settled failed or cancelled implementation can still have usable work. Read its original error, requestedDelivery, delivery receipts and actual files; explain verified coverage and remaining limitations. Missing reports or successful delivery alone prove neither completion nor failure. Changing task status does not repair execution or establish acceptance. Acceptance of a planning task does not approve a later human gate. Copy decisionRef unchanged from project_get_task.decisionOptions, supply outcome and a concise rationale; checks are optional. Acceptance records task completion and presents accepted outputs for an assigned Pipeline summary; no follow-up status or checklist completion update is needed. For grouped delivery read the summary task and use its reference to finish the summary and selected implementation together. Do not assemble IDs, versions, digests or evidence arrays. A stale reference requires rereading and reassessment, not guessing fields or restarting coding. For a file-stage summary, the host checks fileDelivery requirements before recording acceptance. Recover failed output delivery and reread the current decisionRef; a rejected acceptance did not complete the summary. The host validates identity, permissions and concurrency; you judge business quality. If a call outcome is uncertain, inspect the recorded decision before making a new call.'
            }
        ),
        tool(
            async (input, config) => {
                await assertPermission('edit')
                const actor = caller(config)
                const { changeSummary: _changeSummary, ...dispatchInput } = input
                let receipt: Awaited<ReturnType<ProjectTaskDispatchService['dispatch']>>
                try {
                    receipt = await commandBus.execute(
                        new DispatchProjectTaskCommand(
                            context.projectId,
                            {
                                ...dispatchInput,
                                taskId: input.taskId,
                                expectedRevision: input.expectedRevision,
                                instructions: input.instructions,
                                requestId: requestId(context.projectId, ProjectToolEnum.DispatchTask, actor)
                            },
                            actor
                        )
                    )
                } catch (error) {
                    // Selection errors must describe the requested purpose, not infer a review from an empty catalog field.
                    if (error instanceof AgentInvocationError && error.code === 'Unsupported')
                        return {
                            error: 'Unsupported',
                            message: error.message,
                            recovery:
                                input.purpose?.type === 'review'
                                    ? 'Read project_get_task and project_list_task_runtimes. Select an authorized binding whose reviewModes includes the requested mode; reuse the same task. Do not infer support from its name or create another task.'
                                    : 'Read project_get_task and project_list_task_runtimes. The selected runtime does not support this background implementation dispatch; report the provider capability blocker and reuse the same task after it is resolved. Empty reviewModes does not block implementation by itself. Do not create a replacement task or automatically replay an uncertain execution.'
                        }
                    throw error
                }
                if (receipt.card)
                    await emitResourceCard(receipt.card, config).catch(() => {
                        Logger.warn('Committed task delegation card could not be emitted', 'ProjectTasks')
                    })
                const { card: _card, ...result } = receipt
                return result
            },
            {
                name: ProjectToolEnum.DispatchTask,
                verboseParsingErrors: true,
                schema: projectTaskDispatchToolInputSchema
                    .innerType()
                    .extend({
                        changeSummary: z
                            .string()
                            .max(240)
                            .optional()
                            .describe('Concise operation summary in the user’s language.')
                    })
                    .superRefine(({ changeSummary: _summary, ...input }, context) => {
                        const parsed = projectTaskDispatchToolInputSchema.safeParse(input)
                        if (!parsed.success) for (const issue of parsed.error.issues) context.addIssue(issue)
                    })
                    .refine((input) => !input.reviewAsSubtask || input.purpose?.type === 'review', {
                        path: ['reviewAsSubtask'],
                        message:
                            'reviewAsSubtask=true is only valid for purpose.type=review. Omit it when dispatching implementation; assigning a reviewer does not start a review.'
                    }),
                description:
                    'Delegate a task using current revision and requirements from project_get_task. Check the Runtime delivery modes independently of reviewModes. File-stage summaries require immutable result artifacts for fileDelivery.files; request exact invocation-relative filenames, including stage reports and candidate files. Choose exactly one authorized bindingId or group-member target from project_list_task_runtimes. Group targets become responsible; external Runtimes preserve the owner or default to the current Assistant. A Project general agent must assign an owner. After dispatch, finish independent coordination and end the turn when waiting for results; durable result delivery resumes coordination. Do not poll unchanged status, sleep, or redispatch merely to wait. Choose a reviewer with "execution" in project_list_task_runtimes.reviewModes; independence comes from the separate task/session, not a different provider. Assign independent execution review with purpose={type:"implementation",reviewer:{bindingId,mode:"execution"}}. Later implementation attempts inherit that reviewer when omitted, with fresh authorization. Only when the latest recorded rework decision references an independent review, use purpose={type:"implementation",rework:{reviewExecutionId,feedback:"specific changes from the review"}} with that exact review execution ID. Never substitute a coordinator Assistant execution ID. feedback and reviewExecutionId belong inside rework, not directly inside purpose. If the rework decision has no independent review, omit rework, use purpose={type:"implementation"}, and put concrete recovery instructions in the top-level instructions field. Reuse the existing task with its current revision. Before retrying a failed or cancelled execution, inspect its diagnostic and existing workspace changes, commits and receipts. Pending steps or a missing final report do not prove that no work or side effects occurred. Identify what changed or why recovery is now feasible; unchanged authentication failures require assistance, not another identical dispatch. A new candidate still needs any required independent review. Dispatch review with purpose={type:"review",mode:"execution",candidatePaths:["candidate"],implementationExecutionId,implementationInvocationId,specificationDigest,evidence} using exact references from project_get_task. candidatePaths are exact Project-relative source/artifact paths. Omitting review mode retains evidence-only review. Set reviewAsSubtask=true with the implementation taskId to create or resume its pinned review task; later attempts use the returned projectTaskId without reviewAsSubtask. A new implementation gets a new review task. Ordinary tasks without fileDelivery need no report or artifact export. Optional delivery={mode:"files",paths:["relative/file"]} exports exact paths (no wildcards); include all files to deliver. If filenames are unknown, omit both paths and reportPath, then call project_recover_task_delivery after execution with the exact file list. Recovery cannot add files to a completed export. reportPath may select a known Markdown report. Review delivery paths are relative to its review workspace. Group targets do not support review or file delivery. Host-managed identities deduplicate replays; inspect uncertain outcomes before new attempts. Returns task/attempt/invocation IDs. Read independent review Markdown and use project_decide_task; the host verifies candidate identity, not business correctness. Judge a scoped testing task by its verified findings, including failures; completing that task does not accept the tested product.'
            }
        ),
        defineAgentTool(
            async (input, config) => {
                await assertPermission('view')
                const task = await commandBus.execute<
                    GetProjectRuntimeTaskCommand,
                    Awaited<ReturnType<ProjectTaskRuntimeReadService['get']>>
                >(new GetProjectRuntimeTaskCommand(context.projectId, input.taskId))
                const pipeline =
                    task.status === 'done'
                        ? await presentPipelineTaskResult(
                              commandBus,
                              context.projectId,
                              context.conversationId,
                              input.taskId,
                              config
                          )
                        : undefined
                return projectTaskModelView({ ...task, ...(pipeline ? { pipeline } : {}) })
            },
            {
                name: ProjectToolEnum.GetTask,
                schema: z.object({ taskId: z.string().uuid() }).strict(),
                description:
                    'Read requirements, children, attempts and authorized result excerpts. Each execution includes executionSettled, original error, requestedDelivery, delivery/consumption receipts, available results and file references, current progress and observation/start times. These are observations, not a business verdict. executionSettled confirms the execution has ended; it does not confirm that requirements were met. Assess those facts before deciding to wait, investigate or use project_control_task_execution; running is not proof of useful progress. Failed or cancelled status, pending task steps and a missing report do not establish an untouched workspace; inspect existing changes and public execution activity before recovery. Long reports have explicit paging references for project_read_task_result; excerpts alone do not establish acceptance. decisionOptions supplies fixed decisionRef values for current candidates or specific blocking diagnostics. Read the referenced review task and its Markdown before deciding. A summary reference decides overall delivery; an implementation reference decides only that child. Review tasks are findings, not decision targets: read their parent/implementation task to decide. For an already accepted Pipeline summary it retries reading outputs and displaying resource cards. This read never starts execution or accepts a task.'
            }
        ),
        tool(
            async ({ changeSummary: _changeSummary, ...input }, config) => {
                await assertPermission('view')
                try {
                    return await commandBus.execute(new ReadProjectTaskResultCommand(context.projectId, input))
                } catch (error) {
                    if (error instanceof ProjectTaskResultUnavailable)
                        return error.forCoordinator(
                            context.conversationId,
                            config?.configurable?.thread_id ?? context.threadId
                        )
                    throw error
                }
            },
            {
                name: ProjectToolEnum.ReadResult,
                schema: taskResultReadToolSchema,
                description:
                    'Read an exact page only when project_get_task provides an invocationId and result paging reference. Pipeline stage executions without invocationId have no Runtime report; do not guess revisions or read them with this tool. source="report" (default) reads result evidence; copy taskId, executionId and expectedRevision from its result paging reference or invocationRevision, never the task revision. source="prompt" reads the immutable archived delegation prompt and needs no expectedRevision. Reading a page does not poll or refresh the executor. Offset and limit count UTF-16 characters; follow nextOffset. A changed report revision requires rereading the task; never increment expectedRevision. A failed or cancelled invocation can have no report: read its error from project_get_task and decide recovery instead of repeating this read. Read needed evidence before deciding; omitted text is not evidence of success.'
            }
        ),
        tool(
            async (_, config) => {
                await assertPermission('edit')
                return commandBus.execute(new ListProjectRuntimeBindingsCommand(context.projectId, caller(config)))
            },
            {
                name: ProjectToolEnum.ListRuntimes,
                schema: z.object({}).strict(),
                description:
                    'List authorized Runtime bindings and Project-bound group members. For a group member, dispatch using its target object; the selected Assistant is automatically assigned responsibility. For a Runtime binding use bindingId and its host-verified reviewModes when assigning a reviewer. Execution review requires reviewModes to include "execution". An empty list cannot review; a distinct binding is not required for an independent review session. Existing responsibility is preserved, otherwise the current Assistant becomes responsible. Supply exactly one of target or bindingId.'
            }
        )
    ]
}
