import { tool } from '@langchain/core/tools'
import { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import { Injectable } from '@nestjs/common'
import {
    AgentMiddleware,
    AgentMiddlewareStrategy,
    IAgentMiddlewareContext,
    IAgentMiddlewareStrategy
} from '@xpert-ai/plugin-sdk'
import { builtinIcon } from '../../../shared/icons/builtin-icons'
import { WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE } from '../../../xpert-workspace/views/workbench/workspace-management-feature'
import { WorkspaceSkillsManagementService } from '../../workspace-skills-management.service'
import {
    workspaceSkillInstallInputSchema,
    workspaceSkillInstallPreviewInputSchema,
    workspaceSkillInspectInputSchema,
    workspaceSkillReadFileInputSchema,
    workspaceSkillsCatalogInputSchema
} from '../../workspace-skills-management.schemas'
import { WORKSPACE_SKILLS_MANAGEMENT_FEATURE, WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE } from './constants'

export { WORKSPACE_SKILLS_MANAGEMENT_FEATURE, WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE } from './constants'

const toolTitles = {
    workspace_skills_catalog: { en_US: 'List workspace skills', zh_Hans: '列出工作区技能' },
    workspace_skill_inspect: { en_US: 'Inspect workspace skill', zh_Hans: '检查工作区技能' },
    workspace_skill_read_file: { en_US: 'Read skill file', zh_Hans: '读取技能文件' },
    workspace_skill_install_preview: { en_US: 'Preview skill installation', zh_Hans: '预览技能安装' },
    workspace_skill_install: { en_US: 'Install workspace skill', zh_Hans: '安装工作区技能' }
} as const

@Injectable()
@AgentMiddlewareStrategy(WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE)
export class WorkspaceSkillsManagementMiddleware implements IAgentMiddlewareStrategy {
    readonly meta: TAgentMiddlewareMeta = {
        name: WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
        features: [WORKSPACE_SKILLS_MANAGEMENT_FEATURE, WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE],
        featureLabels: {
            [WORKSPACE_SKILLS_MANAGEMENT_FEATURE]: { en_US: 'Workspace skills management', zh_Hans: '工作区技能管理' },
            [WORKSPACE_MANAGEMENT_WORKBENCH_FEATURE]: {
                en_US: 'Workspace management workbench',
                zh_Hans: '工作区管理工作台'
            }
        },
        label: { en_US: 'Workspace Skills Management', zh_Hans: '工作区技能管理' },
        description: {
            en_US: 'Catalog, inspect, safely read, preview, and explicitly install workspace skills.',
            zh_Hans: '浏览、检查、受限读取、预览并显式安装工作区技能。'
        },
        icon: { type: 'svg', value: builtinIcon('skill') },
        configSchema: { type: 'object', properties: {}, required: [], additionalProperties: false }
    }

    constructor(private readonly management: WorkspaceSkillsManagementService) {}

    getToolNames() {
        return Object.keys(toolTitles)
    }

    createMiddleware(_options: unknown, context: IAgentMiddlewareContext): AgentMiddleware {
        const tools = [
            tool((input) => this.management.catalog(input.projectId ?? context.projectId, input), {
                name: 'workspace_skills_catalog',
                description:
                    'List installed skills and read-only marketplace entries for the selected Project workspace. Provide projectId when switching targets. The server resolves the mapped workspace and verifies canManage.',
                schema: workspaceSkillsCatalogInputSchema
            }),
            tool((input) => this.management.inspect(input.projectId ?? context.projectId, input), {
                name: 'workspace_skill_inspect',
                description:
                    'Inspect one installed skill in the selected Project workspace and its safe file tree. The server verifies canManage before reading. Resolve by exact id, skillIndexId, name, displayName, or packagePath.',
                schema: workspaceSkillInspectInputSchema
            }),
            tool((input) => this.management.readFile(input.projectId ?? context.projectId, input), {
                name: 'workspace_skill_read_file',
                description:
                    'Read only text from the selected Project workspace skill. Path traversal, binary files, and files over 128 KiB are rejected after the server verifies canManage.',
                schema: workspaceSkillReadFileInputSchema
            }),
            tool((input) => this.management.installPreview(input.projectId ?? context.projectId, input), {
                name: 'workspace_skill_install_preview',
                description:
                    'Preview a catalog skill installation for the selected Project workspace without changing files or database records. Provide projectId when switching targets. This tool never performs installation.',
                schema: workspaceSkillInstallPreviewInputSchema
            }),
            tool((input) => this.management.install(input.projectId ?? context.projectId, input), {
                name: 'workspace_skill_install',
                description:
                    'Install or refresh one catalog skill after reviewing workspace_skill_install_preview. expectedRevision must come from the latest preview and confirmed must be true. If the result is unknown, inspect the skill before retrying. This operation never accepts file contents or arbitrary source URLs.',
                schema: workspaceSkillInstallInputSchema
            })
        ]
        for (const item of tools) {
            item.metadata = { ...item.metadata, toolName: toolTitles[item.name as keyof typeof toolTitles] }
            item.verboseParsingErrors = true
        }
        return { name: WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE, tools }
    }
}
