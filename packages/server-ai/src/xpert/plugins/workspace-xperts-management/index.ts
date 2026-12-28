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
import { WorkspaceXpertsManagementService } from '../../workspace-xperts-management.service'
import {
    workspaceXpertDiffInputSchema,
    workspaceXpertInspectInputSchema,
    workspaceXpertUpdatePromptInputSchema,
    workspaceXpertsCatalogInputSchema
} from '../../workspace-xperts-management.schemas'
import { WORKSPACE_XPERTS_MANAGEMENT_FEATURE, WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_XPERTS_MANAGEMENT_FEATURE, WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_xperts_catalog: { en_US: 'List workspace assistants', zh_Hans: '列出工作区助理' },
    workspace_xpert_inspect: { en_US: 'Inspect workspace assistant', zh_Hans: '检查工作区助理' },
    workspace_xpert_graph_diff: { en_US: 'Preview assistant graph diff', zh_Hans: '预览助理编排差异' },
    workspace_xpert_update_prompt: { en_US: 'Update assistant prompt draft', zh_Hans: '更新助理提示词草稿' }
} as const

type ToolName = keyof typeof toolTitles

function display(toolName: ToolName): ToolDisplayDeclaration {
    const title = toolTitles[toolName]
    return { tool: toolName, title: () => title }
}

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE)
export class WorkspaceXpertsManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_XPERTS_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            },
            [WORKSPACE_XPERTS_MANAGEMENT_FEATURE]: { en_US: 'Workspace assistants', zh_Hans: '工作区助理' }
        },
        label: { en_US: 'Workspace Xperts Management', zh_Hans: '工作区助理管理' },
        description: {
            en_US: 'List workspace assistants, inspect safe draft summaries, preview graph differences, and apply confirmed prompt draft updates without publishing.',
            zh_Hans: '列出工作区助理，检查安全的草稿摘要，预览编排差异，并在确认后更新提示词草稿，不执行发布。'
        },
        icon: { type: 'svg', value: builtinIcon('agent') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceXpertsManagementService) {}

    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_xperts_catalog',
                description:
                    'List safe summaries of assistants in the selected Project workspace. Provide projectId when switching targets. The server resolves the mapped workspace and verifies canManage before reading. Use this before inspecting an assistant.',
                schema: workspaceXpertsCatalogInputSchema
            }),
            tool((input) => this.management.inspect(input.projectId ?? context.projectId, input), {
                name: 'workspace_xpert_inspect',
                description:
                    'Inspect one assistant in the selected Project workspace by exact id, name, or slug and return a redacted draft summary with revision, status, capabilities, and graph counts. The server verifies canManage. Prompts, credentials, tokens, and full graph payloads are not returned.',
                schema: workspaceXpertInspectInputSchema
            }),
            tool((input) => this.management.diff(input.projectId ?? context.projectId, input), {
                name: 'workspace_xpert_graph_diff',
                description:
                    'Preview a bounded graph diff for one assistant in the selected Project workspace between its current published graph and editable draft. Provide projectId when switching targets. The server verifies canManage. This is read-only and never saves, publishes, or mutates an assistant.',
                schema: workspaceXpertDiffInputSchema
            }),
            tool((input) => this.management.updatePrompt(input.projectId ?? context.projectId, input), {
                name: 'workspace_xpert_update_prompt',
                description:
                    'Update only the primary agent prompt in an editable Assistant draft after reading workspace_xpert_inspect. Pass the latest expectedRevision and set confirmed=true only after the user confirms this exact prompt change. This uses the Assistant Settings draft CAS path, returns a compact receipt, never publishes the Assistant, and never returns the prompt text. If the outcome is unknown, inspect the Assistant draft before retrying.',
                schema: workspaceXpertUpdatePromptInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE, tools }
    }
}
