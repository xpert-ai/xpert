import { userHasPermission } from '../shared/service-operation'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    AssistantBindingScope,
    AssistantCode,
    ICopilotWithProvider,
    IXpert,
    LanguagesEnum,
    RolesEnum,
    AIPermissionsEnum,
    TCopilotModel,
    TXpertTeamDraft,
    IUser,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { getErrorMessage, yaml } from '@xpert-ai/server-common'
import {
    OrganizationCreatedEvent,
    OrganizationService,
    PluginManagementService,
    normalizePluginName,
    TenantCreatedEvent,
    UserOrganizationCreatedEvent,
    UserOrganizationDeletedEvent,
    UserOrganizationService,
    UserService
} from '@xpert-ai/server-core'
import { Injectable, Logger } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { ConfigService } from '@nestjs/config'
import { ResolveDefaultModelQuery, FindCopilotModelsQuery } from '../copilot/queries'
import { SkillRepositoryIndexService } from '../skill-repository'
import { SkillPackageService } from '../skill-package'
import { XpertImportCommand, XpertService } from '../xpert'
import { EnvironmentService } from '../environment'
import { TemplateSkillSyncService } from '../xpert-template/template-skill-sync.service'
import { ResolveTemplateSkillRefsCommand } from '../xpert-template/commands'
import { XpertTemplateService } from '../xpert-template/xpert-template.service'
import { XpertWorkspaceService } from '../xpert-workspace/workspace.service'
import { MembershipService } from '../membership'
import { ModelAccessService } from '../model-access'
import { ModelGatewayService } from '../model-gateway'
import { AssistantBindingService } from '../assistant-binding'
import { PluginResourceInstallResult, PluginTemplateInstallCommand } from '../plugin-resource'
import { captureRequestContext, runWithCapturedRequestContext } from '../shared/request-context'
import { DEFAULT_ENVIRONMENT_NAME, getDefaultOrganizationWorkspaceName } from './constants'

export type OrganizationBootstrapResult = {
    repositoryIds: string[]
}

export type TenantSkillRepositoryBootstrapResult = {
    repositoryIds: string[]
}

export type UserOrganizationBootstrapResult = {
    workspaceId: string | null
    createdNewUserDefaultWorkspace: boolean
    clawXpertError?: string
}

type EnsuredUserWorkspaceResult = {
    workspace: WorkspaceWithId
    created: boolean
}

type WorkspaceWithId = {
    id: string
    ownerId?: string | null
}

const DEFAULT_ORGANIZATION_ASSISTANT_TEMPLATE_KEY = 'xpert-authoring-assistant'
const CLAWXPERT_TEMPLATE_KEY = 'xpert-my-claw-xpert'
const CLAWXPERT_NAME = 'clawxpert'
const CLAWXPERT_TITLE = 'ClawXpert'
const CLAWXPERT_AUTO_PUBLISH_RELEASE_NOTES = 'Initial ClawXpert bootstrap release.'

type BootstrapModelScanContext = {
    nodeType?: string
    workflowEntityType?: WorkflowNodeTypeEnum | string
}

const isObjectValue = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const hasWorkspaceId = (workspace: { id?: string | null }): workspace is WorkspaceWithId =>
    typeof workspace.id === 'string' && !!workspace.id

@Injectable()
export class ServerAIBootstrapService {
    private readonly logger = new Logger(ServerAIBootstrapService.name)

    constructor(
        private readonly configService: ConfigService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly organizationService: OrganizationService,
        private readonly userService: UserService,
        private readonly userOrganizationService: UserOrganizationService,
        private readonly workspaceService: XpertWorkspaceService,
        private readonly environmentService: EnvironmentService,
        private readonly skillRepositoryIndexService: SkillRepositoryIndexService,
        private readonly skillPackageService: SkillPackageService,
        private readonly xpertService: XpertService,
        private readonly xpertTemplateService: XpertTemplateService,
        private readonly templateSkillSyncService: TemplateSkillSyncService,
        private readonly pluginManagementService: PluginManagementService,
        private readonly assistantBindingService: AssistantBindingService,
        private readonly membershipService: MembershipService,
        private readonly modelAccessService: ModelAccessService,
        private readonly modelGatewayService: ModelGatewayService
    ) {}

    async bootstrapOrganization(event: OrganizationCreatedEvent): Promise<OrganizationBootstrapResult> {
        const owner = await this.resolveBootstrapUser(event.organizationId, event.ownerUserId)
        // Only accounts with authoring permission receive authoring resources.
        if (!userHasPermission(owner, AIPermissionsEnum.XPERT_EDIT)) return { repositoryIds: [] }
        const organization = await this.organizationService.findOne(event.organizationId)
        const memberIds = await this.userOrganizationService.findUserIdsByOrganization(event.organizationId)

        await this.membershipService.enqueueOrganizationDefaultMembershipInitialization({
            tenantId: event.tenantId,
            organizationId: event.organizationId,
            actorUserId: event.ownerUserId ?? null
        })

        await this.runInOrganizationContext(owner, event.organizationId, async () => {
            const workspace = await this.ensureOrganizationWorkspace(event.organizationId, owner.id)
            await this.ensureDefaultEnvironment(workspace.id)
            await this.preinstallClawXpertTemplatePlugins(event.organizationId, owner)

            for (const memberId of memberIds) {
                await this.workspaceService.ensureMember(workspace.id, memberId)
            }

            await this.importDefaultTemplates({
                organizationId: event.organizationId,
                organizationName: organization.name,
                owner,
                tenantId: event.tenantId,
                workspaceId: workspace.id
            })
        })

        return {
            repositoryIds: []
        }
    }

    async bootstrapTenantSkillRepositories(event: TenantCreatedEvent): Promise<TenantSkillRepositoryBootstrapResult> {
        const owner = await this.resolveTenantBootstrapUser(event.tenantId)
        await this.runInTenantContext(owner, async () => {
            await this.templateSkillSyncService.syncCurrentTenantSkillAssets({
                mode: 'full',
                validateOnly: false,
                skipLock: true,
                updateFingerprint: true
            })
        })

        return { repositoryIds: [] }
    }

    async bootstrapUserInOrganization(event: UserOrganizationCreatedEvent): Promise<UserOrganizationBootstrapResult> {
        // Queue retries outlive membership removal; never restore access from a stale event.
        if (!(await this.isActiveOrganizationMember(event))) {
            return { workspaceId: null, createdNewUserDefaultWorkspace: false }
        }
        const user = await this.userService.findOne(event.userId, { relations: ['role', 'role.rolePermissions'] })
        if (!userHasPermission(user, AIPermissionsEnum.XPERT_EDIT))
            return { workspaceId: null, createdNewUserDefaultWorkspace: false }
        let workspaceId: string | null = null
        let environmentId: string | null = null
        let createdNewUserDefaultWorkspace = false
        let clawXpertError: string | undefined

        await this.membershipService.ensureTenantDefaultMembership({
            tenantId: event.tenantId,
            userId: event.userId
        })

        await this.runInOrganizationContext(user, event.organizationId, async () => {
            if (this.shouldBootstrapPersonalWorkspace(user)) {
                const { workspace, created } = await this.ensureUserWorkspace(event.organizationId, user)
                const environment = await this.ensureDefaultEnvironment(workspace.id)
                workspaceId = workspace.id
                environmentId = environment.id
                createdNewUserDefaultWorkspace = created
            }

            const organizationWorkspace = await this.workspaceService.findOrganizationDefaultWorkspace(
                event.organizationId
            )
            if (organizationWorkspace) {
                // await this.bootstrapTemplateSkillBundlesToPublicRepository(organizationWorkspace.id)
                await this.workspaceService.ensureMember(organizationWorkspace.id, user.id)
            }

            await this.membershipService.ensureUserAssignedIfScopeInitialized({
                tenantId: event.tenantId,
                organizationId: event.organizationId,
                userId: event.userId,
                assignedById: event.userId
            })

            if (workspaceId && environmentId) {
                try {
                    await this.initializeClawXpertIfModelAvailable({
                        organizationId: event.organizationId,
                        workspaceId,
                        environmentId,
                        user
                    })
                } catch (error) {
                    this.logger.warn(
                        `Failed initializing ClawXpert for user '${event.userId}' in organization '${event.organizationId}': ${getErrorMessage(
                            error
                        )}`
                    )
                    // The processor schedules workspace skills before retaining this failure for retry.
                    clawXpertError = getErrorMessage(error)
                }
            }
        })

        return {
            workspaceId,
            createdNewUserDefaultWorkspace,
            ...(clawXpertError ? { clawXpertError } : {})
        }
    }

    async bootstrapUserDefaultWorkspaceSkills(event: {
        tenantId: string
        organizationId: string
        userId: string
        workspaceId: string
    }) {
        if (!(await this.isActiveOrganizationMember(event))) return
        const user = await this.userService.findOne(event.userId, { relations: ['role', 'role.rolePermissions'] })

        await this.runInOrganizationContext(user, event.organizationId, async () => {
            const skillRefs = await this.xpertTemplateService.getBootstrapDefaultSkillRefs()
            if (!skillRefs.length) {
                return
            }

            const resolvedSkills = await this.commandBus.execute(new ResolveTemplateSkillRefsCommand(skillRefs))
            const resolvedKeys = new Set(
                resolvedSkills.map(({ ref }) => `${ref.provider}:${ref.repositoryName}:${ref.skillId}`)
            )
            const unresolvedRefs = skillRefs.filter(
                (ref) => !resolvedKeys.has(`${ref.provider}:${ref.repositoryName}:${ref.skillId}`)
            )
            const failedInstalls: Array<{ label: string; reason: string }> = []

            for (const { ref, skill } of resolvedSkills) {
                try {
                    await this.skillPackageService.ensureInstalledSkillPackage(event.workspaceId, skill.id)
                } catch (error) {
                    const label = `${ref.provider}:${ref.repositoryName}:${ref.skillId}`
                    const reason = getErrorMessage(error)
                    failedInstalls.push({ label, reason })
                    this.logger.error(
                        `Failed installing default workspace skill '${label}' into '${event.workspaceId}': ${reason}`,
                        error as Error
                    )
                }
            }

            if (unresolvedRefs.length) {
                const unresolvedLabels = unresolvedRefs.map(
                    (ref) => `${ref.provider}:${ref.repositoryName}:${ref.skillId}`
                )
                this.logger.warn(
                    `Default workspace skills are not ready for '${event.workspaceId}', waiting for repository indexes: ${unresolvedLabels.join(
                        ', '
                    )}`
                )
            }

            if (failedInstalls.length || unresolvedRefs.length) {
                const reasons = [
                    unresolvedRefs.length
                        ? `unresolved: ${unresolvedRefs
                              .map((ref) => `${ref.provider}:${ref.repositoryName}:${ref.skillId}`)
                              .join(', ')}`
                        : null,
                    failedInstalls.length
                        ? `failed: ${failedInstalls.map(({ label, reason }) => `${label} (${reason})`).join(', ')}`
                        : null
                ].filter(Boolean)
                throw new Error(
                    `Default workspace skill bootstrap incomplete for '${event.workspaceId}' (${reasons.join('; ')})`
                )
            }
        })
    }

    private async isActiveOrganizationMember(event: UserOrganizationCreatedEvent): Promise<boolean> {
        if (!event.tenantId || !event.organizationId || !event.userId) return false
        const activeMembershipCount = await this.userOrganizationService.count({
            where: {
                tenantId: event.tenantId,
                organizationId: event.organizationId,
                userId: event.userId,
                isActive: true
            }
        })
        return activeMembershipCount > 0
    }

    async cleanupUserInOrganization(event: UserOrganizationDeletedEvent) {
        await this.membershipService.revokeOrganizationMembershipForRemovedUser({
            tenantId: event.tenantId,
            organizationId: event.organizationId,
            userId: event.userId
        })
        await this.modelAccessService.closeOrganizationAccessForRemovedUser({
            tenantId: event.tenantId,
            organizationId: event.organizationId,
            userId: event.userId
        })
        await this.modelGatewayService.revokeOrganizationKeysForRemovedUser({
            tenantId: event.tenantId,
            organizationId: event.organizationId,
            userId: event.userId
        })
        await this.workspaceService.removeMemberFromOrganizationWorkspaces(
            event.tenantId,
            event.organizationId,
            event.userId
        )
    }

    async syncSkillRepository(event: {
        tenantId: string
        organizationId?: string | null
        repositoryId: string
        ownerUserId?: string | null
    }) {
        const owner = await this.resolveSyncBootstrapUser(event)

        if (event.organizationId) {
            await this.runInOrganizationContext(owner, event.organizationId, async () => {
                await this.skillRepositoryIndexService.sync(event.repositoryId, { mode: 'full' })
            })
            return
        }

        await this.runInTenantContext(owner, async () => {
            await this.skillRepositoryIndexService.sync(event.repositoryId, { mode: 'full' })
        })
    }

    private async resolveBootstrapUser(organizationId: string, preferredUserId?: string | null) {
        if (preferredUserId) {
            try {
                return await this.userService.findOne(preferredUserId, { relations: ['role', 'role.rolePermissions'] })
            } catch (error) {
                this.logger.warn(
                    `Failed to resolve preferred bootstrap user '${preferredUserId}' for organization '${organizationId}': ${getErrorMessage(
                        error
                    )}`
                )
            }
        }

        const [userId] = await this.userOrganizationService.findUserIdsByOrganization(organizationId)
        if (!userId) {
            throw new Error(`No organization member found for bootstrap '${organizationId}'`)
        }

        return this.userService.findOne(userId, { relations: ['role', 'role.rolePermissions'] })
    }

    private async resolveTenantBootstrapUser(tenantId: string) {
        const adminUsers = await this.userService.getAdminUsers(tenantId)
        const owner = adminUsers.find((user) => user.role?.name === RolesEnum.SUPER_ADMIN) ?? adminUsers[0]
        if (!owner?.id) {
            throw new Error(`No tenant bootstrap user found for tenant '${tenantId}'`)
        }

        return this.userService.findOne(owner.id, { relations: ['role', 'role.rolePermissions'] })
    }

    private async resolveSyncBootstrapUser(event: {
        tenantId: string
        organizationId?: string | null
        ownerUserId?: string | null
    }) {
        if (event.ownerUserId) {
            try {
                return await this.userService.findOne(event.ownerUserId, {
                    relations: ['role', 'role.rolePermissions']
                })
            } catch (error) {
                const scopeLabel = event.organizationId
                    ? `organization '${event.organizationId}'`
                    : `tenant '${event.tenantId}'`
                this.logger.warn(
                    `Failed to resolve preferred sync user '${event.ownerUserId}' for ${scopeLabel}: ${getErrorMessage(error)}`
                )
            }
        }

        if (event.organizationId) {
            return this.resolveBootstrapUser(event.organizationId).catch(() =>
                this.resolveTenantBootstrapUser(event.tenantId)
            )
        }

        return this.resolveTenantBootstrapUser(event.tenantId)
    }

    private async ensureOrganizationWorkspace(organizationId: string, ownerId: string) {
        let workspace = await this.workspaceService.findOrganizationDefaultWorkspace(organizationId)

        if (!workspace) {
            workspace = await this.workspaceService.create({
                name: getDefaultOrganizationWorkspaceName(),
                status: 'active',
                ownerId,
                settings: {
                    access: {
                        visibility: 'organization-shared'
                    },
                    system: {
                        kind: 'org-default'
                    }
                }
            })
        }

        if (!workspace.ownerId) {
            await this.workspaceService.update(workspace.id, { ownerId })
            workspace = await this.workspaceService.findOne(workspace.id)
        }

        return workspace
    }

    private async ensureUserWorkspace(organizationId: string, user: IUser): Promise<EnsuredUserWorkspaceResult> {
        let workspace = await this.workspaceService.findUserDefaultWorkspace(organizationId, user.id)
        let created = false

        if (!workspace) {
            workspace = await this.workspaceService.create({
                name: `${this.getUserDisplayName(user)} Workspace`,
                status: 'active',
                ownerId: user.id,
                settings: {
                    system: {
                        kind: 'user-default',
                        userId: user.id
                    }
                }
            })
            created = true
        }

        if (!hasWorkspaceId(workspace)) {
            throw new Error(`User default workspace for '${user.id}' is missing an id`)
        }

        await this.workspaceService.ensureMember(workspace.id, user.id)
        return {
            workspace,
            created
        }
    }

    private shouldBootstrapPersonalWorkspace(user: IUser) {
        return user.role?.name !== RolesEnum.SUPER_ADMIN
    }

    private async ensureDefaultEnvironment(workspaceId: string) {
        const existing = await this.environmentService.getDefaultByWorkspace(workspaceId)
        if (existing) {
            return existing
        }

        return this.environmentService.create({
            name: DEFAULT_ENVIRONMENT_NAME,
            workspaceId,
            isDefault: true,
            variables: []
        })
    }

    private async initializeClawXpertIfModelAvailable({
        organizationId,
        workspaceId,
        environmentId,
        user
    }: {
        organizationId: string
        workspaceId: string
        environmentId: string
        user: IUser
    }) {
        const existingBinding = await this.assistantBindingService.getBinding(
            AssistantCode.CLAWXPERT,
            AssistantBindingScope.USER
        )
        if (existingBinding?.assistantId) {
            const available = await this.assistantBindingService.getAvailableXperts(
                AssistantBindingScope.USER,
                AssistantCode.CLAWXPERT
            )
            if (available.some((xpert) => xpert.id === existingBinding.assistantId)) {
                return
            }
        }

        const copilotModel = await this.getAvailableClawXpertModel()
        if (!copilotModel) {
            return
        }

        await this.preinstallClawXpertTemplatePlugins(organizationId, user)

        let clawXpert = await this.findUserClawXpert(workspaceId, user.id)
        if (!clawXpert) {
            const language = Object.values(LanguagesEnum).find((value) => value === user.preferredLanguage)
            const installResult = await this.commandBus.execute<
                PluginTemplateInstallCommand,
                PluginResourceInstallResult
            >(
                new PluginTemplateInstallCommand(
                    CLAWXPERT_TEMPLATE_KEY,
                    workspaceId,
                    language ?? LanguagesEnum.English,
                    {
                        name: `${CLAWXPERT_NAME}-${workspaceId}`,
                        title: CLAWXPERT_TITLE,
                        copilotModel
                    }
                )
            )
            if (!installResult.xpert?.id) {
                throw new Error('ClawXpert template installation did not return an xpert id')
            }
            clawXpert = installResult.xpert
        }

        if (!clawXpert.publishAt) {
            clawXpert = await this.xpertService.publish(
                clawXpert.id,
                false,
                environmentId,
                CLAWXPERT_AUTO_PUBLISH_RELEASE_NOTES
            )
        }

        await this.assistantBindingService.upsertBinding({
            code: AssistantCode.CLAWXPERT,
            scope: AssistantBindingScope.USER,
            assistantId: clawXpert.id
        })
    }

    async getAvailableClawXpertModel(): Promise<TCopilotModel | null> {
        const copilots = await this.queryBus.execute<FindCopilotModelsQuery, ICopilotWithProvider[]>(
            new FindCopilotModelsQuery(AiModelTypeEnum.LLM)
        )
        for (const copilot of copilots ?? []) {
            const model = copilot.providerWithModels?.models?.[0]
            if (copilot.id && model?.model) {
                return {
                    copilotId: copilot.id,
                    model: model.model,
                    modelType: AiModelTypeEnum.LLM
                }
            }
        }

        return null
    }

    private findUserClawXpert(workspaceId: string, userId: string): Promise<IXpert | null> {
        return this.xpertService.repository
            .createQueryBuilder('xpert')
            .where('xpert.workspaceId = :workspaceId', { workspaceId })
            .andWhere('xpert.createdById = :userId', { userId })
            .andWhere('xpert.latest = true')
            .andWhere('xpert.deletedAt IS NULL')
            .andWhere(`COALESCE((xpert.options)::jsonb -> 'templateSource' ->> 'templateKey', '') = :templateKey`, {
                templateKey: CLAWXPERT_TEMPLATE_KEY
            })
            .getOne()
    }

    private async preinstallClawXpertTemplatePlugins(organizationId: string, user: IUser) {
        try {
            const template = await this.xpertTemplateService.getTemplateDetail(
                CLAWXPERT_TEMPLATE_KEY,
                (user.preferredLanguage as LanguagesEnum) ?? LanguagesEnum.English
            )
            const pluginNames = this.readTemplateRequiredPluginNames(template.dependencies)
            for (const pluginName of pluginNames) {
                if (this.pluginManagementService.findLoadedPlugin(pluginName, organizationId)) {
                    continue
                }

                try {
                    await this.pluginManagementService.installPlugin({ pluginName })
                } catch (error) {
                    this.logger.error(
                        `Failed preinstalling ClawXpert plugin '${pluginName}' for organization '${organizationId}': ${getErrorMessage(
                            error
                        )}`,
                        error as Error
                    )
                }
            }
        } catch (error) {
            this.logger.warn(
                `Failed resolving ClawXpert template dependencies for organization '${organizationId}': ${getErrorMessage(
                    error
                )}`
            )
        }
    }

    private readTemplateRequiredPluginNames(dependencies?: { plugins?: string[] | null }): string[] {
        const pluginNames = new Map<string, string>()

        for (const pluginName of dependencies?.plugins ?? []) {
            const normalized = normalizePluginName(pluginName.trim())
            if (normalized && !pluginNames.has(normalized)) {
                pluginNames.set(normalized, pluginName.trim())
            }
        }

        return Array.from(pluginNames.values())
    }

    private async importDefaultTemplates({
        organizationId,
        organizationName,
        owner,
        tenantId,
        workspaceId
    }: {
        organizationId: string
        organizationName: string
        owner: IUser
        tenantId: string
        workspaceId: string
    }) {
        const templateKeys = this.getDefaultTemplateKeys()
        if (!templateKeys.length) {
            return
        }

        for (const templateKey of templateKeys) {
            const template = await this.xpertTemplateService.getTemplateDetail(
                templateKey,
                (owner.preferredLanguage as LanguagesEnum) ?? LanguagesEnum.English
            )
            const draft = yaml.parse(template.export_data) as TXpertTeamDraft
            if (!draft?.team) {
                this.logger.warn(`Template '${templateKey}' has no team definition, skipping`)
                continue
            }
            await this.applyDefaultAssistantPrimaryModel({
                draft,
                organizationId,
                templateKey,
                tenantId
            })

            const existing = await this.findBootstrapXpert(workspaceId, templateKey)
            const name = existing
                ? existing.name
                : await this.resolveTemplateImportName(
                      draft.team.name || template.name || templateKey,
                      organizationName,
                      organizationId
                  )

            draft.team = {
                ...draft.team,
                name,
                workspaceId,
                options: {
                    ...(draft.team.options ?? {}),
                    bootstrap: {
                        source: 'template',
                        templateKey,
                        workspaceKind: 'org-default'
                    }
                }
            }

            await this.commandBus.execute(
                new XpertImportCommand(draft, {
                    ...(existing ? { targetXpertId: existing.id } : {}),
                    templateId: templateKey,
                    sourceTemplateId: template.id
                })
            )
        }
    }

    private async applyDefaultAssistantPrimaryModel({
        draft,
        organizationId,
        templateKey,
        tenantId
    }: {
        draft: TXpertTeamDraft
        organizationId: string
        templateKey: string
        tenantId: string | null
    }) {
        if (templateKey !== DEFAULT_ORGANIZATION_ASSISTANT_TEMPLATE_KEY || !tenantId) {
            return
        }

        const primaryCopilot = await this.queryBus.execute(
            new ResolveDefaultModelQuery(tenantId, organizationId, DefaultModelRole.Primary)
        )
        const primaryModel = primaryCopilot?.copilotModel
        if (
            !primaryCopilot?.id ||
            !primaryModel?.model?.trim() ||
            (primaryModel.modelType && primaryModel.modelType !== AiModelTypeEnum.LLM)
        ) {
            this.logger.warn(
                `Skipping default primary model injection for template '${templateKey}' in organization '${organizationId}' because no enabled primary LLM copilot is configured`
            )
            return
        }

        const availableCopilots = await this.queryBus.execute(new FindCopilotModelsQuery(AiModelTypeEnum.LLM))
        const primaryModelAvailable = (availableCopilots ?? []).some(
            (copilot) =>
                copilot?.id === primaryCopilot.id &&
                (copilot.providerWithModels?.models ?? []).some(
                    (model) =>
                        model?.model === primaryModel.model &&
                        (model?.model_type ?? AiModelTypeEnum.LLM) === AiModelTypeEnum.LLM
                )
        )
        if (!primaryModelAvailable) {
            this.logger.warn(
                `Skipping default primary model injection for template '${templateKey}' in organization '${organizationId}' because primary model '${primaryModel.model}' is not available`
            )
            return
        }

        const changed = this.injectPrimaryLlmSelectionForMissingCopilotIds(draft, {
            copilotId: primaryCopilot.id,
            model: primaryModel.model,
            modelType: AiModelTypeEnum.LLM,
            options: primaryModel.options ?? null
        })
        if (changed) {
            this.logger.log(
                `Applied primary default model '${primaryModel.model}' to bootstrap template '${templateKey}' in organization '${organizationId}'`
            )
        }
    }

    private injectPrimaryLlmSelectionForMissingCopilotIds(
        draft: TXpertTeamDraft,
        selection: Pick<TCopilotModel, 'copilotId' | 'model' | 'modelType' | 'options'>
    ) {
        let changed = false

        const visit = (value: unknown, context: BootstrapModelScanContext = {}) => {
            if (Array.isArray(value)) {
                value.forEach((item) => visit(item, context))
                return
            }

            if (!isObjectValue(value)) {
                return
            }

            for (const [key, child] of Object.entries(value)) {
                const childRecord = isObjectValue(child) ? child : null
                const nextContext = this.extendBootstrapModelScanContext(value, key, childRecord, context)

                if (childRecord && this.shouldTreatAsBootstrapModelTarget(key, childRecord, nextContext)) {
                    const modelType = this.inferBootstrapTargetModelType(key, nextContext, childRecord)
                    const configuredCopilotId =
                        typeof childRecord['copilotId'] === 'string' ? childRecord['copilotId'].trim() : ''

                    if (!configuredCopilotId && modelType === AiModelTypeEnum.LLM) {
                        childRecord['copilotId'] = selection.copilotId
                        childRecord['model'] = selection.model
                        childRecord['modelType'] = selection.modelType
                        if (!isObjectValue(childRecord['options']) && selection.options) {
                            childRecord['options'] = structuredClone(selection.options)
                        }
                        changed = true
                    }
                }

                visit(child, nextContext)
            }
        }

        visit(draft)
        return changed
    }

    private extendBootstrapModelScanContext(
        record: Record<string, unknown>,
        key: string,
        child: Record<string, unknown> | null,
        context: BootstrapModelScanContext
    ): BootstrapModelScanContext {
        if (key === 'entity' && child) {
            return {
                ...context,
                nodeType: typeof record['type'] === 'string' ? record['type'] : context.nodeType,
                workflowEntityType:
                    typeof child['type'] === 'string'
                        ? (child['type'] as WorkflowNodeTypeEnum)
                        : context.workflowEntityType
            }
        }

        return context
    }

    private shouldTreatAsBootstrapModelTarget(
        key: string,
        value: Record<string, unknown>,
        context: BootstrapModelScanContext
    ) {
        if (key === 'model') {
            return (
                this.isBootstrapCopilotModelConfig(value) ||
                context.workflowEntityType === WorkflowNodeTypeEnum.MIDDLEWARE
            )
        }

        return key.endsWith('Model')
    }

    private inferBootstrapTargetModelType(
        key: string,
        context: BootstrapModelScanContext,
        value: Record<string, unknown>
    ): AiModelTypeEnum {
        const explicitModelType =
            typeof value['modelType'] === 'string' && value['modelType'].trim()
                ? (value['modelType'] as AiModelTypeEnum)
                : null
        if (explicitModelType) {
            return explicitModelType
        }

        if (key === 'copilotModel' && context.nodeType === 'knowledge') {
            return AiModelTypeEnum.TEXT_EMBEDDING
        }

        return AiModelTypeEnum.LLM
    }

    private isBootstrapCopilotModelConfig(value: Record<string, unknown>) {
        return (
            'model' in value || 'copilotId' in value || 'copilot' in value || 'modelType' in value || 'options' in value
        )
    }

    private findBootstrapXpert(workspaceId: string, templateKey: string) {
        return this.xpertService.repository
            .createQueryBuilder('xpert')
            .where('xpert.workspaceId = :workspaceId', { workspaceId })
            .andWhere('xpert.latest = true')
            .andWhere('xpert.deletedAt IS NULL')
            .andWhere(`COALESCE((xpert.options)::jsonb -> 'bootstrap' ->> 'templateKey', '') = :templateKey`, {
                templateKey
            })
            .andWhere(`COALESCE((xpert.options)::jsonb -> 'bootstrap' ->> 'workspaceKind', '') = :workspaceKind`, {
                workspaceKind: 'org-default'
            })
            .getOne()
    }

    private async resolveTemplateImportName(templateName: string, organizationName: string, organizationId: string) {
        const candidates = [
            templateName,
            `${templateName} (${organizationName})`,
            `${templateName} (${organizationName} ${organizationId.slice(0, 8)})`
        ]

        for (const candidate of candidates) {
            if (await this.xpertService.validateName(candidate)) {
                return candidate
            }
        }

        throw new Error(`Unable to resolve unique xpert name for template '${templateName}'`)
    }

    private getDefaultTemplateKeys() {
        return (this.configService.get<string>('ORG_DEFAULT_XPERT_TEMPLATE_KEYS') ?? '')
            .split(',')
            .map((key) => key.trim())
            .filter(Boolean)
    }

    private getUserDisplayName(user: Partial<IUser>) {
        const fullName = [user.firstName, user.lastName].filter(Boolean).join(' ').trim()
        return user.name || fullName || user.email || user.username || 'User'
    }

    private async runInOrganizationContext<T>(user: IUser, organizationId: string, callback: () => Promise<T>) {
        return this.runInRequestContext(
            user,
            {
                ['organization-id']: organizationId,
                language: user.preferredLanguage ?? LanguagesEnum.English
            },
            callback
        )
    }

    private async runInTenantContext<T>(user: IUser, callback: () => Promise<T>) {
        return this.runInRequestContext(
            user,
            {
                language: user.preferredLanguage ?? LanguagesEnum.English
            },
            callback
        )
    }

    private async runInRequestContext<T>(user: IUser, headers: Record<string, string>, callback: () => Promise<T>) {
        const context = captureRequestContext({
            user,
            tenantId: user.tenantId,
            organizationId: headers['organization-id'],
            language: headers.language,
            headers
        })
        return runWithCapturedRequestContext(context, callback)
    }
}
