import { BadRequestException, Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { AiModelTypeEnum, type TPromptWorkflow } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { CopilotWithProviderDto } from '../../copilot/dto'
import { FindCopilotModelsQuery } from '../../copilot/queries/index'
import { KnowledgebaseService } from '../../knowledgebase/management/knowledgebase.service'
import { PromptWorkflowService } from '../../prompt-workflow/prompt-workflow.service'
import { SkillPackageService } from '../../skill-package/skill-package.service'
import { ListWorkspaceSkillsQuery } from '../../xpert-agent/queries/index'
import { XpertAgentService } from '../../xpert-agent/xpert-agent.service'
import { XpertToolsetService } from '../../xpert-toolset/xpert-toolset.service'
import type { Xpert } from '../xpert.entity'
import { editableDraft } from '../assistant-settings/projection'

/** A reviewed workspace command. Routing, identity and approval fields stay in AuthoringTools. */
type WorkflowChange = Pick<
    TPromptWorkflow,
    'label' | 'description' | 'category' | 'aliases' | 'argsHint' | 'template' | 'tags' | 'visibility'
>
type SkillInput = Pick<
    Parameters<SkillPackageService['createWorkspaceSkillPackage']>[1],
    'userIntent' | 'skillName' | 'skillMarkdown'
>

function catalog<T>(items: T[]) {
    return { status: 'available', total: items.length, items }
}

/**
 * Project resources for a target already authorized by CreationService.target.
 * Workspace writes run only after management access and the reviewed draft are rechecked.
 */
@Injectable()
export class AuthoringResources {
    constructor(
        private readonly queries: QueryBus,
        private readonly agents: XpertAgentService,
        private readonly toolsets: XpertToolsetService,
        private readonly knowledge: KnowledgebaseService,
        private readonly skills: SkillPackageService,
        private readonly workflows: PromptWorkflowService
    ) {}

    /** Describe the installed strategies without exposing instances or private configuration. */
    middlewares() {
        return catalog(
            this.agents.getMiddlewareStrategies().map(({ meta }) => ({
                name: meta.name,
                label: meta.label,
                description: meta.description,
                icon: meta.icon,
                configSchema: meta.configSchema,
                features: meta.features
            }))
        )
    }

    /** Use the active editor's catalog and mark only an exact match in the target's editable draft. */
    async models(row: Xpert) {
        const { team } = editableDraft(row)
        const current = team.agent?.copilotModel ?? team.copilotModel
        const types = [
            AiModelTypeEnum.LLM,
            AiModelTypeEnum.TEXT_EMBEDDING,
            AiModelTypeEnum.RERANK,
            AiModelTypeEnum.SPEECH2TEXT,
            AiModelTypeEnum.TTS
        ]
        const lists = await Promise.all(
            types.map(async (modelType) => {
                const copilots = await this.queries.execute<FindCopilotModelsQuery, CopilotWithProviderDto[]>(
                    new FindCopilotModelsQuery(modelType)
                )
                return copilots.flatMap((c) =>
                    (c.providerWithModels?.models ?? []).map((m) => ({
                        copilotId: c.id,
                        modelType,
                        model: m.model,
                        label: m.label,
                        provider: c.providerWithModels.provider,
                        features: m.features,
                        isCurrentModel:
                            modelType === AiModelTypeEnum.LLM &&
                            c.id === current?.copilotId &&
                            m.model === current.model
                    }))
                )
            })
        )
        return catalog(lists.flat())
    }

    /** Project only the fields needed to identify workspace tools. */
    async listToolsets(workspaceId: string) {
        const result = await this.toolsets.getAllByWorkspace(workspaceId, {}, false, RequestContext.currentUser())
        const tools = await this.toolsets.afterLoad(result.items)
        return catalog(
            tools.map(({ id, name, category, type, description, tags, avatar }) => ({
                id,
                name,
                category,
                type,
                description,
                tags: tags?.map((tag) => tag.name),
                avatar
            }))
        )
    }

    /** Resolve knowledge bases with the same user and workspace restrictions as the editor. */
    async knowledgebases(workspaceId: string) {
        const { items } = await this.knowledge.getAllByWorkspace(workspaceId, {}, false, RequestContext.currentUser())
        return catalog(
            items.map(({ id, name, description, status, permission, language, avatar }) => ({
                id,
                name,
                description,
                status,
                permission,
                language,
                avatar
            }))
        )
    }

    /** Keep skill source and package contents out of the model context. */
    async listSkills(workspaceId: string) {
        const skills = await this.queries.execute(new ListWorkspaceSkillsQuery(workspaceId))
        return catalog(
            skills.map(({ id, name, metadata, visibility }) => ({
                id,
                name: metadata?.name ?? name,
                displayName: metadata?.displayName,
                version: metadata?.version,
                summary: metadata?.summary,
                visibility
            }))
        )
    }

    /** Install only the reviewed SKILL.md in the target workspace. */
    async createSkill(workspaceId: string, input: SkillInput) {
        const { skillPackage } = await this.skills.createWorkspaceSkillPackage(workspaceId, input)
        return { status: 'applied', operation: 'created', id: skillPackage.id, name: skillPackage.name, workspaceId }
    }

    /** Resolve an exact name before approval so the review is bound to one skill ID. */
    async skillId(workspaceId: string, name: string) {
        const { items } = await this.listSkills(workspaceId)
        const matches = items.filter((item) => item.name?.toLowerCase() === name.toLowerCase())
        if (matches.length !== 1 || !matches[0].id)
            throw new BadRequestException('Choose an exact skillId from getAvailableSkills.')
        return matches[0].id
    }

    /** The package service checks that the reviewed ID belongs to this workspace. */
    async deleteSkill(workspaceId: string, skillId: string) {
        await this.skills.uninstallSkillPackageInWorkspace(workspaceId, skillId)
        return { status: 'applied', operation: 'deleted', id: skillId, workspaceId }
    }

    /** Use the workspace's command key and return just enough data to refresh the editor. */
    async editWorkflow(workspaceId: string, key: string, change: Partial<WorkflowChange> | null) {
        const { operation, workflow } =
            change === null
                ? await this.workflows.archiveInWorkspaceByKey(workspaceId, key)
                : await this.workflows.upsertInWorkspaceByKey(workspaceId, key, change)
        return { status: 'applied', operation, id: workflow.id, key: workflow.name, workspaceId }
    }
}
