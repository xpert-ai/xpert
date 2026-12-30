// Revalidate trusted execution identity and project access per call; never cache scope on a singleton.
import { capabilityMethodFor } from '../../../shared/runtime/capability-method'
import { Injectable, ForbiddenException, BadRequestException, Inject, forwardRef } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import type { ProjectConfigurationOverview } from '@xpert-ai/contracts'
import {
    RequestContext,
    RuntimeCapabilityProvider,
    ProjectConfigurationRuntimeCapability,
    type ProjectConfigurationApi,
    type ProjectConfigurationScope,
    type ProjectSkillArchive
} from '@xpert-ai/plugin-sdk'
import { AuthorizationService } from '@xpert-ai/server-core'
import {
    configurationMemberPermissions,
    configurationSummaryScope
} from '../../../authorization/project-configuration-access'
import type { ConfigurationWrite } from '../../services/project-action.policy'
import { configurationSummary } from './project-configuration-summary'
import { XpertProjectAccessService, canChangeProjectVisibility } from '../../services/project-access.service'
import { XpertProjectContentService } from '../../services/project-content.service'
import { XpertProjectMembershipService } from '../../services/project-membership.service'
import { ProjectConfigurationService } from '../project-configuration.service'
import { XpertProjectService } from '../../project.service'
import { XpertTask } from '../../../xpert-task/xpert-task.entity'
import { ProjectConfigurationEditorsAdapter } from './project-configuration-editors.adapter'
import { ProjectConfigurationAutomationAdapter } from './project-configuration-automation.adapter'
import { ProjectConfigurationConnectorsAdapter } from './project-configuration-connectors.adapter'

const CapabilityMethod = capabilityMethodFor(ProjectConfigurationRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ProjectConfigurationRuntimeCapability)
export class ProjectConfigurationRuntimeService implements ProjectConfigurationApi {
    constructor(
        private readonly authorization: AuthorizationService,
        private readonly access: XpertProjectAccessService,
        private readonly content: XpertProjectContentService,
        private readonly members: XpertProjectMembershipService,
        private readonly configurations: ProjectConfigurationService,
        private readonly projects: XpertProjectService,
        private readonly editors: ProjectConfigurationEditorsAdapter,
        @Inject(forwardRef(() => ProjectConfigurationAutomationAdapter))
        private readonly automations: ProjectConfigurationAutomationAdapter,
        private readonly connectors: ProjectConfigurationConnectorsAdapter,
        @InjectRepository(XpertTask) private readonly tasks: Repository<XpertTask>
    ) {}

    private async resolveResource(scope: ProjectConfigurationScope, runtimeRead = false) {
        const { projectId, actor, assistantId } = scope
        // Domain services use RequestContext: the host must restore the same trusted execution identity.
        if (
            !projectId ||
            !actor?.tenantId ||
            !actor.userId ||
            actor.userId !== RequestContext.currentUserId() ||
            actor.tenantId !== RequestContext.currentTenantId() ||
            (actor.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)
        )
            throw new ForbiddenException(t('server-ai:Error.ProjectTaskContextRequired'))
        const access =
            assistantId !== undefined
                ? await this.access.assertCanUseXpert(projectId, assistantId)
                : await this.access.assertCanRead(projectId)
        if (access.role === 'assistant' && (!runtimeRead || !assistantId))
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        return { ...access, projectId }
    }

    private async resolve(scope: ProjectConfigurationScope, write?: ConfigurationWrite) {
        const access = await this.resolveResource(scope)
        const permissions = await configurationMemberPermissions(this.authorization, scope, access, write)
        return { ...access, permissions }
    }

    @CapabilityMethod({ access: 'read' })
    async getOverview(scope: ProjectConfigurationScope) {
        const summary = configurationSummaryScope(scope)
        if (summary) return configurationSummary(this.tasks.manager, summary, this.content, this.configurations)
        const { projectId, project, permissions } = await this.resolve(scope)
        const { actor } = scope
        const [configuration, instruction, skills, members, experts, [automations, automationTotal]] =
            await Promise.all([
                this.configurations.get(projectId),
                this.content.readInstructions(projectId),
                this.content.listSkills(projectId),
                this.members.list(projectId),
                this.projects.getXperts(projectId, { take: 100, skip: 0, where: {}, order: {}, withDeleted: false }),
                this.tasks.findAndCount({
                    where: {
                        projectId,
                        tenantId: actor.tenantId,
                        organizationId: actor.organizationId ?? IsNull()
                    },
                    select: ['id', 'name', 'prompt', 'monitor', 'schedule', 'options', 'status'],
                    order: { updatedAt: 'DESC' },
                    take: 20
                })
            ])
        const item: ProjectConfigurationOverview = {
            projectId,
            name: project.name,
            isPublic: project.isPublic,
            publicWorkbenchOnly: project.settings?.publicWorkbenchOnly === true,
            publicConversationHistory: project.settings?.publicConversationHistory === true,
            canChangeVisibility: permissions.isOwner && canChangeProjectVisibility(project, !project.isPublic),
            status: project.status ?? 'active',
            userId: actor.userId,
            ...permissions,
            applicationManaged: project.projectTypeSnapshot?.binding.kind === 'entity',
            instruction: instruction.content,
            ...configuration.taskExecution,
            experts: experts.items.map((xpert) => ({ id: xpert.id, name: xpert.title || xpert.name })),
            members: members.map((member) => ({
                id: member.id,
                role: member.projectRole,
                name:
                    [member.firstName, member.lastName].filter(Boolean).join(' ') ||
                    member.username ||
                    member.email ||
                    member.id
            })),
            skills: skills.items.map(({ id, name, description, enabled, skillIndexId }) => ({
                id,
                name,
                description,
                enabled,
                skillIndexId
            })),
            automations: automations.map((task) => ({
                id: task.id,
                name: task.name || task.prompt || '',
                schedule: task.scheduleDescription || '',
                status: task.status || ''
            })),
            automationTotal
        }
        return item
    }

    @CapabilityMethod({ access: 'read' })
    async getRuntimeConfiguration(
        scope: ProjectConfigurationScope
    ): ReturnType<ProjectConfigurationApi['getRuntimeConfiguration']> {
        const { projectId } = await this.resolveResource(scope, true)
        const { projectType, revision, effectiveValues } = await this.configurations.get(projectId)
        return { projectType, revision, effectiveValues }
    }

    @CapabilityMethod({ access: 'read' })
    async get(scope: ProjectConfigurationScope): ReturnType<ProjectConfigurationApi['get']> {
        const { projectId } = await this.resolve(scope)
        return this.editors.get(projectId)
    }
    @CapabilityMethod({ access: 'read' })
    async form(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['form']>[1]
    ): ReturnType<ProjectConfigurationApi['form']> {
        const { projectId } = await this.resolve(scope)
        return this.configurations.form(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async update(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['update']>[1]
    ): ReturnType<ProjectConfigurationApi['update']> {
        const { projectId } = await this.resolve(scope, 'type-save')
        return this.editors.update(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async updateVisibility(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['updateVisibility']>[1]
    ): ReturnType<ProjectConfigurationApi['updateVisibility']> {
        const { projectId } = await this.resolve(scope, 'visibility')
        await this.projects.update(projectId, {
            isPublic: input.isPublic,
            publicWorkbenchOnly: input.publicWorkbenchOnly,
            expectedIsPublic: input.expectedIsPublic,
            expectedPublicWorkbenchOnly: input.expectedPublicWorkbenchOnly,
            publicConversationHistory: input.publicConversationHistory,
            expectedPublicConversationHistory: input.expectedPublicConversationHistory
        })
    }
    @CapabilityMethod({ access: 'read' })
    async listAvailableAssistants(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['listAvailableAssistants']>[1]
    ): ReturnType<ProjectConfigurationApi['listAvailableAssistants']> {
        const { projectId } = await this.resolve(scope)
        return this.editors.listAvailableAssistants(projectId, input, scope.assistantId)
    }
    @CapabilityMethod({ access: 'write' })
    async addAssistant(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['addAssistant']>[1]
    ): ReturnType<ProjectConfigurationApi['addAssistant']> {
        const { projectId } = await this.resolve(scope, 'expert-add')
        return this.editors.addAssistant(projectId, input, scope.assistantId)
    }
    @CapabilityMethod({ access: 'write' })
    async removeAssistant(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['removeAssistant']>[1]
    ): ReturnType<ProjectConfigurationApi['removeAssistant']> {
        const { projectId } = await this.resolve(scope, 'expert-remove')
        return this.editors.removeAssistant(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async listMemberCandidates(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['listMemberCandidates']>[1]
    ): ReturnType<ProjectConfigurationApi['listMemberCandidates']> {
        const { projectId } = await this.resolve(scope)
        return this.editors.listMemberCandidates(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async addMember(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['addMember']>[1]
    ): ReturnType<ProjectConfigurationApi['addMember']> {
        const { projectId } = await this.resolve(scope, 'member-add')
        return this.editors.addMember(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async updateMemberRole(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['updateMemberRole']>[1]
    ): ReturnType<ProjectConfigurationApi['updateMemberRole']> {
        const { projectId } = await this.resolve(scope, 'member-role')
        return this.editors.updateMemberRole(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async removeMember(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['removeMember']>[1]
    ): ReturnType<ProjectConfigurationApi['removeMember']> {
        const { projectId } = await this.resolve(scope, 'member-remove')
        return this.editors.removeMember(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async transferOwnership(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['transferOwnership']>[1]
    ): ReturnType<ProjectConfigurationApi['transferOwnership']> {
        const { projectId } = await this.resolve(scope, 'member-owner')
        return this.editors.transferOwnership(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async inviteMember(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['inviteMember']>[1]
    ): ReturnType<ProjectConfigurationApi['inviteMember']> {
        const { projectId } = await this.resolve(scope, 'member-invite')
        return this.editors.inviteMember(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async revokeInvitation(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['revokeInvitation']>[1]
    ): ReturnType<ProjectConfigurationApi['revokeInvitation']> {
        const { projectId } = await this.resolve(scope, 'invitation-revoke')
        return this.editors.revokeInvitation(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async listSkillCatalog(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['listSkillCatalog']>[1]
    ): ReturnType<ProjectConfigurationApi['listSkillCatalog']> {
        const { projectId } = await this.resolve(scope)
        return this.editors.listSkillCatalog(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async installSkill(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['installSkill']>[1]
    ): ReturnType<ProjectConfigurationApi['installSkill']> {
        const { projectId } = await this.resolve(scope, 'skill-install')
        return this.editors.installSkill(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async setSkillEnabled(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['setSkillEnabled']>[1]
    ): ReturnType<ProjectConfigurationApi['setSkillEnabled']> {
        const { projectId } = await this.resolve(scope, 'skill-toggle')
        return this.editors.setSkillEnabled(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async removeSkill(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['removeSkill']>[1]
    ): ReturnType<ProjectConfigurationApi['removeSkill']> {
        const { projectId } = await this.resolve(scope, 'skill-remove')
        return this.editors.removeSkill(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async deleteProject(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['deleteProject']>[1]
    ): ReturnType<ProjectConfigurationApi['deleteProject']> {
        const { projectId } = await this.resolve(scope, 'delete')
        return this.editors.deleteProject(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async listAutomations(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['listAutomations']>[1]
    ): ReturnType<ProjectConfigurationApi['listAutomations']> {
        const { projectId } = await this.resolve(scope)
        return this.automations.listAutomations(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async getAutomationOptions(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['getAutomationOptions']>[1]
    ): ReturnType<ProjectConfigurationApi['getAutomationOptions']> {
        const { projectId } = await this.resolve(scope)
        return this.automations.getAutomationOptions(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async saveAutomation(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['saveAutomation']>[1]
    ): ReturnType<ProjectConfigurationApi['saveAutomation']> {
        const { projectId } = await this.resolve(scope, 'automation-save')
        return this.automations.saveAutomation(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async pauseAutomation(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['pauseAutomation']>[1]
    ): ReturnType<ProjectConfigurationApi['pauseAutomation']> {
        const { projectId } = await this.resolve(scope, 'automation-pause')
        return this.automations.pauseAutomation(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async resumeAutomation(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['resumeAutomation']>[1]
    ): ReturnType<ProjectConfigurationApi['resumeAutomation']> {
        const { projectId } = await this.resolve(scope, 'automation-resume')
        return this.automations.resumeAutomation(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async deleteAutomation(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['deleteAutomation']>[1]
    ): ReturnType<ProjectConfigurationApi['deleteAutomation']> {
        const { projectId } = await this.resolve(scope, 'automation-delete')
        return this.automations.deleteAutomation(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async proposeAutomationRunAs(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['proposeAutomationRunAs']>[1]
    ): ReturnType<ProjectConfigurationApi['proposeAutomationRunAs']> {
        const { projectId } = await this.resolve(scope, 'automation-propose')
        return this.automations.proposeAutomationRunAs(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async acceptAutomationRunAs(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['acceptAutomationRunAs']>[1]
    ): ReturnType<ProjectConfigurationApi['acceptAutomationRunAs']> {
        const { projectId } = await this.resolve(scope)
        return this.automations.acceptAutomationRunAs(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async updateAutomationConnectors(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['updateAutomationConnectors']>[1]
    ): ReturnType<ProjectConfigurationApi['updateAutomationConnectors']> {
        const { projectId } = await this.resolve(scope)
        return this.automations.updateAutomationConnectors(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async listConnectors(scope: ProjectConfigurationScope): ReturnType<ProjectConfigurationApi['listConnectors']> {
        const { projectId } = await this.resolve(scope)
        return this.connectors.listConnectors(projectId)
    }
    @CapabilityMethod({ access: 'write' })
    async addConnector(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['addConnector']>[1]
    ): ReturnType<ProjectConfigurationApi['addConnector']> {
        const { projectId } = await this.resolve(scope, 'connector-add')
        return this.connectors.addConnector(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async removeConnector(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['removeConnector']>[1]
    ): ReturnType<ProjectConfigurationApi['removeConnector']> {
        const { projectId } = await this.resolve(scope, 'connector-remove')
        return this.connectors.removeConnector(projectId, input)
    }
    @CapabilityMethod({ access: 'read' })
    async getConnectorAuthorizationStatus(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['getConnectorAuthorizationStatus']>[1]
    ): ReturnType<ProjectConfigurationApi['getConnectorAuthorizationStatus']> {
        const { projectId } = await this.resolve(scope)
        return this.connectors.getConnectorAuthorizationStatus(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async cancelConnectorAuthorization(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['cancelConnectorAuthorization']>[1]
    ): ReturnType<ProjectConfigurationApi['cancelConnectorAuthorization']> {
        const { projectId } = await this.resolve(scope, 'connector-cancel')
        return this.connectors.cancelConnectorAuthorization(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async connectConnector(
        scope: ProjectConfigurationScope,
        input: Parameters<ProjectConfigurationApi['connectConnector']>[1]
    ): ReturnType<ProjectConfigurationApi['connectConnector']> {
        const { projectId } = await this.resolve(scope, 'connector-connect')
        return this.connectors.connectConnector(projectId, input)
    }
    @CapabilityMethod({ access: 'write' })
    async updateInstructions(scope: ProjectConfigurationScope, content: string) {
        const { projectId } = await this.resolve(scope, 'instructions')
        await this.content.updateInstructions(projectId, content)
    }
    @CapabilityMethod({ access: 'write' })
    async uploadSkill(scope: ProjectConfigurationScope, file: ProjectSkillArchive) {
        const { projectId } = await this.resolve(scope, 'skill-upload')
        if (file.buffer.length > 25 * 1024 * 1024)
            throw new BadRequestException(t('server-ai:Error.ProjectSkillArchiveRequired'))
        await this.content.uploadSkills(projectId, file)
    }
}
