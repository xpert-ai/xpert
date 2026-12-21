import { assertRoleBinding } from '../../copilot/llm-defaults'
import { AssistantAppointmentService } from '../../assistant-appointment/assistant-appointment.service'
import { checkAssignmentInput } from '../../assistant-appointment/assistant-appointment-policy'
import { ApplicationNotificationsService } from '../application-setup/application-notifications.service'
import { ListAgentPluginApplicationsQuery } from '../../agent-plugin/applications/queries/list-applications.query'
import { ApplicationAssistantModelsService } from './application-assistant-models.service'
import { applicationStatus } from './application-status'
import { ApplicationInitializationLocks } from './application-initialization-locks'
import { ApplicationInstallOptions, ApplicationReadOptions } from './application-install-options'
import { ApplicationDetailQuery } from './application-scope.schema'
import { ApplicationUpdateService } from '../application-update/application-update.service'
import { ApplicationUpdateInput } from '../application-update/application-update.schema'
import { ApplicationAccessService } from './application-access.service'
import { applicationInitializationAccess, applicationInstallationIdentity } from './application-scope'
import { claimApplicationInstallation } from './application-installation-claim'
import { hasApplicationSpeechModel } from '../../xpert/publication/speech-model-repair'
import { XpertPublishCommand } from '../../xpert/commands/publish.command'
import { applicationComposition } from './plugin-application-composition'
import { effectiveLoadedPlugins } from '../catalog/effective-loaded-plugins'
import { PluginApplicationSuiteService } from '../application-suite/plugin-application-suite.service'
import { applicationDefaultModel, applicationModelOptions } from './application-models'
import {
    AiModelTypeEnum,
    DefaultModelRole,
    IPluginApplicationInstallation,
    KnowledgeGraphStatus,
    KnowledgebasePermission,
    KnowledgebaseTypeEnum,
    LanguagesEnum,
    ModelFeature,
    PLUGIN_APPLICATION_INSTALLATION_STATUS,
    getPluginApplicationScopes,
    PluginApplicationScope,
    PluginApplicationCatalogItem,
    PluginApplicationDetail,
    PluginApplicationInitializeInput,
    PluginApplicationSetupInput,
    PluginApplicationBindToolsetInput,
    PluginApplicationBindConnectorInput,
    PluginApplicationModelOption,
    PluginApplicationPreflight,
    PluginApplicationStatusSummary,
    PluginTemplateApplicationSummary,
    resolveI18nText
} from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import { OrganizationSettingsService } from '../application-setup/organization-settings.service'
import { LOADED_PLUGINS, LoadedPluginRecord, normalizePluginName } from '@xpert-ai/server-core'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    Optional
} from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { KnowledgebaseService } from '../../knowledgebase/management/knowledgebase.service'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertService } from '../../xpert/xpert.service'
import { PluginTemplateInstallCommand } from '../commands/install-template.command'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { PluginResourceInstallResult } from '../installation/plugin-resource-installer.service'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceService } from '../../xpert-workspace/workspace.service'
import { loadedApplications, ResolvedApplication } from './loaded-applications'
import { withoutApplicationScreenshots } from './plugin-application-assets'
import { applicationCard, applicationCardImages } from './application-card'
import {
    ApplicationToolsetChanges,
    PluginApplicationToolsetsService
} from '../application-toolsets/plugin-application-toolsets.service'
import { PluginApplicationConnectorsService } from '../application-connectors/plugin-application-connectors.service'
import { t } from 'i18next'
import { PluginApplicationSetupService } from '../application-setup/plugin-application-setup.service'

/** Server-authorized model option plus the persisted Knowledge model binding. */
type ResolvedModel = {
    option: PluginApplicationModelOption
    config: {
        copilotId: string
        model: string
        modelType: AiModelTypeEnum
    }
}

/**
 * Executes the generic, host-owned lifecycle for trusted plugin applications.
 *
 * Invariants:
 * - application definitions come from loaded native plugins or verified installed file packages;
 * - tenant and organization scope always come from RequestContext;
 * - one installation row is the concurrency claim for one App and scope;
 * - created resource IDs are persisted before the next initialization stage.
 */
@Injectable()
export class PluginApplicationService {
    async getDefinition(pluginName: string, appName: string, scope: PluginApplicationScope) {
        return (await this.resolveApplication(pluginName, appName, scope)).application
    }
    async existingResourcesHealthy(row: PluginApplicationInstallation) {
        return (await this.refreshHealth(row, false)).status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
    }
    @Inject(AssistantAppointmentService)
    private readonly appointments: AssistantAppointmentService

    @Inject(OrganizationSettingsService)
    private readonly organizationSettings: OrganizationSettingsService

    @Inject(ApplicationInitializationLocks)
    private readonly initializationLocks: ApplicationInitializationLocks
    @Inject(ApplicationUpdateService)
    private readonly applicationUpdates: ApplicationUpdateService

    @Inject(PluginApplicationToolsetsService)
    private readonly applicationToolsets: PluginApplicationToolsetsService

    @Optional()
    @Inject(PluginApplicationConnectorsService)
    private readonly applicationConnectors?: PluginApplicationConnectorsService

    @Inject(PluginApplicationSetupService)
    private readonly applicationSetup: PluginApplicationSetupService

    constructor(
        private readonly applicationAccess: ApplicationAccessService,
        private readonly notificationSettings: ApplicationNotificationsService,
        @InjectRepository(PluginApplicationInstallation)
        private readonly installationRepo: Repository<PluginApplicationInstallation>,
        @InjectRepository(XpertWorkspace)
        private readonly workspaceRepo: Repository<XpertWorkspace>,
        @InjectRepository(Knowledgebase)
        private readonly knowledgebaseRepo: Repository<Knowledgebase>,
        @InjectRepository(Xpert)
        private readonly xpertRepo: Repository<Xpert>,
        private readonly workspaceService: XpertWorkspaceService,
        private readonly knowledgebaseService: KnowledgebaseService,
        private readonly xpertService: XpertService,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus,
        private readonly assistantModels: ApplicationAssistantModelsService,
        @Optional()
        @Inject(LOADED_PLUGINS)
        private readonly loadedPlugins: LoadedPluginRecord[] = [],
        @Optional() private readonly assistantSuites?: PluginApplicationSuiteService
    ) {}

    /** Returns trusted presentation metadata plus scoped health and initialization preflight. */
    async getDetail(
        pluginName: string,
        appName: string,
        installationScope?: PluginApplicationScope,
        options: ApplicationInstallOptions & ApplicationReadOptions = {}
    ): Promise<PluginApplicationDetail> {
        await this.applicationAccess.assertMembership()
        const resolved = await this.resolveApplication(pluginName, appName, installationScope, !options.setup)
        return {
            ...(resolved.application.scope === 'organization' &&
            resolved.appRoles?.length &&
            applicationInitializationAccess(resolved.application) === 'allowed'
                ? await this.appointments.form(resolved, await this.findCurrentInstallation(resolved.application))
                : {}),
            canUpdate:
                !options.setup &&
                resolved.source === 'native' &&
                this.applicationUpdates &&
                applicationInitializationAccess(resolved.application) === 'allowed'
                    ? await this.applicationUpdates.canUpdate(await this.findCurrentInstallation(resolved.application))
                    : false,
            application: options.setup ? withoutApplicationScreenshots(resolved.application) : resolved.application,
            composition: applicationComposition(resolved.application),
            status: await this.getStatusForApplication(resolved.application),
            preflight: await this.getPreflightForApplication(resolved.application, undefined, options)
        }
    }

    async updateApplication(input: ApplicationUpdateInput, options: ApplicationInstallOptions = {}) {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(resolved.application)
        const identity = JSON.stringify(applicationInstallationIdentity(resolved.application))
        return this.initializationLocks.run(identity, () => this.updateApplicationLocked(input, options))
    }

    private async updateApplicationLocked(input: ApplicationUpdateInput, options: ApplicationInstallOptions) {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(resolved.application)
        const installation = await this.findCurrentInstallation(resolved.application)
        if (resolved.source !== 'native' || !installation)
            throw new BadRequestException(t('server-ai:Error.ApplicationUpdateUnavailable'))
        return this.applicationUpdates.update(
            resolved.application,
            installation,
            resolved.pluginVersion,
            input,
            async () => {
                // Keep the release active while checking health so initialization cannot race finalization.
                const refreshed = await this.findCurrentInstallation(resolved.application)
                refreshed.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
                refreshed.errorCode = null
                refreshed.errorMessage = null
                const health = await this.refreshHealth(refreshed)
                await this.installationRepo.update(
                    { id: health.id, tenantId: health.tenantId, organizationId: health.organizationId },
                    { status: health.status, errorCode: health.errorCode, errorMessage: health.errorMessage }
                )
            },
            options
        )
    }

    async updateProgress(input: ApplicationDetailQuery) {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(resolved.application)
        const installation = await this.findCurrentInstallation(resolved.application)
        if (resolved.source !== 'native' || !installation)
            throw new BadRequestException(t('server-ai:Error.ApplicationUpdateUnavailable'))
        return this.applicationUpdates.progress(installation)
    }

    /** Returns card-sized installation state for every App exposed by effective loaded plugins. */
    async getStatuses(installationScope?: PluginApplicationScope): Promise<PluginApplicationStatusSummary[]> {
        const apps = await this.getDefinitions(installationScope)
        return Promise.all(apps.map((app) => this.getStatusForApplication(app)))
    }

    /** Visible definitions only, without health checks or image resolution. */
    async getDefinitions(scope?: PluginApplicationScope) {
        await this.applicationAccess.assertMembership()
        return (await this.getApplications(scope, false)).map(({ application }) => application)
    }

    /** Returns trusted App card metadata with status for the current request scope. */
    async getCatalog(
        installationScope?: PluginApplicationScope,
        options: ApplicationReadOptions = {}
    ): Promise<PluginApplicationCatalogItem[]> {
        await this.applicationAccess.assertMembership()
        const apps = await this.getApplications(installationScope, !options.setup)
        return Promise.all(
            apps.map(async ({ application, marketplace }) => ({
                application: options.setup ? withoutApplicationScreenshots(application) : application,
                marketplace,
                status: await this.getStatusForApplication(application)
            }))
        )
    }

    async getCards(options: { withMembers?: boolean } = {}) {
        await this.applicationAccess.assertMembership()
        return Promise.all(
            (await this.getApplications(undefined, false)).map(async ({ application, marketplace, pluginVersion }) => {
                const scopes = getPluginApplicationScopes(application.config.scope)
                const effective = scopes.includes('personal')
                    ? { ...application, scope: 'personal' as const }
                    : application
                return {
                    ...applicationCard(effective, options.withMembers),
                    marketplace,
                    imageRevision: pluginVersion,
                    status: await this.getStatusForApplication(effective)
                }
            })
        )
    }

    async getCardImages(pluginName: string, appName: string) {
        await this.applicationAccess.assertMembership()
        return applicationCardImages(await this.resolveApplication(pluginName, appName))
    }

    /** Allocates only the configuration Workspace; model/toolset prerequisites belong to activation. */
    async prepare(input: PluginApplicationSetupInput) {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(resolved.application)
        return this.toStatus(await this.applicationSetup.prepare(resolved))
    }

    async bindToolset(input: PluginApplicationBindToolsetInput) {
        const { application } = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(application)
        return this.toStatus(
            await this.applicationSetup.bind(application, { key: input.key, toolsetId: input.toolsetId })
        )
    }

    async bindConnector(input: PluginApplicationBindConnectorInput) {
        const { application } = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(application)
        return this.toStatus(
            await this.applicationSetup.bindConnector(application, { key: input.key, bindingId: input.bindingId })
        )
    }

    async discardConfiguration(input: PluginApplicationSetupInput) {
        const { application } = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(application)
        await this.applicationSetup.discard(application)
        return this.getStatusForApplication(application)
    }

    /**
     * Initializes or repairs an application in the current organization.
     * A healthy existing installation is returned before model validation so
     * an idempotent retry does not depend on models that may later be disabled.
     */
    async initialize(
        input: PluginApplicationInitializeInput,
        options: ApplicationInstallOptions = {}
    ): Promise<PluginApplicationStatusSummary> {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        await this.applicationAccess.assertCanInitialize(resolved.application)
        const identity = JSON.stringify(applicationInstallationIdentity(resolved.application))
        return this.initializationLocks.run(identity, () => this.initializeLocked(input, options))
    }

    private async initializeLocked(
        input: PluginApplicationInitializeInput,
        options: ApplicationInstallOptions
    ): Promise<PluginApplicationStatusSummary> {
        const resolved = await this.resolveApplication(input.pluginName, input.appName, input.installationScope)
        const application = resolved.application
        const operationId = input.operationId?.trim()
        if (!operationId) {
            throw new BadRequestException('operationId is required')
        }

        await this.applicationAccess.assertCanInitialize(application)

        const existing = await this.findCurrentInstallation(application)
        checkAssignmentInput(
            resolved,
            input.roleAssignments,
            existing?.status !== PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
        )
        const notifications = input.notifications
            ? await this.notificationSettings.validate(application, input.notifications)
            : undefined
        if (existing?.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) {
            const healthy = await this.refreshHealth(existing)
            if (healthy.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) {
                if (input.roleAssignments) await this.appointments.save(resolved, healthy, input.roleAssignments)
                if (notifications) await this.notificationSettings.save(application, notifications)
                return this.toStatus(healthy)
            }
        }

        checkAssignmentInput(resolved, input.roleAssignments, true)
        const preflight = await this.getPreflightForApplication(application, existing, options)
        if (!preflight.supported) {
            throw new BadRequestException(preflight.reason ?? 'scope_not_supported')
        }
        if (!preflight.canInitialize) {
            if (preflight.reason === 'primary_model_required') {
                throw new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
            }
            if (preflight.reason === 'speech_to_text_model_required') {
                throw new BadRequestException(t('server-ai:Error.ApplicationSpeechModelRequired'))
            }
            if (preflight.reason === 'toolset_provider_required') {
                throw new BadRequestException(
                    t('server-ai:Error.ApplicationToolsetProviderRequired', {
                        defaultValue: 'Install the required tool provider plugins before enabling the application.'
                    })
                )
            }
            if (preflight.reason === 'toolset_configuration_required') {
                throw new BadRequestException(
                    t('server-ai:Error.ApplicationToolsetConfigurationRequired', {
                        defaultValue: 'Configure the required toolsets before enabling the application.'
                    })
                )
            }
            if (preflight.reason === 'connector_provider_required')
                throw new BadRequestException(t('server-ai:Error.ApplicationConnectorProviderRequired'))
            if (preflight.reason === 'connector_configuration_required')
                throw new BadRequestException(t('server-ai:Error.ApplicationConnectorConfigurationRequired'))
            if (preflight.reason === 'role_required') {
                throw new ForbiddenException(preflight.reason)
            }
            throw new BadRequestException(preflight.reason ?? 'application_preflight_failed')
        }

        const requirements = application.config.modelRequirements ?? {}
        assertRoleBinding(input.primaryModelRole, options.primaryModel)
        if (input.primaryModelRole && (input.primaryModelId || !preflight.modelRequirements.primary))
            throw new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
        const primaryModel =
            options.primaryModel ??
            (preflight.modelRequirements.primary
                ? await this.resolvePrimaryModel(input.primaryModelId, preflight.primaryModels, input.primaryModelRole)
                : undefined)
        if (
            primaryModel &&
            preflight.modelRequirements.primary &&
            !preflight.primaryModels.some(
                (option) => option.copilotId === primaryModel.copilotId && option.model === primaryModel.model
            )
        )
            throw new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
        // Omitting the ID means the server selected a default. An explicit ID (even today's default) stays fixed.
        const primaryRole =
            input.primaryModelRole ??
            (primaryModel && !input.primaryModelId && !options.primaryModel ? DefaultModelRole.Primary : undefined)
        const installOptions = primaryModel ? { ...options, primaryModel } : options
        const embeddingModel = requirements.embedding
            ? await this.resolveRequiredModel(
                  input.embeddingModelId,
                  AiModelTypeEnum.TEXT_EMBEDDING,
                  undefined,
                  preflight.defaultEmbeddingModelId
              )
            : null
        const visionModel = requirements.vision
            ? await this.resolveRequiredModel(
                  input.visionModelId,
                  AiModelTypeEnum.LLM,
                  ModelFeature.VISION,
                  preflight.defaultVisionModelId
              )
            : null
        const speechToTextModel = requirements.speechToText
            ? await this.resolveRequiredModel(input.speechToTextModelId, AiModelTypeEnum.SPEECH2TEXT)
            : null
        if (application.config.assistantSuite) {
            if (!this.assistantSuites) throw new BadRequestException('application_suite_runtime_unavailable')
            await this.assistantSuites.validate(application)
        }
        const settings =
            application.config.organizationSetup?.length || input.organizationSettings
                ? await this.organizationSettings.validate(application, input.organizationSettings)
                : undefined
        const preparedToolsets = await this.applicationToolsets.prepare(application, input.toolsets, existing, options)
        const claim = await claimApplicationInstallation(this.installationRepo, resolved, operationId, true)
        const installation = claim.installation

        if (installation.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) {
            if (!installation.templateVersion && resolved.templateVersion) {
                installation.templateVersion = resolved.templateVersion
                await this.installationRepo.save(installation)
            }
            const healthy = await this.refreshHealth(installation)
            if (input.roleAssignments && healthy.status === PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) {
                await this.appointments.save(resolved, healthy, input.roleAssignments)
            }
            return this.toStatus(healthy)
        }
        if (!claim.claimed) {
            return this.toStatus(installation)
        }

        let createdWorkspaceId: string | null = null
        const createdKnowledgebaseIds: string[] = []
        const toolsetChanges: ApplicationToolsetChanges = { created: [], restored: [] }
        let createdXpertId: string | null = null
        let suiteProvisioningStarted = false
        /** Preserve pre-existing repair state; rollback must remove only resources created by this attempt. */
        const previousResourceState = {
            workspaceId: installation.workspaceId,
            knowledgebaseIds: installation.knowledgebaseIds
                ? [...installation.knowledgebaseIds]
                : installation.knowledgebaseIds,
            xpertId: installation.xpertId,
            resourceRefs: installation.resourceRefs ? { ...installation.resourceRefs } : installation.resourceRefs
        }
        try {
            if (notifications) {
                await this.notificationSettings.save(application, notifications)
                installation.notifications = { ...notifications, revision: notifications.revision + 1 }
            }
            const workspace = await this.assistantModels.existingWorkspace(installation)
            const ensuredWorkspace =
                workspace ??
                (await this.workspaceService.create({
                    name: this.localized(
                        application.config.workspace.name,
                        `${this.localized(application.displayName, 'Application')} Workspace`
                    ),
                    description: this.localized(application.config.workspace.description, ''),
                    status: 'active',
                    ownerId: RequestContext.currentUserId(),
                    settings: {
                        // Workspace maintenance requires explicit membership; runtime access uses Assistant grants.
                        access: { visibility: 'private' },
                        system: {
                            kind: 'plugin-app',
                            pluginName: application.pluginName,
                            appName: application.appName,
                            applicationInstallationId: installation.id
                        }
                    }
                }))
            const workspaceId = this.requireResourceId(ensuredWorkspace.id, 'workspace')
            if (!workspace) {
                createdWorkspaceId = workspaceId
            }
            installation.workspaceId = workspaceId
            await this.installationRepo.save(installation)
            await this.applicationToolsets.ensure(preparedToolsets, installation, toolsetChanges, options)
            await this.applicationConnectors?.syncManagedReferences(application, installation)

            const knowledgebases: Knowledgebase[] = []
            const knowledgebaseIds = [...(installation.knowledgebaseIds ?? [])]
            for (const [index, knowledgebaseConfig] of (application.config.knowledgebases ?? []).entries()) {
                const sharedId = options.knowledgebaseBindings?.get(knowledgebaseConfig.key)
                const resourceId = sharedId ?? knowledgebaseIds[index]
                let knowledgebase = resourceId
                    ? await this.knowledgebaseRepo.findOne({
                          where: {
                              id: resourceId,
                              ...(!sharedId ? { workspaceId } : {}),
                              tenantId: installation.tenantId,
                              organizationId: installation.organizationId
                          }
                      })
                    : null
                if (sharedId) {
                    if (
                        !knowledgebase ||
                        !application.config.resources?.knowledgebases?.imports?.includes(knowledgebaseConfig.key)
                    )
                        throw new BadRequestException('application_resource_binding_unavailable')
                    installation.resourceRefs = {
                        ...installation.resourceRefs,
                        [`shared:knowledgebase:${knowledgebaseConfig.key}`]: sharedId
                    }
                }
                if (!knowledgebase) {
                    knowledgebase = await this.knowledgebaseService.create({
                        name: await this.uniqueKnowledgebaseName(
                            this.localized(knowledgebaseConfig.name, 'Application Knowledge'),
                            installation.id
                        ),
                        description: this.localized(knowledgebaseConfig.description, ''),
                        workspaceId,
                        type: KnowledgebaseTypeEnum.Standard,
                        permission:
                            installation.declaredScope === 'personal' || knowledgebaseConfig.permission === 'private'
                                ? KnowledgebasePermission.Private
                                : KnowledgebasePermission.Organization,
                        applicationTags: knowledgebaseConfig.applicationTags ?? [],
                        ...(embeddingModel ? { copilotModel: embeddingModel.config } : {}),
                        ...(visionModel ? { visionModel: visionModel.config } : {}),
                        graphRag: knowledgebaseConfig.graphRag ?? { enabled: false },
                        ...(!knowledgebaseConfig.graphRag?.enabled
                            ? { graphStatus: KnowledgeGraphStatus.DISABLED }
                            : {})
                    })
                    createdKnowledgebaseIds.push(this.requireResourceId(knowledgebase.id, 'knowledgebase'))
                }
                knowledgebases.push(knowledgebase)
                /** Retain unvisited IDs while saving progress so interrupted repairs can reuse them. */
                knowledgebaseIds[index] = knowledgebase.id
                installation.knowledgebaseIds = [...knowledgebaseIds]
                await this.installationRepo.save(installation)
            }
            installation.knowledgebaseIds = knowledgebases.map(({ id }) => id)

            /** Repair missing resources without duplicating a healthy Assistant from the previous attempt. */
            const existingXpert = await this.assistantModels.existingSingle(installation)
            let xpertId = existingXpert?.id
            let xpertSlug = existingXpert?.slug ?? null
            if (application.config.assistantSuite) {
                suiteProvisioningStarted = true
                const suite = await this.assistantSuites.ensure(application, installation, workspaceId, installOptions)
                xpertId = suite.id
                xpertSlug = suite.slug ?? null
            } else if (!xpertId) {
                const assistantName = await this.uniqueAssistantName(application.appName, installation.organizationId)
                const result = await this.commandBus.execute<PluginTemplateInstallCommand, PluginResourceInstallResult>(
                    new PluginTemplateInstallCommand(
                        resolved.templateId,
                        workspaceId,
                        this.requestLanguage(),
                        {
                            name: assistantName,
                            title: this.localized(application.displayName, 'Application'),
                            ...(primaryRole
                                ? { defaultModelRole: primaryRole }
                                : primaryModel
                                  ? { copilotModel: primaryModel }
                                  : {}),
                            ...(options.visionModel ? { visionModel: options.visionModel } : {}),
                            ...(speechToTextModel ? { speechToTextModel: speechToTextModel.config } : {})
                        },
                        true
                    )
                )
                if (!result?.xpert?.id) {
                    throw new Error('App Assistant template installation returned no Xpert')
                }
                xpertId = result.xpert.id
                xpertSlug = result.xpert.slug ?? null
                createdXpertId = xpertId
            }

            if (existingXpert && speechToTextModel && !hasApplicationSpeechModel(existingXpert)) {
                await this.commandBus.execute(XpertPublishCommand.repairSpeechModel(xpertId, speechToTextModel.config))
            }
            installation.xpertId = xpertId
            if (settings) installation.organizationSettings = settings
            installation.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
            installation.errorCode = null
            installation.errorMessage = null
            installation.resourceRefs = {
                ...installation.resourceRefs,
                workspace: workspaceId,
                assistant: xpertId,
                ...Object.fromEntries(
                    (application.config.knowledgebases ?? []).flatMap((config, index) =>
                        knowledgebases[index]?.id ? [[`knowledgebase:${config.key}`, knowledgebases[index].id]] : []
                    )
                )
            }
            if (input.roleAssignments) await this.appointments.save(resolved, installation, input.roleAssignments, true)
            else await this.installationRepo.save(installation)
            return this.toStatus(installation, xpertSlug)
        } catch (error) {
            // A suite can already have published callers. Retain owned dependencies and
            // per-role receipts so retries cannot duplicate or orphan part of its graph.
            if (!suiteProvisioningStarted) {
                await this.applicationToolsets.rollback(toolsetChanges, installation).catch(() => undefined)
                await this.compensate(createdWorkspaceId, createdKnowledgebaseIds, createdXpertId)
                installation.workspaceId = previousResourceState.workspaceId
                installation.knowledgebaseIds = previousResourceState.knowledgebaseIds
                installation.xpertId = previousResourceState.xpertId
                installation.resourceRefs = previousResourceState.resourceRefs
            }
            installation.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.FAILED
            installation.errorCode = 'initialization_failed'
            installation.errorMessage = getErrorMessage(error)
            await this.installationRepo.save(installation)
            throw error
        }
    }

    /** Resolves an App from the authorized native registry or installed file-package catalog. */
    private async resolveApplication(
        pluginNameInput: string,
        appNameInput: string,
        installationScope?: PluginApplicationScope,
        resolveImages = true
    ): Promise<ResolvedApplication> {
        const pluginName = normalizePluginName(pluginNameInput)
        const appName = appNameInput?.trim()
        const [resolved] = await this.getApplications(installationScope, resolveImages, {
            pluginName,
            appName
        })
        if (!resolved) {
            throw new NotFoundException(t('server-ai:Error.ApplicationDefinitionNotFound'))
        }
        return resolved
    }

    private async getApplications(
        scope?: PluginApplicationScope,
        resolveImages = true,
        target?: { pluginName: string; appName: string }
    ): Promise<ResolvedApplication[]> {
        const native = loadedApplications(effectiveLoadedPlugins(this.loadedPlugins), scope, resolveImages, target)
        if (target && !target.pluginName.startsWith('agent-plugin/')) return native
        const portable = await this.queryBus.execute<ListAgentPluginApplicationsQuery, ResolvedApplication[]>(
            new ListAgentPluginApplicationsQuery(scope, resolveImages, target)
        )
        return [...native, ...portable]
    }

    /** Computes role, scope, and organization-visible model prerequisites. */
    private async getPreflightForApplication(
        application: PluginTemplateApplicationSummary,
        existingInstallation?: PluginApplicationInstallation | null,
        options: ApplicationInstallOptions = {}
    ): Promise<PluginApplicationPreflight> {
        const modelRequirements = { ...application.config.modelRequirements }
        const access = applicationInitializationAccess(application)
        const supported = access !== 'unsupported'
        let reason: PluginApplicationPreflight['reason']
        if (!supported) reason = 'scope_not_supported'
        else if (access === 'organization_required') reason = 'organization_scope_required'
        else if (access === 'role_required') reason = 'role_required'

        /** Do not enumerate organization model IDs for callers who cannot initialize the App. */
        if (reason) {
            return {
                supported,
                scope: application.scope,
                canInitialize: false,
                reason,
                primaryModels: [],
                embeddingModels: [],
                visionModels: [],
                speechToTextModels: [],
                defaultPrimaryModelId: null,
                defaultEmbeddingModelId: null,
                defaultVisionModelId: null,
                primaryModelAvailable: !modelRequirements.primary,
                modelRequirements
            }
        }

        const installation =
            existingInstallation === undefined ? await this.findCurrentInstallation(application) : existingInstallation
        const primary = await this.assistantModels.preflight(application, installation)
        modelRequirements.primary = primary.required
        const primaryModels = primary.models
        const [embeddingModels, visionModels, speechToTextModels] = await Promise.all([
            modelRequirements.embedding ? this.modelOptions(AiModelTypeEnum.TEXT_EMBEDDING) : Promise.resolve([]),
            modelRequirements.vision
                ? this.modelOptions(AiModelTypeEnum.LLM, ModelFeature.VISION)
                : Promise.resolve([]),
            modelRequirements.speechToText ? this.modelOptions(AiModelTypeEnum.SPEECH2TEXT) : Promise.resolve([])
        ])
        const primaryModelAvailable = !modelRequirements.primary || primaryModels.length > 0
        const [defaultPrimaryModel, defaultEmbeddingModel, defaultVisionModel] = await Promise.all([
            modelRequirements.primary
                ? applicationDefaultModel(this.queryBus, DefaultModelRole.Primary, primaryModels)
                : Promise.resolve(null),
            modelRequirements.embedding
                ? applicationDefaultModel(this.queryBus, DefaultModelRole.Embedding, embeddingModels)
                : Promise.resolve(null),
            modelRequirements.vision
                ? applicationDefaultModel(this.queryBus, DefaultModelRole.Primary, visionModels)
                : Promise.resolve(null)
        ])
        if (modelRequirements.primary && !primaryModelAvailable) reason = 'primary_model_required'
        else if (modelRequirements.embedding && !embeddingModels.length) reason = 'embedding_model_required'
        else if (modelRequirements.vision && !visionModels.length) reason = 'vision_model_required'
        if (!reason && modelRequirements.speechToText && !speechToTextModels.length)
            reason = 'speech_to_text_model_required'
        const toolsetRequirements = await this.applicationToolsets.preflight(application, installation, options)
        if (!reason && toolsetRequirements.some((item) => !item.providerAvailable)) reason = 'toolset_provider_required'
        else if (
            !reason &&
            toolsetRequirements.some((item) =>
                item.configuredToolsetId
                    ? !item.options.some((option) => option.id === item.configuredToolsetId)
                    : !item.options.length
            )
        )
            reason = 'toolset_configuration_required'
        const connectorRequirements = (await this.applicationConnectors?.preflight(application, installation)) ?? []
        if (!reason && connectorRequirements.some((item) => !item.optional && !item.providerAvailable))
            reason = 'connector_provider_required'
        else if (!reason && connectorRequirements.some((item) => !item.optional && item.status !== 'active'))
            reason = 'connector_configuration_required'
        return {
            supported,
            scope: application.scope,
            canInitialize: !reason,
            ...(reason ? { reason } : {}),
            primaryModels,
            embeddingModels,
            visionModels,
            speechToTextModels,
            defaultPrimaryModelId: defaultPrimaryModel?.option.id ?? null,
            defaultEmbeddingModelId: defaultEmbeddingModel?.option.id ?? null,
            defaultVisionModelId: defaultVisionModel?.option.id ?? null,
            primaryModelAvailable,
            toolsetRequirements,
            ...(connectorRequirements.length ? { connectorRequirements } : {}),
            modelRequirements
        }
    }

    private async getStatusForApplication(
        application: PluginTemplateApplicationSummary
    ): Promise<PluginApplicationStatusSummary> {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (
            !tenantId ||
            !organizationId ||
            applicationInitializationAccess(application) === 'unsupported' ||
            (application.scope === 'personal' && !RequestContext.currentUserId())
        ) {
            return {
                appId: application.id,
                installationScope: application.scope,
                status: 'not_installed',
                initializationAccess: applicationInitializationAccess(application)
            }
        }
        const installation = await this.findCurrentInstallation(application)
        return installation
            ? this.toStatus(await this.refreshHealth(installation, true, application))
            : {
                  appId: application.id,
                  installationScope: application.scope,
                  status: 'not_installed',
                  initializationAccess: applicationInitializationAccess(application)
              }
    }

    /**
     * Verifies every managed resource using persisted scoped IDs.
     * Missing plugin definitions or resources transition a ready installation
     * to `degraded`; health checks never rediscover resources by name.
     */
    private async refreshHealth(
        installation: PluginApplicationInstallation,
        persist = true,
        definition?: PluginTemplateApplicationSummary
    ): Promise<PluginApplicationInstallation> {
        if (installation.status !== PLUGIN_APPLICATION_INSTALLATION_STATUS.READY) return installation
        const { pluginName, appName, declaredScope } = installation
        let expectedKnowledgebaseCount: number
        try {
            expectedKnowledgebaseCount =
                (definition ?? (await this.getDefinition(pluginName, appName, declaredScope))).config.knowledgebases
                    ?.length ?? 0
        } catch {
            installation.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED
            installation.errorCode = 'application_definition_missing'
            installation.errorMessage = 'The trusted plugin App definition is no longer available.'
            return persist ? this.saveHealth(installation) : installation
        }
        const [workspaceExists, xpertExists, knowledgebaseExists] = await Promise.all([
            installation.workspaceId
                ? this.workspaceRepo.exists({
                      where: {
                          id: installation.workspaceId,
                          tenantId: installation.tenantId,
                          organizationId: installation.organizationId,
                          ...(installation.declaredScope === 'personal' ? { ownerId: installation.ownerUserId } : {})
                      }
                  })
                : Promise.resolve(false),
            installation.xpertId
                ? this.xpertRepo.exists({
                      where: {
                          id: installation.xpertId,
                          latest: true,
                          tenantId: installation.tenantId,
                          organizationId: installation.organizationId,
                          workspaceId: installation.workspaceId
                      }
                  })
                : Promise.resolve(false),
            expectedKnowledgebaseCount === 0
                ? Promise.resolve(true)
                : Promise.all(
                      (installation.knowledgebaseIds ?? []).map((id) =>
                          this.knowledgebaseRepo.exists({
                              where: {
                                  id,
                                  tenantId: installation.tenantId,
                                  organizationId: installation.organizationId,
                                  ...(Object.entries(installation.resourceRefs ?? {}).some(
                                      ([key, value]) => key.startsWith('shared:knowledgebase:') && value === id
                                  )
                                      ? {}
                                      : { workspaceId: installation.workspaceId })
                              }
                          })
                      )
                  ).then(
                      (results) => results.length === expectedKnowledgebaseCount && results.every((exists) => exists)
                  )
        ])
        const application = definition ?? (await this.getDefinition(pluginName, appName, declaredScope))
        const suiteHealthy =
            !application.config.assistantSuite ||
            (this.assistantSuites && (await this.assistantSuites.healthy(application, installation)))
        const toolsetsHealthy = await this.applicationToolsets.healthy(installation)
        if (!workspaceExists || !xpertExists || !knowledgebaseExists || !suiteHealthy || !toolsetsHealthy) {
            installation.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED
            installation.errorCode = 'resource_missing'
            installation.errorMessage = 'One or more initialized App resources are missing.'
            return persist ? this.saveHealth(installation) : installation
        }
        if (application.config.modelRequirements?.speechToText) {
            const assistant = await this.xpertRepo.findOne({
                where: {
                    id: installation.xpertId,
                    tenantId: installation.tenantId,
                    organizationId: installation.organizationId
                }
            })
            if (!hasApplicationSpeechModel(assistant)) {
                installation.status = PLUGIN_APPLICATION_INSTALLATION_STATUS.DEGRADED
                installation.errorCode = 'speech_to_text_model_missing'
                installation.errorMessage = t('server-ai:Error.ApplicationSpeechModelRequired')
                return persist ? this.saveHealth(installation) : installation
            }
        }
        return installation
    }

    private async saveHealth(installation: PluginApplicationInstallation) {
        // Health reads must never overwrite a newer release checkpoint.
        await this.installationRepo.update(
            {
                id: installation.id,
                tenantId: installation.tenantId,
                organizationId: installation.organizationId,
                status: PLUGIN_APPLICATION_INSTALLATION_STATUS.READY
            },
            {
                status: installation.status,
                errorCode: installation.errorCode,
                errorMessage: installation.errorMessage
            }
        )
        return installation
    }

    private toStatus(installation: IPluginApplicationInstallation, resolvedSlug?: string | null) {
        return applicationStatus(this.xpertRepo, installation, resolvedSlug)
    }

    private async modelOptions(
        modelType: AiModelTypeEnum,
        requiredFeature?: ModelFeature
    ): Promise<PluginApplicationModelOption[]> {
        return applicationModelOptions(this.queryBus, modelType, requiredFeature)
    }

    private async resolveRequiredModel(
        id: string | undefined,
        modelType: AiModelTypeEnum,
        requiredFeature?: ModelFeature,
        defaultModelId?: string | null
    ): Promise<ResolvedModel> {
        const resolvedId = id?.trim() || defaultModelId?.trim()
        const option = resolvedId
            ? (await this.modelOptions(modelType, requiredFeature)).find((item) => item.id === resolvedId)
            : null
        if (!option) {
            if (modelType === AiModelTypeEnum.SPEECH2TEXT)
                throw new BadRequestException(t('server-ai:Error.ApplicationSpeechModelRequired'))
            throw new BadRequestException(requiredFeature ? 'invalid_vision_model' : 'invalid_embedding_model')
        }
        return {
            option,
            config: { copilotId: option.copilotId, model: option.model, modelType }
        }
    }

    private async resolvePrimaryModel(
        id: string | undefined,
        options: PluginApplicationModelOption[],
        role: DefaultModelRole = DefaultModelRole.Primary
    ) {
        const defaultModel = await applicationDefaultModel(this.queryBus, role, options)
        const option = id === undefined ? defaultModel?.option : options.find((item) => item.id === id)
        if (!option) throw new BadRequestException(t('server-ai:Error.ApplicationPrimaryModelRequired'))
        return defaultModel?.option.id === option.id
            ? defaultModel.config
            : { copilotId: option.copilotId, model: option.model, modelType: option.modelType }
    }

    private localized(value: unknown, fallback: string) {
        return resolveI18nText(value, RequestContext.getLanguageCode()) ?? fallback
    }

    private requireResourceId(id: string | undefined, resource: string): string {
        if (!id) {
            throw new Error(`Created ${resource} did not return an id`)
        }
        return id
    }

    private requestLanguage(): LanguagesEnum {
        const language = RequestContext.getLanguageCode()
        return language?.toLowerCase().startsWith('zh') ? LanguagesEnum.SimplifiedChinese : LanguagesEnum.English
    }

    private async uniqueKnowledgebaseName(baseName: string, installationId: string) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const existing = await this.knowledgebaseRepo.findOne({ where: { tenantId, organizationId, name: baseName } })
        return existing ? `${baseName} (${installationId})` : baseName
    }

    private async uniqueAssistantName(appName: string, organizationId?: string | null) {
        const normalizedAppName = appName
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-')
            .replace(/^-+|-+$/g, '')
        const organizationSuffix = organizationId?.replace(/-/g, '').slice(0, 8) ?? 'organization'
        const baseName = `${normalizedAppName || 'app'}-studio-${organizationSuffix}`
        if (await this.xpertService.validateName(baseName)) {
            return baseName
        }
        for (let suffix = 2; suffix <= 100; suffix++) {
            const candidate = `${baseName}-${suffix}`
            if (await this.xpertService.validateName(candidate)) {
                return candidate
            }
        }
        throw new ConflictException('application_assistant_name_conflict')
    }

    /**
     * Best-effort rollback for resources created by the current attempt only.
     * Deleting a newly created workspace normally cascades to its Knowledge
     * bases; if that delete fails, each created Knowledge base is retried.
     */
    private async compensate(workspaceId: string | null, knowledgebaseIds: string[], xpertId: string | null) {
        if (xpertId) {
            await this.xpertService.delete(xpertId).catch(() => undefined)
        }
        if (workspaceId) {
            const workspaceDeleted = await this.workspaceService
                .delete(workspaceId)
                .then(() => true)
                .catch(() => false)
            if (workspaceDeleted) {
                return
            }
        }
        for (const knowledgebaseId of knowledgebaseIds) {
            await this.knowledgebaseService.delete(knowledgebaseId).catch(() => undefined)
        }
    }

    /** Finds the one installation bound to the current tenant and organization. */
    private async findCurrentInstallation(
        application: Pick<PluginTemplateApplicationSummary, 'pluginName' | 'appName' | 'scope'>
    ): Promise<PluginApplicationInstallation | null> {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (!tenantId || !organizationId) {
            return null
        }
        return this.installationRepo.findOne({
            where: applicationInstallationIdentity(application)
        })
    }
}
