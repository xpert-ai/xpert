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
import { WorkspaceConnectorsManagementService } from '../../workspace-connectors-management.service'
import {
    workspaceConnectorHealthInputSchema,
    workspaceConnectorInspectInputSchema,
    workspaceConnectorsCatalogInputSchema,
    workspacePluginResourcesCatalogInputSchema
} from '../../workspace-connectors-management.schemas'
import { WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE, WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE, WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_connectors_catalog: { en_US: 'List workspace connectors', zh_Hans: '列出工作区连接器' },
    workspace_connector_inspect: { en_US: 'Inspect workspace connector', zh_Hans: '检查工作区连接器' },
    workspace_connector_health: { en_US: 'Check connector health', zh_Hans: '检查连接器健康状态' },
    workspace_plugin_resources_catalog: { en_US: 'List plugin resources', zh_Hans: '列出插件资源' }
} as const
type ToolName = keyof typeof toolTitles
const display = (toolName: ToolName): ToolDisplayDeclaration => ({ tool: toolName, title: () => toolTitles[toolName] })

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE)
export class WorkspaceConnectorsManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            },
            [WORKSPACE_CONNECTORS_MANAGEMENT_FEATURE]: {
                en_US: 'Workspace connectors and plugin resources',
                zh_Hans: '工作区连接器与插件资源'
            }
        },
        label: { en_US: 'Workspace Connectors and Plugin Resources', zh_Hans: '工作区连接器与插件资源管理' },
        description: {
            en_US: 'Catalog connectors and plugin resources, inspect installation versions, and report bounded health without changing configuration.',
            zh_Hans: '浏览连接器和插件资源，查看安装版本并报告有界健康状态，不修改配置。'
        },
        icon: { type: 'svg', value: builtinIcon('apps') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceConnectorsManagementService) {}
    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }
    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_connectors_catalog',
                description:
                    'List safe connector bindings and available connector providers for the selected Project workspace. Credentials, tokens, endpoints, and raw errors are never returned.',
                schema: workspaceConnectorsCatalogInputSchema
            }),
            tool((input) => this.management.inspect(input.projectId ?? context.projectId, input), {
                name: 'workspace_connector_inspect',
                description:
                    'Inspect one connector by id or provider and return its bounded authorization status and safe profile metadata. This is read-only.',
                schema: workspaceConnectorInspectInputSchema
            }),
            tool((input) => this.management.health(input.projectId ?? context.projectId, input), {
                name: 'workspace_connector_health',
                description:
                    'Report bounded connector health from persisted authorization state and provider availability. This does not start OAuth, refresh credentials, or change configuration.',
                schema: workspaceConnectorHealthInputSchema
            }),
            tool((input) => this.management.pluginResourcesCatalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_plugin_resources_catalog',
                description:
                    'List discovered plugin resources, installation status, definition versions, and safe health flags for the selected workspace. No installation or upgrade is performed.',
                schema: workspacePluginResourcesCatalogInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE, tools }
    }
}
