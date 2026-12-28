import {
    projectSetupApplyInputSchema,
    projectSetupPreviewInputSchema,
    sopHandoffEnvelopeSchema,
    sopHandoffEventSchema,
    sopHandoffExecutionReceiptSchema
} from '@xpert-ai/contracts'
import type { ProjectPipelineGraph } from '@xpert-ai/contracts'
import { ProjectPipelineSetupService } from '../pipeline/setup/project-setup.service'
import { timeline, TASKS_VIEW_PROVIDER } from './project-views'
import { resolveTaskViewQuery, useCompactPipelineGraph } from '../services/project-task-read-access'
import { projectHostAccess, taskOperations } from '../services/project-action.policy'
import { builtinIcon } from '../../shared/icons/builtin-icons'
import { ProjectPipelineOperationActionsService } from '../pipeline/operation-actions/operation-actions.service'
import { projectPipelineParticipantUpdateSchema, projectPipelineOperationActionSchema } from '@xpert-ai/contracts'
import { executionSummaryDto, taskIndexDto } from './task-data/task-view.dto'
import { projectTaskDecisionToolInputSchema } from '@xpert-ai/contracts'
import { NotFoundException } from '@nestjs/common'
import type { XpertViewFileAccessRequest } from '@xpert-ai/contracts'
import { PipelineTaskFilesService } from './task-data/pipeline-task-files.service'
import { readTaskView } from './task-data/task-view.reader'
import { projectTaskPlanSchema } from '../project-task-plan.schema'
import { compactTaskAvatars } from './project-task-avatars'
import { projectRemoteEntry } from './project-remote-entry'
import { z } from 'zod'
import { t } from 'i18next'
import { AGENT_WORKBENCH_SLOT, WORKBENCH_ASSISTANT_EXECUTION_TARGET, codingExecutionViewKey } from '@xpert-ai/contracts'
import type {
    XpertResolvedViewHostContext,
    XpertExtensionViewManifest,
    XpertViewActionRequest,
    XpertViewQuery
} from '@xpert-ai/contracts'
import {
    ViewExtensionProvider,
    type IXpertViewExtensionProvider,
    type ProjectPipelineOperationContext
} from '@xpert-ai/plugin-sdk'
import { ProjectTaskGraphService } from '../services/project-task-graph.service'
import { ProjectTaskRuntimeReadService } from '../runtime/project-task-runtime-read.service'
import { ProjectTaskDecisionService } from '../runtime/project-task-decision.service'
import {
    projectTaskDecisionInputSchema,
    projectPipelineDecisionSchema,
    projectPipelineNextRoundSchema,
    projectPipelineEvidenceRefSchema,
    projectPipelineCancelSchema,
    projectPipelineRetrySchema,
    pipelineTemplateConfigureInput,
    projectPipelineProviderActionCommandSchema,
    projectPipelineAnalyticsInputSchema,
    projectPipelineCatalogRequestSchema
} from '@xpert-ai/contracts'
import { ProjectPipelineProviderActionsService } from '../pipeline/provider-actions/provider-actions.service'
import { ProjectPipelineCatalogService } from '../pipeline/configuration/pipeline-catalog.service'
import { pipelineBindingsPageInput } from '../pipeline/configuration/pipeline-bindings.service'
import { ProjectPipelineQueryService } from '../pipeline/queries/pipeline-query.service'
import { ProjectPipelineAnalyticsService } from '../pipeline/queries/pipeline-analytics.service'
import { ProjectPipelineCommandsService } from '../pipeline/runtime/pipeline-commands.service'
import { ProjectPipelineEvidenceAccessService } from '../pipeline/runtime/pipeline-evidence-access.service'
import { ProjectPipelineWorkspaceService } from '../pipeline/queries/pipeline-workspace.service'
import { ProjectPipelineSopHandoffStore } from '../pipeline/sop-handoff/sop-handoff.store'
import { ProjectPipelineSopHandoffDispatchAdapter } from '../pipeline/sop-handoff/sop-handoff.adapters'
import { pipelineProjectionConflict } from '../pipeline/projection/pipeline-projection.errors'
import { CommandBus } from '@nestjs/cqrs'
import { ConfigureProjectPipelineParticipantCommand, ResolveProjectTaskExecutionCommand } from '../commands/index'
import { projectTaskLabels } from './project-tasks.i18n'

/** Built-in project management View provider; other task Views share the same runtime API. */
@ViewExtensionProvider(TASKS_VIEW_PROVIDER)
export class ProjectTasksViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly tasks: ProjectTaskGraphService,
        private readonly runtime: ProjectTaskRuntimeReadService,
        private readonly decisions: ProjectTaskDecisionService,
        private readonly pipelines: ProjectPipelineQueryService,
        private readonly pipelineCommands: ProjectPipelineCommandsService,
        private readonly pipelineEvidence: ProjectPipelineEvidenceAccessService,
        private readonly pipelineCatalog: ProjectPipelineCatalogService,
        private readonly providerActions: ProjectPipelineProviderActionsService,
        private readonly pipelineAnalytics: ProjectPipelineAnalyticsService,
        private readonly operationActions: ProjectPipelineOperationActionsService,
        private readonly workspaces: ProjectPipelineWorkspaceService,
        private readonly handoffs: ProjectPipelineSopHandoffStore,
        private readonly handoffDispatch: ProjectPipelineSopHandoffDispatchAdapter,
        private readonly commands: CommandBus,
        private readonly setup?: ProjectPipelineSetupService,
        private readonly files?: PipelineTaskFilesService
    ) {}
    supports(context: XpertResolvedViewHostContext) {
        return context.hostType === 'project' || context.hostType === 'agent'
    }
    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        const agent = context.hostType === 'agent'
        if (slot !== (agent ? AGENT_WORKBENCH_SLOT : timeline.slot)) return []
        if (agent && !context.runtimeScope?.projectId) return []
        return [
            {
                key: 'timeline',
                fileAccess: { purposes: ['download'] },
                title: projectTaskLabels.title,
                hostType: context.hostType,
                // Workbench can run in an isolated ChatKit iframe without the host icon font.
                icon: {
                    type: 'svg',
                    value: builtinIcon('tasks')
                },
                ...(agent
                    ? {
                          activation: { requiredFeatures: ['project.tasks'] },
                          workbench: { openMode: 'on-demand' as const, menu: { enabled: true, order: 50 } }
                      }
                    : {}),
                slot,
                order: 0,
                refreshable: true,
                source: { provider: TASKS_VIEW_PROVIDER },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'project-tasks' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: { mode: 'platform', querySchema: { supportsParameters: true }, cache: { enabled: false } },
                clientCommands: [
                    { key: 'workbench.navigation.open', label: projectTaskLabels.openExecution },
                    ...(agent
                        ? [
                              { key: 'assistant.context.set', label: projectTaskLabels.setContext },
                              {
                                  key: 'project.pipeline.history.update',
                                  label: projectTaskLabels.rememberPosition
                              }
                          ]
                        : [])
                ],
                actions: [
                    ...(!agent
                        ? [
                              {
                                  key: 'pipeline-setup-preview',
                                  label: projectTaskLabels.previewAssistants,
                                  actionType: 'invoke' as const,
                                  requiredHostAccess: 'manage' as const
                              },
                              {
                                  key: 'pipeline-setup-apply',
                                  label: projectTaskLabels.addAssistants,
                                  actionType: 'invoke' as const,
                                  requiredHostAccess: 'manage' as const
                              }
                          ]
                        : []),
                    {
                        key: 'pipeline-configure',
                        label: projectTaskLabels.configurePipeline,
                        actionType: 'invoke',
                        requiredHostAccess: 'manage'
                    },
                    {
                        key: 'pipeline-participant-configure',
                        label: projectTaskLabels.configureResponsibility,
                        actionType: 'invoke',
                        requiredHostAccess: 'manage'
                    },
                    {
                        key: 'pipeline-configurations',
                        label: projectTaskLabels.savedConfigurations,
                        actionType: 'invoke',
                        requiredHostAccess: 'manage'
                    },
                    ...[
                        'task-detail',
                        'workspace-target',
                        'decide-task',
                        'decide-task-reference',
                        'cancel-attempt',
                        'request-check',
                        'pipeline-list',
                        'pipeline-rounds',
                        'pipeline-graph',
                        'pipeline-refresh',
                        'pipeline-analytics',
                        'pipeline-decision',
                        'pipeline-next-round',
                        'pipeline-evidence',
                        'pipeline-cancel',
                        'pipeline-retry',
                        'pipeline-catalog',
                        'pipeline-template-versions',
                        'pipeline-operation-actions',
                        'pipeline-provider-actions',
                        'pipeline-provider-node-details',
                        'pipeline-provider-action',
                        'pipeline-handoff',
                        'pipeline-handoff-accept',
                        'pipeline-handoff-execute'
                    ].map((key) => ({
                        key,
                        requiredHostAccess: projectHostAccess(taskOperations, key),
                        label: projectTaskLabels.taskResult,
                        actionType: 'invoke' as const,
                        placement: 'toolbar' as const
                    })),
                    {
                        key: 'pipeline-operation-action',
                        requiredHostAccess: 'manage',
                        label: projectTaskLabels.taskResult,
                        actionType: 'invoke',
                        placement: 'toolbar'
                    },
                    {
                        key: 'execution-target',
                        label: projectTaskLabels.openExecution,
                        actionType: 'invoke',
                        placement: 'toolbar'
                    },
                    {
                        key: 'change',
                        requiredHostAccess: projectHostAccess(taskOperations, 'change'),
                        label: projectTaskLabels.updatePlan,
                        actionType: 'invoke',
                        placement: 'toolbar'
                    }
                ]
            }
        ]
    }
    private context(context: XpertResolvedViewHostContext) {
        const projectId = context.hostType === 'project' ? context.hostId : context.runtimeScope?.projectId
        if (!projectId || !context.userId) throw Error(t('server-ai:Error.ProjectTaskContextRequired'))
        return {
            projectId,
            actor: { tenantId: context.tenantId, organizationId: context.organizationId, userId: context.userId }
        }
    }
    async resolveViewFile(context: XpertResolvedViewHostContext, key: string, input: XpertViewFileAccessRequest) {
        if (key !== 'timeline' || !this.files) throw new NotFoundException()
        return this.files.download(this.context(context), input)
    }
    async getViewData(context: XpertResolvedViewHostContext, _viewKey?: string, query?: XpertViewQuery) {
        const taskContext = this.context(context)
        const input = resolveTaskViewQuery(taskContext.projectId, query?.parameters)
        if (input) return readTaskView(this.tasks, this.runtime, taskContext, input, this.files)
        const graph = await this.tasks.graph(taskContext)
        if (query?.parameters?.compactAvatars !== true) return { item: graph }
        const versions = z
            .array(z.string().regex(/^[a-f0-9]{64}$/))
            .max(128)
            .parse(query.parameters.avatarVersions ?? [])
        return compactTaskAvatars(graph, versions)
    }
    async executeViewAction(
        context: XpertResolvedViewHostContext,
        _viewKey: string,
        actionKey: string,
        request: XpertViewActionRequest
    ) {
        if (
            context.hostType === 'project' &&
            this.setup &&
            (actionKey === 'pipeline-setup-preview' || actionKey === 'pipeline-setup-apply')
        ) {
            const { projectId } = this.context(context)
            if (actionKey === 'pipeline-setup-preview') {
                const { choice, projectType, entryXpertId, appointmentIds } = projectSetupPreviewInputSchema.parse(
                    request.input
                )
                return {
                    success: true,
                    data: await this.setup.preview(
                        {
                            projectType: {
                                applicationKey: projectType.applicationKey,
                                projectTypeKey: projectType.projectTypeKey
                            },
                            entryXpertId,
                            appointmentIds,
                            choice: choice
                                ? {
                                      sopKey: choice.sopKey,
                                      templateRef: choice.templateRef,
                                      contributionKey: choice.contributionKey
                                  }
                                : undefined
                        },
                        projectId
                    )
                }
            }
            const { choice, projectType, entryXpertId, appointmentIds, previewDigest, confirmInstallationLink } =
                projectSetupApplyInputSchema.parse(request.input)
            return {
                success: true,
                data: await this.setup.apply(projectId, {
                    projectType: {
                        applicationKey: projectType.applicationKey,
                        projectTypeKey: projectType.projectTypeKey
                    },
                    entryXpertId,
                    appointmentIds,
                    previewDigest,
                    confirmInstallationLink,
                    choice: {
                        sopKey: choice.sopKey,
                        templateRef: choice.templateRef,
                        contributionKey: choice.contributionKey
                    }
                })
            }
        }
        if (actionKey === 'pipeline-operation-actions') {
            const input = z
                .object({ instanceId: z.string().uuid(), nodeInstanceId: z.string().uuid() })
                .strict()
                .parse(request.input)
            return {
                success: true,
                data: await this.operationActions.list(this.context(context), {
                    instanceId: input.instanceId,
                    nodeInstanceId: input.nodeInstanceId
                })
            }
        }
        if (actionKey === 'pipeline-operation-action')
            return {
                success: true,
                data: await this.operationActions.submit(
                    this.context(context),
                    projectPipelineOperationActionSchema.parse(request.input)
                )
            }
        if (actionKey === 'workspace-target') {
            const input = z
                .object({
                    pipelineNodeId: z.string().uuid().optional(),
                    roundId: z.string().uuid().optional(),
                    instanceId: z.string().uuid().optional()
                })
                .strict()
                .parse(request.input)
            const { projectId } = this.context(context)
            // Resolve the registered business entry through live Project and Assistant authorization.
            const entry = await this.workspaces.entry(
                this.context(context),
                {
                    ...input,
                    ...(context.hostType === 'agent' ? { xpertId: context.hostId } : {})
                },
                'navigation'
            )
            if (entry.kind === 'node-navigation') return { success: true, data: entry.target }
            if (entry.kind === 'project')
                return {
                    success: true,
                    data: {
                        target: 'project.application' as const,
                        projectId
                    }
                }
            if (entry.kind !== 'assistant' || (context.hostType === 'agent' && entry.xpertId !== context.hostId))
                throw Error(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
            return {
                success: true,
                data: {
                    target: context.hostType === 'agent' ? 'workbench.view' : 'assistant.project',
                    projectId,
                    xpertId: entry.xpertId,
                    viewKey: entry.viewKey,
                    selectionId: entry.selectionId,
                    parameters: entry.parameters
                }
            }
        }
        if (actionKey === 'pipeline-provider-node-details') {
            const input = z
                .object({ instanceId: z.string().uuid(), nodeInstanceId: z.string().uuid() })
                .strict()
                .parse(request.input)
            return {
                success: true,
                data: await this.providerActions.describe(this.context(context), {
                    instanceId: input.instanceId,
                    nodeInstanceId: input.nodeInstanceId
                })
            }
        }
        if (actionKey === 'pipeline-provider-actions') {
            const input = z
                .object({ instanceId: z.string().uuid(), nodeInstanceId: z.string().uuid() })
                .strict()
                .parse(request.input)
            return {
                success: true,
                data: await this.providerActions.list(this.context(context), {
                    instanceId: input.instanceId,
                    nodeInstanceId: input.nodeInstanceId
                })
            }
        }
        if (actionKey === 'pipeline-handoff') {
            const input = z
                .object({
                    instanceId: z.string().uuid(),
                    roundId: z.string().uuid(),
                    nodeInstanceId: z.string().uuid()
                })
                .strict()
                .parse(request.input)
            const result = await this.handoffs.readForNode(this.context(context), {
                instanceId: input.instanceId!,
                roundId: input.roundId!,
                nodeInstanceId: input.nodeInstanceId!
            })
            return {
                success: true,
                data: result
                    ? {
                          envelope: sopHandoffEnvelopeSchema.parse(result.envelope),
                          receipt: result.receipt ? sopHandoffExecutionReceiptSchema.parse(result.receipt) : null,
                          events: result.events.map((event) => sopHandoffEventSchema.parse(event))
                      }
                    : null
            }
        }
        if (actionKey === 'pipeline-handoff-accept' || actionKey === 'pipeline-handoff-execute') {
            const input = z
                .object({
                    instanceId: z.string().uuid(),
                    roundId: z.string().uuid(),
                    nodeInstanceId: z.string().uuid()
                })
                .strict()
                .parse(request.input)
            const handoffInput = {
                instanceId: input.instanceId!,
                roundId: input.roundId!,
                nodeInstanceId: input.nodeInstanceId!
            }
            const taskContext = this.context(context)
            const graph = await this.pipelines.graph(taskContext, handoffInput.instanceId, {
                roundId: handoffInput.roundId
            })
            const node = graph.nodes.find((item) => item.id === handoffInput.nodeInstanceId)
            if (!node || graph.roundId !== handoffInput.roundId)
                throw new NotFoundException(t('server-ai:Error.ProjectPipelineNotFound'))

            const current = await this.handoffs.readForNode(taskContext, handoffInput)
            if (!current) throw pipelineProjectionConflict('HANDOFF_NOT_FOUND')
            const operationId = current.envelope.handoffId
            const operationContext = this.handoffOperationContext(
                taskContext,
                graph,
                handoffInput.nodeInstanceId,
                current.envelope,
                operationId
            )
            if (actionKey === 'pipeline-handoff-accept') {
                await this.handoffDispatch.accept(operationContext, current.envelope)
            } else {
                await this.handoffDispatch.execute(operationContext, current.envelope)
            }

            const result = await this.handoffs.readForNode(taskContext, handoffInput)
            return { success: true, data: result ? handoffProjection(result) : null, refresh: true }
        }
        if (actionKey === 'pipeline-provider-action')
            return {
                success: true,
                data: await this.providerActions.submit(
                    this.context(context),
                    projectPipelineProviderActionCommandSchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-participant-configure')
            return {
                success: true,
                data: await this.commands.execute(
                    new ConfigureProjectPipelineParticipantCommand(
                        this.context(context),
                        projectPipelineParticipantUpdateSchema.parse(request.input)
                    )
                )
            }
        if (actionKey === 'pipeline-catalog' || actionKey === 'pipeline-template-versions') {
            return {
                success: true,
                data: await this.pipelineCatalog.list(
                    this.context(context),
                    projectPipelineCatalogRequestSchema.parse(request.input),
                    actionKey === 'pipeline-template-versions'
                )
            }
        }
        if (actionKey === 'pipeline-configure') {
            const { reference, configuration } = pipelineTemplateConfigureInput.parse(request.input)
            return {
                success: true,
                data: await this.pipelineCatalog.configure(this.context(context), configuration, false, reference)
            }
        }
        if (actionKey === 'pipeline-configurations')
            return {
                success: true,
                data: await this.pipelineCatalog.bindingView(
                    this.context(context),
                    pipelineBindingsPageInput.parse(request.input)
                )
            }
        if (
            actionKey === 'pipeline-analytics' &&
            request.input &&
            typeof request.input === 'object' &&
            'window' in request.input
        ) {
            const { window } = z.object({ window: projectPipelineAnalyticsInputSchema }).strict().parse(request.input)
            return { success: true, data: await this.pipelineAnalytics.dashboard(this.context(context), window) }
        }
        if (actionKey === 'pipeline-analytics')
            return {
                success: true,
                data: await this.pipelineAnalytics.read(
                    this.context(context),
                    projectPipelineAnalyticsInputSchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-list') {
            const input = z
                .object({ after: z.string().uuid().optional(), search: z.string().trim().max(200).optional() })
                .strict()
                .parse(request.input)
            return { success: true, data: await this.pipelines.list(this.context(context), input) }
        }
        if (actionKey === 'pipeline-rounds') {
            const input = z
                .object({ instanceId: z.string().uuid(), after: z.string().uuid().optional() })
                .strict()
                .parse(request.input)
            return {
                success: true,
                data: await this.pipelines.rounds(this.context(context), input.instanceId, { after: input.after })
            }
        }
        if (actionKey === 'pipeline-graph') {
            const input = z
                .object({
                    instanceId: z.string().uuid(),
                    roundId: z.string().uuid().optional(),
                    includeClock: z.literal(true).optional(),
                    contractVersion: z.literal(2).optional()
                })
                .strict()
                .parse(request.input)
            const taskContext = this.context(context)
            const compact = useCompactPipelineGraph(taskContext.projectId, input.contractVersion)
            const options = { roundId: input.roundId, ...(compact ? { compact: true } : {}) }
            const { graph, clock } = input.includeClock
                ? await this.pipelines.graphView(taskContext, input.instanceId, options)
                : { graph: await this.pipelines.graph(taskContext, input.instanceId, options), clock: null }
            return {
                success: true,
                data: compact
                    ? {
                          ...graph,
                          clock,
                          tasks: {
                              ...graph.tasks,
                              tasks: taskIndexDto(graph.tasks),
                              executions: graph.tasks.executions.map(executionSummaryDto)
                          }
                      }
                    : input.includeClock
                      ? { ...graph, clock }
                      : graph
            }
        }
        if (actionKey === 'pipeline-refresh') {
            const input = z.object({ instanceId: z.string().uuid() }).strict().parse(request.input)
            const contextScope = this.context(context)
            const graph = await this.pipelines.graph(contextScope, input.instanceId)
            if (graph.instance.authority === 'platform') return { success: true, data: { status: 'ready' } }
            return {
                success: true,
                data: await this.pipelines.refresh(contextScope, {
                    providerRef: graph.instance.ownerRef,
                    sourceKey: graph.instance.sourceKey
                })
            }
        }
        if (actionKey === 'pipeline-decision')
            return {
                success: true,
                refresh: true,
                data: await this.pipelineCommands.decide(
                    this.context(context),
                    projectPipelineDecisionSchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-next-round')
            return {
                success: true,
                refresh: true,
                data: await this.pipelineCommands.nextRound(
                    this.context(context),
                    projectPipelineNextRoundSchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-cancel')
            return {
                success: true,
                refresh: true,
                data: await this.pipelineCommands.cancel(
                    this.context(context),
                    projectPipelineCancelSchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-retry')
            return {
                success: true,
                refresh: true,
                data: await this.pipelineCommands.retry(
                    this.context(context),
                    projectPipelineRetrySchema.parse(request.input)
                )
            }
        if (actionKey === 'pipeline-evidence')
            return {
                success: true,
                data: await this.pipelineEvidence.read(
                    this.context(context),
                    projectPipelineEvidenceRefSchema.parse(request.input)
                )
            }
        if (actionKey === 'task-detail') {
            const input = z.object({ taskId: z.string().uuid() }).strict().parse(request.input)
            return { success: true, data: await this.runtime.get(this.context(context).projectId, input.taskId) }
        }
        if (actionKey === 'decide-task-reference') {
            const input = projectTaskDecisionToolInputSchema
                .extend({ requestId: z.string().uuid() })
                .parse(request.input)
            await this.decisions.decideReference(this.context(context).projectId, {
                ...input,
                requestId: input.requestId,
                decisionRef: input.decisionRef,
                outcome: input.outcome,
                rationale: input.rationale
            })
            return { success: true, refresh: true }
        }
        if (actionKey === 'decide-task') {
            return {
                success: true,
                data: await this.decisions.decide(
                    this.context(context).projectId,
                    projectTaskDecisionInputSchema.parse(request.input)
                ),
                refresh: true
            }
        }
        if (actionKey === 'cancel-attempt' || actionKey === 'request-check') {
            const input = z
                .object({ taskId: z.string().uuid(), executionId: z.string().uuid() })
                .strict()
                .parse(request.input)
            return {
                success: true,
                data: await this.runtime.control(
                    this.context(context).projectId,
                    input.taskId,
                    input.executionId,
                    actionKey === 'cancel-attempt' ? 'cancel' : 'request-check'
                ),
                refresh: true
            }
        }
        if (actionKey === 'execution-target') {
            const input = z
                .object({
                    taskExecutionId: z.string().uuid(),
                    destination: z.enum(['execution', 'conversation']).optional()
                })
                .strict()
                .parse(request.input)
            const target = await this.commands.execute(
                new ResolveProjectTaskExecutionCommand(this.context(context), {
                    kind: 'task_execution',
                    taskExecutionId: input.taskExecutionId!
                })
            )
            if (target.kind === 'runtime_invocation') {
                if (input.destination === 'conversation')
                    throw Error(t('server-ai:Error.ProjectTaskExecutionUnavailable'))
                return {
                    success: true,
                    data: {
                        target: 'assistant.project',
                        projectId: target.projectId,
                        viewKey: target.codingInvocationId ? codingExecutionViewKey : 'platform.agent-results__results',
                        selectionId: target.invocationId
                    }
                }
            }
            if (input.destination === 'conversation')
                return {
                    success: true,
                    data: {
                        target: 'assistant.conversation',
                        projectId: target.projectId,
                        conversationId: target.conversationId,
                        threadId: target.threadId,
                        xpertId: target.xpertId
                    }
                }
            if (target.invocationId || target.codingInvocationId)
                return {
                    success: true,
                    data: {
                        // The Agent Workbench already has the authorized project scope. A project
                        // navigation would mint a new Desktop chat session and clear its thread.
                        target: context.hostType === 'agent' ? 'workbench.view' : 'assistant.project',
                        viewKey: target.codingInvocationId ? codingExecutionViewKey : 'platform.agent-results__results',
                        selectionId: target.invocationId ?? target.codingInvocationId,
                        projectId: target.projectId,
                        conversationId: target.conversationId,
                        xpertId: target.xpertId
                    }
                }
            return {
                success: true,
                data: {
                    target: WORKBENCH_ASSISTANT_EXECUTION_TARGET,
                    projectId: target.projectId,
                    conversationId: target.conversationId,
                    threadId: target.threadId,
                    executionId: target.agentExecutionId,
                    xpertId: target.xpertId
                }
            }
        }
        if (actionKey !== 'change') throw Error(t('server-ai:Error.ProjectTaskActionUnsupported'))
        const input = projectTaskPlanSchema.parse(request.input)
        const graph = await this.tasks.change(this.context(context), {
            ...input,
            taskId: input.taskId!,
            expectedRevision: input.expectedRevision!
        })
        return { success: true, data: graph, refresh: true }
    }
    async getRemoteComponentEntry() {
        return projectRemoteEntry('project-tasks', 'Project tasks')
    }

    private handoffOperationContext(
        context: ReturnType<ProjectTasksViewProvider['context']>,
        graph: ProjectPipelineGraph,
        nodeInstanceId: string,
        envelope: ReturnType<typeof sopHandoffEnvelopeSchema.parse>,
        operationId: string
    ): ProjectPipelineOperationContext {
        return {
            projectId: context.projectId,
            actor: context.actor,
            work: {
                instanceId: graph.instance.id,
                runId: graph.runId,
                roundId: graph.roundId,
                nodeInstanceId,
                operationId,
                inputDigest: graph.round.inputDigest,
                generation: graph.round.generation
            },
            idempotencyKey: envelope.idempotencyKey,
            inputs: {},
            context: {},
            parameters: { handoff: envelope },
            subjects: []
        }
    }
}

function handoffProjection(result: Awaited<ReturnType<ProjectPipelineSopHandoffStore['readForNode']>>) {
    if (!result) return null
    return {
        envelope: sopHandoffEnvelopeSchema.parse(result.envelope),
        receipt: result.receipt ? sopHandoffExecutionReceiptSchema.parse(result.receipt) : null,
        events: result.events.map((event) => sopHandoffEventSchema.parse(event))
    }
}
