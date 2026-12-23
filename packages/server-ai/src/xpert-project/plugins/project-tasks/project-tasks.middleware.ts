import { projectTaskModelMessages } from './task-result-context'
import { Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ProjectPipelineCommandsRuntimeCapability } from '@xpert-ai/plugin-sdk'
import { createPipelineResultTools } from './tools/pipeline-results'
import { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { XpertProjectService } from '../../project.service'
import { XpertProjectTaskService } from '../../services/project-task.service'
import { projectTaskRuntimeError } from '../../runtime/project-task-runtime.errors'
import { PROJECT_TASKS_ICON, PROJECT_TASKS_MIDDLEWARE, PROJECT_TASK_TOOL_TITLES, ProjectToolEnum } from './constants'
import { createCreateTasksTool } from './tools/create'
import { createStartPipelineTool } from './tools/pipeline'
import { ProjectPipelineBindingsService } from '../../pipeline/configuration/pipeline-bindings.service'
import { createListTasksTool } from './tools/list'
import { createUpdateTasksTool } from './tools/update'
import { createProjectRuntimeTools } from './tools/runtime'
import { waitForPendingTaskReport } from './task-result-wait'

const optionsSchema = z.object({ tools: z.array(z.nativeEnum(ProjectToolEnum)).optional() }).strict()

/** Built-in registration stays selectable as a Plugin; project/actor scope is host-owned, never node options. */
@Injectable()
@AgentMiddlewareStrategy(PROJECT_TASKS_MIDDLEWARE)
export class ProjectTasksMiddleware implements IAgentMiddlewareStrategy<z.output<typeof optionsSchema>> {
    readonly meta: TAgentMiddlewareMeta = {
        name: PROJECT_TASKS_MIDDLEWARE,
        features: ['project.tasks'],
        featureLabels: { 'project.tasks': { en_US: 'Project tasks', zh_Hans: '项目任务' } },
        label: { en_US: 'Project Tasks', zh_Hans: '项目任务' },
        description: {
            en_US: 'Manage tasks and explicitly delegate them to authorized runtimes in the current project.',
            zh_Hans: '管理当前项目的任务，并显式委托给已授权的执行器。'
        },
        icon: PROJECT_TASKS_ICON,
        configSchema: {
            type: 'object',
            properties: {
                tools: {
                    type: 'array',
                    items: { type: 'string', enum: Object.values(ProjectToolEnum) },
                    description: {
                        en_US: 'Expose only these tools. Omit to expose all Project Tasks tools. Existing authorization still applies.',
                        zh_Hans: '仅暴露选中的工具；不配置时暴露全部项目任务工具。所有调用仍遵守原有权限。'
                    }
                }
            },
            additionalProperties: false
        }
    }

    constructor(
        private readonly commandBus: CommandBus,
        private readonly projects: XpertProjectService,
        private readonly tasks: XpertProjectTaskService,
        private readonly pipelineBindings: ProjectPipelineBindingsService,
        private readonly queryBus: QueryBus
    ) {}

    getToolNames() {
        return Object.values(ProjectToolEnum)
    }

    createMiddleware(options: z.output<typeof optionsSchema>, context: IAgentMiddlewareContext): AgentMiddleware {
        const parsed = optionsSchema.safeParse(options ?? {})
        if (!parsed.success) throw projectTaskRuntimeError('Invalid')
        const { projectId, conversationId } = context
        // Schema discovery has no active project. Execution must still fail closed before touching any service.
        const assertPermission = async (action: 'view' | 'edit') => {
            if (!z.string().uuid().safeParse(projectId).success) throw projectTaskRuntimeError('Scope')
            await this.projects.assertToolPermission(projectId, action)
        }
        const view = () => assertPermission('view')
        const edit = () => assertPermission('edit')
        const tools = [
            createStartPipelineTool(
                context,
                this.pipelineBindings,
                {
                    start: (scope, input) =>
                        context.runtime.capabilities
                            .require(ProjectPipelineCommandsRuntimeCapability)
                            .start(scope, input)
                },
                edit
            ),
            ...createPipelineResultTools(context, this.queryBus, view),
            createListTasksTool({ projectId, service: this.tasks, assertPermission: view }),
            createCreateTasksTool({
                projectId,
                service: this.tasks,
                conversationId,
                defaultAssigneeXpertId: context.callerType === 'project_agent' ? undefined : context.xpertId,
                assertPermission: edit
            }),
            createUpdateTasksTool({ projectId, service: this.tasks, assertPermission: edit }),
            ...createProjectRuntimeTools(context, this.commandBus, assertPermission)
        ].filter((tool) => parsed.data.tools === undefined || parsed.data.tools.some((name) => name === tool.name))
        for (const tool of tools) {
            const name = this.getToolNames().find((name) => name === tool.name)
            tool.metadata = { ...tool.metadata, toolName: PROJECT_TASK_TOOL_TITLES[name] }
            tool.verboseParsingErrors = true
            tool.description +=
                ' In user-facing replies, summarize the task name, executor, outcome and next step concisely. Keep IDs, revisions, request IDs, bindings and evidence references in tool calls; only show them when the user explicitly asks for diagnostics. Execution cards already show delegation status.'
        }
        return {
            name: PROJECT_TASKS_MIDDLEWARE,
            tools,
            wrapModelCall: async (request, handler) => {
                // Preserve provider-owned tool turns, including reasoning and signatures.
                // The model can request fresh task state through the authorized GetTask tool.
                const messages = request.messages
                const response = await handler({ ...request, messages: projectTaskModelMessages(messages, projectId) })
                return waitForPendingTaskReport(messages, response, projectId)
            }
        }
    }
}
