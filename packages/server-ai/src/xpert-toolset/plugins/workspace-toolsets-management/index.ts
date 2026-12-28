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
import { WorkspaceToolsetsManagementService } from '../../workspace-toolsets-management.service'
import {
    workspaceMcpBindingApplyInputSchema,
    workspaceMcpBindingPreviewInputSchema,
    workspaceMcpCapabilitiesInputSchema,
    workspaceToolsetInspectInputSchema,
    workspaceToolsetsCatalogInputSchema
} from '../../workspace-toolsets-management.schemas'
import { WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE, WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE, WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_toolsets_catalog: { en_US: 'List workspace toolsets', zh_Hans: '列出工作区工具集' },
    workspace_toolset_inspect: { en_US: 'Inspect workspace toolset', zh_Hans: '检查工作区工具集' },
    workspace_mcp_capabilities: { en_US: 'Inspect MCP capabilities', zh_Hans: '检查 MCP 能力' },
    workspace_mcp_binding_preview: { en_US: 'Preview MCP binding', zh_Hans: '预览 MCP 绑定' },
    workspace_mcp_binding_apply: { en_US: 'Apply MCP binding', zh_Hans: '应用 MCP 绑定' }
} as const

type ToolName = keyof typeof toolTitles

function display(toolName: ToolName): ToolDisplayDeclaration {
    const title = toolTitles[toolName]
    return { tool: toolName, title: () => title }
}

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE)
export class WorkspaceToolsetsManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_TOOLSETS_MANAGEMENT_FEATURE]: { en_US: 'Workspace toolsets', zh_Hans: '工作区工具集' },
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            }
        },
        label: { en_US: 'Workspace Toolsets Management', zh_Hans: '工作区工具集管理' },
        description: {
            en_US: 'Catalog and inspect workspace toolsets, inspect live MCP capabilities, preview assistant bindings, and apply explicitly confirmed MCP draft bindings.',
            zh_Hans: '浏览和检查工作区工具集，查看实时 MCP 能力，预览绑定，并应用已明确确认的 MCP 草稿绑定。'
        },
        icon: { type: 'svg', value: builtinIcon('apps') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceToolsetsManagementService) {}

    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_toolsets_catalog',
                description:
                    'List safe summaries of toolsets installed in the selected Project workspace. Provide projectId when switching targets. The server resolves the mapped workspace and verifies canManage before reading. Use this before inspecting one toolset.',
                schema: workspaceToolsetsCatalogInputSchema
            }),
            tool((input) => this.management.inspect(input.projectId ?? context.projectId, input), {
                name: 'workspace_toolset_inspect',
                description:
                    'Inspect one toolset in the selected Project workspace by an exact reference and return an allowlisted tool summary with bounded schemas. The server verifies canManage. Credentials, endpoints, headers, commands, environment values, and raw provider options are never returned.',
                schema: workspaceToolsetInspectInputSchema
            }),
            tool((input) => this.management.mcpCapabilities(input.projectId ?? context.projectId, input), {
                name: 'workspace_mcp_capabilities',
                description:
                    'Explicitly inspect live capabilities of an MCP toolset in the selected Project workspace, including bounded tools, resources, prompts, and apps. Provide projectId when switching targets. The server verifies canManage before the remote read. Setup, OAuth, and credential changes are outside this tool and failures are returned as structured unavailable results.',
                schema: workspaceMcpCapabilitiesInputSchema
            }),
            tool((input) => this.management.bindingPreview(input.projectId ?? context.projectId, input), {
                name: 'workspace_mcp_binding_preview',
                description:
                    'Preview which assistants can receive an MCP toolset in the selected Project workspace and the bounded draft selection change. Provide projectId when switching targets. The server verifies canManage. This is read-only and never writes an assistant draft, installs a connector, or performs OAuth.',
                schema: workspaceMcpBindingPreviewInputSchema
            }),
            tool((input) => this.management.bindingApply(input.projectId ?? context.projectId, input), {
                name: 'workspace_mcp_binding_apply',
                description:
                    'Apply one explicitly confirmed MCP toolset binding to an authorable Assistant draft in the selected Project workspace. Read the toolset first and pass its current revision. Set enabled to a non-empty list to bind selected tools or null to unlink. Set confirmed=true only after the user confirms this exact change. The server verifies XPERT_EDIT, workspace ACL, target lock state, and revision. OAuth, setup, installation, and publication are separate flows. If the result is unknown, inspect the Assistant draft before retrying and never replay automatically.',
                schema: workspaceMcpBindingApplyInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE, tools }
    }
}
