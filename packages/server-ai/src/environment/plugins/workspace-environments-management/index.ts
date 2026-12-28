import { tool } from '@langchain/core/tools'
import type { TAgentMiddlewareMeta, ToolDisplayDeclaration } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    type IAgentMiddlewareContext,
    type IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { builtinIcon } from '../../../shared/icons/builtin-icons'
import { WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE } from '../../../xpert-workspace/views/workbench/workspace-management-feature'
import { WorkspaceEnvironmentsManagementService } from '../../workspace-environments-management.service'
import {
    workspaceEnvironmentDefaultInputSchema,
    workspaceEnvironmentInspectInputSchema,
    workspaceEnvironmentSetDefaultInputSchema,
    workspaceEnvironmentUpdateVariablesInputSchema,
    workspaceEnvironmentsCatalogInputSchema
} from '../../workspace-environments-management.schemas'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE, WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE, WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_environments_catalog: { en_US: 'List workspace environments', zh_Hans: '列出工作区环境' },
    workspace_environment_inspect: { en_US: 'Inspect workspace environment', zh_Hans: '检查工作区环境' },
    workspace_environment_default: { en_US: 'Inspect default environment', zh_Hans: '检查默认环境' },
    workspace_environment_set_default: { en_US: 'Set default environment', zh_Hans: '设置默认环境' },
    workspace_environment_update_variables: { en_US: 'Update safe environment variables', zh_Hans: '更新安全环境变量' }
} as const

type ToolName = keyof typeof toolTitles

function display(toolName: ToolName): ToolDisplayDeclaration {
    return { tool: toolName, title: () => toolTitles[toolName] }
}

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE)
export class WorkspaceEnvironmentsManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            },
            [WORKSPACE_ENVIRONMENTS_MANAGEMENT_FEATURE]: { en_US: 'Workspace environments', zh_Hans: '工作区环境' }
        },
        label: { en_US: 'Workspace Environments Management', zh_Hans: '工作区环境管理' },
        description: {
            en_US: 'Catalog workspace environments, inspect the default environment, and show masked variable status without exposing values or changing configuration.',
            zh_Hans: '浏览工作区环境，检查默认环境和变量掩码状态，不暴露变量值或修改配置。'
        },
        icon: { type: 'svg', value: builtinIcon('settings') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceEnvironmentsManagementService) {}

    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_environments_catalog',
                description:
                    'List safe summaries of active environments in the selected Project workspace. Provide projectId when switching targets. Variable values are never returned. This is read-only.',
                schema: workspaceEnvironmentsCatalogInputSchema
            }),
            tool((input) => this.management.inspect(input.projectId ?? context.projectId, input), {
                name: 'workspace_environment_inspect',
                description:
                    'Inspect one workspace environment by id or exact name. Return only variable names, types, ownership, and masked/present status. Never return values, credentials, or raw environment configuration.',
                schema: workspaceEnvironmentInspectInputSchema
            }),
            tool((input) => this.management.default(input.projectId ?? context.projectId, input), {
                name: 'workspace_environment_default',
                description:
                    'Inspect which environment is the default for the selected Project workspace and return safe masked variable status. This does not change the default or any variable.',
                schema: workspaceEnvironmentDefaultInputSchema
            }),
            tool((input) => this.management.setDefault(input.projectId ?? context.projectId, input), {
                name: 'workspace_environment_set_default',
                description:
                    'Set one existing active workspace environment as the default. This changes workspace state and requires an inspected expectedRevision plus confirmed=true. It never changes variable values.',
                schema: workspaceEnvironmentSetDefaultInputSchema
            }),
            tool((input) => this.management.updateVariables(input.projectId ?? context.projectId, input), {
                name: 'workspace_environment_update_variables',
                description:
                    'Update only non-sensitive workspace default variables. Existing secret or private variables are rejected and preserved. This changes workspace state and requires an inspected expectedRevision plus confirmed=true. Values are never returned.',
                schema: workspaceEnvironmentUpdateVariablesInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE, tools }
    }
}
