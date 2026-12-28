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
import { WorkspaceKnowledgebasesManagementService } from '../../workspace-knowledgebases-management.service'
import {
    workspaceKnowledgebaseDocumentsInputSchema,
    workspaceKnowledgebaseIndexStatusInputSchema,
    workspaceKnowledgebaseStartProcessingInputSchema,
    workspaceKnowledgebasesCatalogInputSchema
} from '../../workspace-knowledgebases-management.schemas'
import {
    WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE,
    WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE
} from './constants'

export {
    WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE,
    WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE
} from './constants'

const toolTitles = {
    workspace_knowledgebases_catalog: { en_US: 'List workspace knowledgebases', zh_Hans: '列出工作区知识库' },
    workspace_knowledgebase_documents: { en_US: 'List knowledgebase documents', zh_Hans: '列出知识库文档' },
    workspace_knowledgebase_index_status: {
        en_US: 'Inspect knowledgebase index status',
        zh_Hans: '检查知识库索引状态'
    },
    workspace_knowledgebase_start_processing: {
        en_US: 'Start knowledgebase document processing',
        zh_Hans: '开始知识库文档处理'
    }
} as const

type ToolName = keyof typeof toolTitles

function display(toolName: ToolName): ToolDisplayDeclaration {
    return { tool: toolName, title: () => toolTitles[toolName] }
}

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE)
export class WorkspaceKnowledgebasesManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            },
            [WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_FEATURE]: {
                en_US: 'Workspace knowledgebases',
                zh_Hans: '工作区知识库'
            }
        },
        label: { en_US: 'Workspace Knowledgebases Management', zh_Hans: '工作区知识库管理' },
        description: {
            en_US: 'Catalog workspace knowledgebases, inspect document and index status, and explicitly start processing selected documents.',
            zh_Hans: '浏览工作区知识库，查看文档和索引状态，并显式开始处理选定文档。'
        },
        icon: { type: 'svg', value: builtinIcon('skill') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceKnowledgebasesManagementService) {}

    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_knowledgebases_catalog',
                description:
                    'List safe summaries of knowledgebases available in the selected Project workspace. Provide projectId when switching targets. Configuration, credentials, and document content are never returned.',
                schema: workspaceKnowledgebasesCatalogInputSchema
            }),
            tool((input) => this.management.documentsStatus(input.projectId ?? context.projectId, input), {
                name: 'workspace_knowledgebase_documents',
                description:
                    'List bounded document processing status for one knowledgebase resolved by id or exact name. This is read-only and never returns document content, source configuration, or raw storage URLs.',
                schema: workspaceKnowledgebaseDocumentsInputSchema
            }),
            tool((input) => this.management.indexStatus(input.projectId ?? context.projectId, input), {
                name: 'workspace_knowledgebase_index_status',
                description:
                    'Inspect bounded embedding and graph index status for one knowledgebase. This does not trigger rebuilds and does not return raw error details or credentials.',
                schema: workspaceKnowledgebaseIndexStatusInputSchema
            }),
            tool((input) => this.management.startProcessing(input.projectId ?? context.projectId, input), {
                name: 'workspace_knowledgebase_start_processing',
                description:
                    'Start processing selected documents after reviewing workspace_knowledgebase_documents. expectedRevision must match the latest document status and confirmed must be true. If the outcome is unknown, inspect document status before retrying. This does not import files, delete documents, or rebuild the embedding model.',
                schema: workspaceKnowledgebaseStartProcessingInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE, tools }
    }
}
