import { Injectable } from '@nestjs/common'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import {
    AssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'
import { WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE } from '../../skill-package/plugins/workspace-skills-management/constants'
import { WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE } from '../../xpert-toolset/plugins/workspace-toolsets-management/constants'
import { WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE } from '../../xpert/plugins/workspace-xperts-management/constants'
import { WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE } from '../../xpert-table/plugins/workspace-databases-management/constants'
import { WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE } from '../../environment/plugins/workspace-environments-management/constants'
import { WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE } from '../../knowledgebase/plugins/workspace-knowledgebases-management/constants'
import { WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE } from '../../connector/plugins/workspace-connectors-management/constants'

/** The optional Assistant capability that exposes safe workspace-management tools. */
export const WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY = 'workspace-agentic-management'

/** A single switch controls workspace Skills, Toolsets/MCP, Xpert, database, environment, knowledgebase, connector, and plugin resource management middleware. */
@Injectable()
@AssistantCapabilityProvider(WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY)
export class WorkspaceAgenticManagementCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = WORKSPACE_AGENTIC_MANAGEMENT_CAPABILITY
    readonly icon = builtinIconDefinition('apps')
    readonly availableForBlankAssistant = true
    readonly supportsQuickCreation = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Workspace agentic management', zh_Hans: '工作区智能体管理' }
    readonly description = {
        en_US: 'Let the assistant inspect workspace resources and perform selected confirmed actions for Skills, Toolsets/MCP, environments, and knowledgebase document processing through bounded tools.',
        zh_Hans:
            '允许助理通过有界工具检查工作区资源，并在明确确认后执行技能安装、Toolsets/MCP 绑定、环境更新和知识库文档处理等选定操作。'
    }
    readonly guide = {
        category: 'resources' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Show workspace assistants, databases, environments, knowledgebases, connectors, installed plugin resources, and preview which MCP tools this workspace can bind.',
                    zh_Hans:
                        '列出工作区助理、数据库、环境、知识库、连接器和已安装插件资源，并预览此工作区可以绑定哪些 MCP 工具。'
                },
                result: {
                    en_US: 'The assistant returned workspace catalogs and a binding preview without changing the workspace or Assistant draft.',
                    zh_Hans: '助理返回工作区目录和绑定预览，没有修改工作区或助理草稿。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Read the current resource and revision before a mutation. Confirmed actions are limited to skill install or refresh, MCP binding changes, active environment default or non-sensitive variable updates, and starting processing for existing knowledgebase documents. OAuth, credential changes, database changes, knowledgebase import or index rebuild, plugin installation or upgrade, and Assistant publication remain separate actions.',
            zh_Hans:
                '执行写入前先读取当前资源和 revision。已开放的确认操作仅包括技能安装或刷新、MCP 绑定变更、活动环境默认项或非敏感变量更新，以及启动已有知识库文档处理。OAuth、凭据修改、数据库变更、知识库导入或重建索引、插件安装或升级以及助理发布仍需单独操作。'
        }
    }

    isEnabled(draft: TXpertTeamDraft) {
        return (
            hasAssistantMiddleware(draft, WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE) &&
            hasAssistantMiddleware(draft, WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE)
        )
    }

    async check() {
        // Workspace scope and authorisation are enforced by each management tool at execution time.
        // Keeping this preflight independent of a destination workspace lets the same switch be used during creation.
        return { available: true }
    }

    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_SKILLS_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceSkillsManagement',
            title: 'Workspace skills management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_TOOLSETS_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceToolsetsManagement',
            title: 'Workspace toolsets management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_XPERTS_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceXpertsManagement',
            title: 'Workspace assistants management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_DATABASES_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceDatabasesManagement',
            title: 'Workspace databases management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_ENVIRONMENTS_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceEnvironmentsManagement',
            title: 'Workspace environments management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_KNOWLEDGEBASES_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceKnowledgebasesManagement',
            title: 'Workspace knowledgebases management',
            instructions: ''
        })
        applyAssistantMiddleware(draft, {
            provider: WORKSPACE_CONNECTORS_MANAGEMENT_MIDDLEWARE,
            key: 'Capability_WorkspaceConnectorsManagement',
            title: 'Workspace connectors and plugin resources management',
            instructions: ''
        })
    }
}
