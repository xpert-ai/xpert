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
import { WorkspaceDatabasesManagementService } from '../../workspace-databases-management.service'
import {
    workspaceDatabaseHealthInputSchema,
    workspaceDatabaseSchemasInputSchema,
    workspaceDatabaseTablesInputSchema,
    workspaceDatabasesCatalogInputSchema
} from '../../workspace-databases-management.schemas'
import { WORKSPACE_DATABASES_MANAGEMENT_FEATURE, WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_DATABASES_MANAGEMENT_FEATURE, WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_databases_catalog: { en_US: 'List workspace databases', zh_Hans: '列出工作区数据库' },
    workspace_database_schemas: { en_US: 'List database schemas', zh_Hans: '列出数据库 Schema' },
    workspace_database_tables: { en_US: 'Inspect table metadata', zh_Hans: '查看表元数据' },
    workspace_database_health: { en_US: 'Check database health', zh_Hans: '检查数据库连接健康状态' }
} as const

type ToolName = keyof typeof toolTitles

function display(toolName: ToolName): ToolDisplayDeclaration {
    return { tool: toolName, title: () => toolTitles[toolName] }
}

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE)
export class WorkspaceDatabasesManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_DATABASES_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            },
            [WORKSPACE_DATABASES_MANAGEMENT_FEATURE]: { en_US: 'Workspace databases', zh_Hans: '工作区数据库' }
        },
        label: { en_US: 'Workspace Databases Management', zh_Hans: '工作区数据库管理' },
        description: {
            en_US: 'List workspace SQL databases, inspect schemas and table metadata, and check connection health without changing data.',
            zh_Hans: '列出工作区 SQL 数据库，查看 Schema 和表元数据，并检查连接健康状态，不修改数据。'
        },
        icon: { type: 'svg', value: builtinIcon('table') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceDatabasesManagementService) {}

    getToolNames(): string[] {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_databases_catalog',
                description:
                    'List safe summaries of SQL databases available in the selected Project workspace. Provide projectId when switching targets. The server resolves organization scope and never returns credentials or connection options.',
                schema: workspaceDatabasesCatalogInputSchema
            }),
            tool((input) => this.management.schemas(input.projectId ?? context.projectId, input), {
                name: 'workspace_database_schemas',
                description:
                    'List bounded schemas or catalogs for one selected SQL database. Use the database id from workspace_databases_catalog. This is read-only and does not return credentials.',
                schema: workspaceDatabaseSchemasInputSchema
            }),
            tool((input) => this.management.tables(input.projectId ?? context.projectId, input), {
                name: 'workspace_database_tables',
                description:
                    'Inspect bounded table metadata for one selected SQL database and optional schema. Use this before any future database change. No rows, SQL, credentials, or secrets are returned.',
                schema: workspaceDatabaseTablesInputSchema
            }),
            tool((input) => this.management.health(input.projectId ?? context.projectId, input), {
                name: 'workspace_database_health',
                description:
                    'Check the connection health of one selected SQL database using the existing server data-source ping. Return a structured result without credentials or raw connection options.',
                schema: workspaceDatabaseHealthInputSchema
            })
        ]
        for (const item of tools) {
            const name = item.name as ToolName
            item.metadata = { ...item.metadata, toolName: toolTitles[name], toolDisplay: display(name) }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE, tools }
    }
}
