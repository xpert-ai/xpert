import type { ProjectPluginRead } from '../../agent-plugin/catalog/project-plugin-read'
import { AIPermissionsEnum, resolveI18nText, type I18nText } from '@xpert-ai/contracts'
// Invariants: classification is immutable during reconciliation. Plugin providers
// verify persisted business links; display snapshots never authorize app execution.
import { projectApplicationDefinitions } from './project-type-metadata'
import {
    getPluginApplicationScopes,
    GENERAL_PROJECT_TYPE,
    projectTaskConfigurationSchema,
    SPACE_PROJECT_TYPE,
    IXpert,
    XpertProjectClassification,
    XpertProjectEntry,
    XpertProjectViewSelection,
    XpertProjectTypeRef,
    XpertProjectTypeSummary
} from '@xpert-ai/contracts'
import {
    RequestContext,
    ProjectTypeProviderRegistry,
    type ProjectTypeContext,
    type ConversationProjectCreation,
    type IProjectTypeProvider
} from '@xpert-ai/plugin-sdk'
import { LOADED_PLUGINS, LoadedPluginRecord, normalizePluginName } from '@xpert-ai/server-core'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Inject,
    Injectable,
    NotFoundException,
    Optional
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { ListAssistantAppointmentsQuery, type EffectiveAppointment } from '../../assistant-appointment/queries/index'
import {
    isWorkspaceManagementProjectType,
    WORKSPACE_MANAGEMENT_PROJECT_TYPE
} from '../../xpert-workspace/workspace-management-project-type'
import { projectExternalAssistantIds } from './project-initial-assistants'
import { assistantRows } from '../../assistant-appointment/assistant-appointment-policy'
import { loadedApplications } from '../../plugin-resource/application/loaded-applications'
import { installationBoundary } from '../../plugin-resource/application/application-scope'
import { applicationAssistantWorkspace } from '../../plugin-resource/application/application-assistant-workspace'
import { effectiveLoadedPlugins } from '../../plugin-resource/catalog/effective-loaded-plugins'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectAccessService } from './project-access.service'
import { parseResourceCard } from '@xpert-ai/contracts'
import { pipelineEntryFocus } from '../pipeline/queries/pipeline-entry-focus'
import { QueryBus } from '@nestjs/cqrs'
import { ListAgentPluginProjectTypesQuery, type InstalledProjectType } from '../../agent-plugin/projects/queries/index'
import { ProjectPipelineBindingEntity, ProjectPipelineDefinitionEntity } from '../pipeline/persistence/pipeline.entity'

type EntryFocus = { projectId?: string; xpertId?: string; pipelineNodeId?: string }
type OtherAssistant = { kind: 'other-assistant' }
type RegisteredType = XpertProjectTypeSummary & {
    pluginName?: string
    appName?: string
    scopeKey?: string
    setupDirectory?: import('@xpert-ai/contracts').ProjectPipelineDirectory
}

// Catalogs and snapshots outlive a single request. Let each client choose its display language.
function projectTypeTitle(title: I18nText, key: string): I18nText {
    if (typeof title === 'string') return title.trim() || key
    return Object.values(title).some((text) => text?.trim()) ? title : key
}

@Injectable()
export class XpertProjectTypeService {
    constructor(
        private readonly providers: ProjectTypeProviderRegistry,
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>,
        private readonly access: XpertProjectAccessService,
        private readonly xperts: PublishedXpertAccessService,
        @Optional() @Inject(LOADED_PLUGINS) private readonly plugins: LoadedPluginRecord[] = [],
        @Optional() private readonly queryBus?: QueryBus,
        @Optional()
        @InjectRepository(ProjectPipelineBindingEntity)
        private readonly pipelineBindings?: Repository<ProjectPipelineBindingEntity>,
        @Optional()
        @InjectRepository(ProjectPipelineDefinitionEntity)
        private readonly pipelineDefinitions?: Repository<ProjectPipelineDefinitionEntity>
    ) {}

    /** Resolve types from effective loaded plugins, retaining provenance for provider validation. */
    async catalog(read?: ProjectPluginRead): Promise<RegisteredType[]> {
        const result: RegisteredType[] = [
            {
                ...GENERAL_PROJECT_TYPE,
                applicationTitle: { en_US: 'Platform', zh_Hans: '平台' },
                title: { en_US: 'General project', zh_Hans: '通用项目' },
                configuration: { schema: projectTaskConfigurationSchema() },
                binding: { kind: 'project' },
                available: true
            },
            {
                ...SPACE_PROJECT_TYPE,
                applicationTitle: { en_US: 'Platform', zh_Hans: '平台' },
                title: { en_US: 'Writing space', zh_Hans: '协作空间' },
                configuration: { schema: projectTaskConfigurationSchema() },
                binding: { kind: 'project' },
                available: true
            },
            {
                ...WORKSPACE_MANAGEMENT_PROJECT_TYPE,
                applicationTitle: { en_US: 'Platform', zh_Hans: '平台' },
                title: { en_US: 'Workspace management', zh_Hans: '工作区管理' },
                configuration: { schema: projectTaskConfigurationSchema() },
                binding: { kind: 'project' },
                available: true
            }
        ]
        const identities = new Set<string>()
        for (const plugin of effectiveLoadedPlugins(this.plugins)) {
            const meta = plugin.instance?.meta
            const pluginName = normalizePluginName(plugin.packageName ?? plugin.name ?? meta?.name ?? '')
            for (const app of projectApplicationDefinitions(meta?.targetAppMeta)) {
                for (const definition of app.projectTypes ?? []) {
                    if (
                        !/^[a-z][a-z0-9_-]{0,99}$/.test(definition.key) ||
                        !['project', 'entity'].includes(definition.binding?.kind) ||
                        (definition.binding.kind === 'entity' && !definition.binding.providerKey?.trim())
                    ) {
                        throw new BadRequestException(t('server-ai:Error.ProjectTypeInvalid'))
                    }
                    const applicationKey = `${pluginName}:${app.name}`
                    const identity = `${applicationKey}\0${definition.key}`
                    if (identities.has(identity)) throw new ConflictException(t('server-ai:Error.ProjectTypeDuplicate'))
                    identities.add(identity)
                    result.push({
                        applicationKey,
                        projectTypeKey: definition.key,
                        applicationTitle: app.displayName ?? app.name,
                        title: projectTypeTitle(definition.title, definition.key),
                        icon: definition.icon,
                        binding: definition.binding,
                        taskConcurrency: definition.taskConcurrency,
                        configuration: definition.configuration,
                        available: true,
                        pluginName,
                        appName: app.name,
                        ...(app.setupDirectory ? { setupDirectory: app.setupDirectory } : {}),
                        scopeKey: plugin.scopeKey ?? plugin.organizationId
                    })
                }
            }
        }
        const types = this.queryBus
            ? await this.queryBus.execute<ListAgentPluginProjectTypesQuery, InstalledProjectType[]>(
                  new ListAgentPluginProjectTypesQuery(read)
              )
            : []
        for (const type of types)
            result.push({ ...type, configuration: { schema: projectTaskConfigurationSchema() }, available: true })
        return result
    }

    /** Expose public type metadata and the accessible Assistant's validated default type. */
    async list(xpertId?: string) {
        const xpert = xpertId ? await this.xperts.getAccessiblePublishedXpert(xpertId) : null
        const defaultProjectType = xpert?.options?.workspaceScope?.projectType
        // An unavailable App must not silently fall back to creating a generic Project.
        let catalog = await this.catalog()
        if (
            defaultProjectType &&
            !catalog.some(
                (type) =>
                    type.applicationKey === defaultProjectType.applicationKey &&
                    type.projectTypeKey === defaultProjectType.projectTypeKey
            )
        )
            throw new NotFoundException(t('server-ai:Error.ProjectTypeUnavailable'))
        if (!RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)) {
            const assistants = xpert ? [xpert] : await this.xperts.findAccessiblePublishedXperts()
            const types = assistants.flatMap((assistant) => {
                const ref = assistant.options?.workspaceScope?.projectType
                return ref ? [`${ref.applicationKey}:${ref.projectTypeKey}`] : []
            })
            catalog = catalog.filter((type) => types.includes(`${type.applicationKey}:${type.projectTypeKey}`))
        }
        catalog = catalog.filter(
            (type) =>
                type.applicationKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey ||
                type.projectTypeKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
        )
        return {
            items: catalog.map(({ pluginName, appName, scopeKey, setupDirectory, ...type }) => ({
                ...type,
                ...(pluginName &&
                appName &&
                type.binding.kind === 'project' &&
                type.applicationKey === defaultProjectType?.applicationKey &&
                type.projectTypeKey === defaultProjectType.projectTypeKey
                    ? { creation: 'application' as const }
                    : {})
            })),
            defaultProjectType
        }
    }

    /** Resolve stable keys against live registrations; snapshots cannot restore an unavailable type. */
    async resolve(ref: XpertProjectTypeRef, read?: ProjectPluginRead): Promise<RegisteredType> {
        if (typeof ref?.applicationKey !== 'string' || typeof ref?.projectTypeKey !== 'string') {
            throw new BadRequestException(t('server-ai:Error.ProjectTypeInvalid'))
        }
        const type = (await this.catalog(read)).find(
            (item) => item.applicationKey === ref.applicationKey && item.projectTypeKey === ref.projectTypeKey
        )
        if (!type) throw new NotFoundException(t('server-ai:Error.ProjectTypeUnavailable'))
        return type
    }

    /** Reject providers whose registered plugin or scope differs from the type declaration. */
    private provider(type: RegisteredType): IProjectTypeProvider {
        if (type.binding.kind !== 'entity') throw new BadRequestException(t('server-ai:Error.ProjectTypeInvalid'))
        let provider: IProjectTypeProvider
        try {
            provider = this.providers.get(type.binding.providerKey, RequestContext.getOrganizationId())
        } catch {
            throw new NotFoundException(t('server-ai:Error.ProjectTypeUnavailable'))
        }
        const source = this.providers.getSource(provider)
        if (
            source.kind !== 'plugin' ||
            normalizePluginName(source.pluginName) !== type.pluginName ||
            source.scopeKey !== type.scopeKey
        ) {
            throw new NotFoundException(t('server-ai:Error.ProjectTypeUnavailable'))
        }
        return provider
    }

    /** Derive the provider's actor and security scope exclusively from the authenticated request. */
    private context(
        ref: XpertProjectTypeRef,
        xpertId: string,
        purpose: ProjectTypeContext['purpose']
    ): ProjectTypeContext {
        const user = RequestContext.currentUser()
        if (!user?.id || !user.tenantId) throw new BadRequestException(t('server-ai:Error.AuthenticatedUserRequired'))
        return {
            applicationKey: ref.applicationKey,
            projectTypeKey: ref.projectTypeKey,
            tenantId: user.tenantId,
            organizationId: RequestContext.getOrganizationId(),
            userId: user.id,
            xpertId,
            purpose
        }
    }

    /** Capture validated type metadata and optional installation provenance for a new Project. */
    async classification(
        ref: XpertProjectTypeRef,
        xpertId?: string | readonly string[]
    ): Promise<XpertProjectClassification> {
        const type = await this.resolve(ref)
        const installation = await this.installationFor(type, xpertId)
        return {
            applicationKey: type.applicationKey,
            projectTypeKey: type.projectTypeKey,
            applicationInstallationId: installation?.id ?? null,
            projectTypeSnapshot: { applicationTitle: type.applicationTitle, title: type.title, binding: type.binding }
        }
    }

    /** Match the actual App Assistant and installation scope, never another user's personal App. */
    async installationFor(ref: XpertProjectTypeRef, xpertId?: string | readonly string[]) {
        const type = await this.resolve(ref)
        if (!type.pluginName || !type.appName) return null
        if (Array.isArray(xpertId)) {
            if (!xpertId.length) return null
            const tenantId = RequestContext.currentTenantId()
            const organizationId = RequestContext.getOrganizationId()
            const userId = RequestContext.currentUserId()
            const [app] = organizationId
                ? loadedApplications(effectiveLoadedPlugins(this.plugins), undefined, false, {
                      pluginName: type.pluginName,
                      appName: type.appName
                  })
                : []
            if (!tenantId || !organizationId || !app) return null
            const scopes = getPluginApplicationScopes(app.application.config.scope)
            const base = {
                tenantId,
                organizationId,
                pluginName: type.pluginName,
                appName: type.appName,
                status: 'ready' as const
            }
            const boundaries = [
                ...(scopes.includes('organization') ? [{ ...base, ...installationBoundary(organizationId) }] : []),
                ...(scopes.includes('personal') && userId
                    ? [{ ...base, ...installationBoundary(organizationId, userId) }]
                    : [])
            ]
            if (!boundaries.length) return null
            const matched = (await Promise.all(boundaries.map((where) => this.installations.findOneBy(where)))).filter(
                (candidate): candidate is PluginApplicationInstallation => {
                    if (!candidate) return false
                    if (candidate.declaredScope === 'personal' && (!userId || candidate.ownerUserId !== userId))
                        return false
                    const rows = assistantRows(app, candidate)
                    const ids = new Set(rows.map((row) => row.xpertId))
                    return ids.size === rows.length && xpertId.every((id) => ids.has(id))
                }
            )
            return matched.length === 1 ? matched[0] : null
        }
        const singleId = typeof xpertId === 'string' ? xpertId : undefined
        const where = {
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId() ?? IsNull(),
            pluginName: type.pluginName,
            appName: type.appName,
            status: 'ready' as const,
            ...(singleId ? { xpertId: singleId } : {})
        }
        return this.installations.findOneBy([
            { ...where, declaredScope: 'organization' },
            ...(singleId && RequestContext.currentUserId()
                ? [{ ...where, declaredScope: 'personal' as const, ownerUserId: RequestContext.currentUserId() }]
                : [])
        ])
    }

    /** Preview the caller's organization or personal App suite. Project creation authorizes the submitted roots again. */
    async applicationAssistants(xpertId: string, selection?: 'preview' | readonly string[]) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        const unavailable = () => new ConflictException(t('server-ai:Error.ProjectApplicationAssistantsUnavailable'))
        if (!tenantId || !organizationId) throw unavailable()
        const entry = await this.xperts.getAccessiblePublishedXpert(xpertId)
        const ref = entry.options?.workspaceScope?.projectType
        if (!ref || entry.tenantId !== tenantId || entry.organizationId !== organizationId) throw unavailable()
        const { pluginName, appName, binding } = await this.resolve(ref)
        if (!pluginName || !appName || binding.kind !== 'project') throw unavailable()
        const [app] = loadedApplications(effectiveLoadedPlugins(this.plugins), undefined, false, {
            pluginName,
            appName
        })
        if (!app) throw unavailable()
        // An entry can be a standalone member. Use the same suite lookup for one or many roots.
        const installation = await this.installationFor(ref, [xpertId])
        if (!installation) throw unavailable()
        const rows = assistantRows(app, installation)
        const requested = selection && selection !== 'preview' ? new Set(selection) : undefined
        if (requested && !requested.has(xpertId)) throw unavailable()
        const candidates = await Promise.all(
            rows
                .filter(({ xpertId: id }) => !requested || requested.has(id))
                .map(async ({ xpertId: id, templateKey }) => {
                    const optional = selection === 'preview' && id !== xpertId
                    if (!id || !templateKey) {
                        if (optional) return null
                        throw unavailable()
                    }
                    let assistant: IXpert
                    try {
                        assistant = id === xpertId ? entry : await this.xperts.getAccessiblePublishedXpert(id)
                    } catch (error) {
                        if (optional && (error instanceof ForbiddenException || error instanceof NotFoundException))
                            return null
                        throw error
                    }
                    const source = assistant.options?.templateSource
                    const type = assistant.options?.workspaceScope?.projectType
                    if (
                        assistant.id !== id ||
                        assistant.tenantId !== tenantId ||
                        assistant.organizationId !== organizationId ||
                        !assistant.workspaceId ||
                        assistant.workspaceId !== applicationAssistantWorkspace(installation, id) ||
                        !assistant.latest ||
                        assistant.active === false ||
                        !assistant.publishAt ||
                        source?.pluginName !== pluginName ||
                        source.templateKey !== templateKey ||
                        type?.applicationKey !== ref.applicationKey ||
                        type.projectTypeKey !== ref.projectTypeKey
                    ) {
                        if (optional) return null
                        throw unavailable()
                    }
                    return assistant
                })
        )
        const available = candidates.filter((item): item is IXpert => item !== null)
        if (requested && available.length !== requested.size) throw unavailable()
        const projectType = { applicationKey: ref.applicationKey, projectTypeKey: ref.projectTypeKey }
        const assistants = available.map(({ id, title, name }) => ({ id, name: title || name }))
        if (selection !== 'preview') return { projectType, assistants, installationId: installation.id }

        // Only expose appointments and graph edges between personally visible candidates.
        const ids = new Set(available.map((item) => item.id))
        const definitions = app.appRoles ?? []
        const appointments =
            definitions.length && this.queryBus
                ? await this.queryBus.execute<ListAssistantAppointmentsQuery, EffectiveAppointment[]>(
                      new ListAssistantAppointmentsQuery({ tenantId, organizationId, pluginName, appName })
                  )
                : []
        const roles = definitions.map(({ key, title }) => ({
            key,
            title: resolveI18nText(title, RequestContext.getLanguageCode()) || key,
            xpertIds: [
                ...new Set(
                    appointments
                        .filter(
                            (item) =>
                                item.installationId === installation.id && item.roleKey === key && ids.has(item.xpertId)
                        )
                        .map((item) => item.xpertId)
                )
            ]
        }))
        return {
            projectType,
            roles,
            assistants: assistants.map((item, index) => ({
                ...item,
                requires: projectExternalAssistantIds(available[index]).filter((id) => ids.has(id))
            }))
        }
    }

    /** Allow ordinary creation only for direct Project types; entity types require their business workflow. */
    async forCreate(ref = GENERAL_PROJECT_TYPE, xpertId?: string | readonly string[], expectedInstallationId?: string) {
        if (isWorkspaceManagementProjectType(ref))
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        if ((await this.resolve(ref)).binding.kind !== 'project')
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        const classification = await this.classification(ref, xpertId)
        if (expectedInstallationId && classification.applicationInstallationId !== expectedInstallationId)
            throw new ConflictException(t('server-ai:Error.ProjectApplicationAssistantsUnavailable'))
        return classification
    }

    /**
     * Create the application's business record within the first-send transaction.
     * Providers must explicitly support this entry; generic creation remains
     * forbidden for entity types and an unavailable provider never falls back.
     */
    async forConversation(
        ref: XpertProjectTypeRef = GENERAL_PROJECT_TYPE,
        xpert: IXpert,
        input: ConversationProjectCreation
    ) {
        if (isWorkspaceManagementProjectType(ref))
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        const type = await this.resolve(ref)
        const classification = await this.classification(ref, xpert.id)
        if (type.binding.kind === 'project') return { classification, name: input.name }
        const provider = this.provider(type)
        if (!provider.createForConversation) {
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        }
        const state = await provider.createForConversation(this.context(ref, xpert.id, 'create'), input)
        if (
            !state.name?.trim() ||
            state.name.length > 240 ||
            state.status !== 'active' ||
            (state.xpertId && state.xpertId !== xpert.id)
        ) {
            throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
        }
        const resourceCards = state.resourceCards?.map((value) => {
            const card = parseResourceCard(value)
            if (
                !card ||
                card.open.target !== 'assistant.project' ||
                card.open.projectId !== input.projectId ||
                card.resource.id !== input.projectId
            ) {
                throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
            }
            return card
        })
        return { classification, name: state.name, ...(resourceCards?.length ? { resourceCards } : {}) }
    }

    /**
     * Validate a provisioning attempt without reclassifying an existing Project.
     * Entity providers must confirm the persisted link, actor, Assistant and desired business state.
     */
    async forEnsure(
        project: XpertProject | null,
        ref: XpertProjectTypeRef | undefined,
        xpert: IXpert,
        projectId: string,
        desired: { name: string; status: 'active' | 'archived' }
    ) {
        if (isWorkspaceManagementProjectType(ref))
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        if (!ref) {
            // Chat-created generic Projects remain usable by existing provisioning clients.
            // Preserve their explicit classification; application-owned types still require a matching ref.
            const isGeneral =
                project?.applicationKey === GENERAL_PROJECT_TYPE.applicationKey &&
                project.projectTypeKey === GENERAL_PROJECT_TYPE.projectTypeKey
            if (project?.applicationKey && !isGeneral)
                throw new ConflictException(t('server-ai:Error.ProjectTypeConflict'))
            return {}
        }
        if (
            project &&
            (project.applicationKey !== ref.applicationKey || project.projectTypeKey !== ref.projectTypeKey)
        ) {
            throw new ConflictException(t('server-ai:Error.ProjectTypeConflict'))
        }
        const type = await this.resolve(ref)
        if (type.binding.kind === 'entity') {
            const state = await this.provider(type).resolve(this.context(ref, xpert.id, 'provision'), projectId)
            if (state.xpertId && (await this.xperts.getAccessiblePublishedXpert(state.xpertId)).id !== xpert.id) {
                throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
            }
            if (state.name !== desired.name || state.status !== desired.status) {
                throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
            }
        } else if (project && ref.applicationKey !== 'platform') {
            // Direct application projects use ordinary platform lifecycle endpoints.
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
        }
        return project ? {} : this.classification(ref, xpert.id)
    }

    /** Validate the application-owned purge path without opening generic lifecycle APIs. */
    async assertProvisionedPurge(project: XpertProject, xpertId: string) {
        if (project.status !== 'archived') throw new BadRequestException(t('server-ai:Error.ProjectPurgeOwnerRequired'))
        if (!project.applicationKey || !project.projectTypeKey) return this.assertPlatformLifecycle(project)
        const ref = { applicationKey: project.applicationKey, projectTypeKey: project.projectTypeKey }
        const type = await this.resolve(ref)
        if (type.binding.kind !== 'entity') return this.assertPlatformLifecycle(project)
        // The plugin capability must prove the live business binding and archived
        // state; a caller-supplied Assistant id or display snapshot is insufficient.
        const xpert = await this.xperts.getAccessiblePublishedXpert(xpertId)
        const binding = await this.provider(type).resolve(this.context(ref, xpert.id, 'provision'), project.id)
        if (
            !binding.xpertId ||
            binding.xpertId !== xpert.id ||
            binding.status !== 'archived' ||
            binding.name !== project.name
        ) {
            throw new ConflictException(t('server-ai:Error.ProjectManagedStateConflict'))
        }
    }

    /** Keep entity-owned lifecycle changes in the application, even when its plugin is unavailable. */
    async assertPlatformLifecycle(project: XpertProjectClassification) {
        if (!project.applicationKey) return // Explicit legacy compatibility; backfill does not infer types.
        if (project.applicationKey === 'platform' && project.projectTypeKey === 'general') return
        // A missing plugin cannot turn an entity-managed project into a generic one.
        const type = await this.resolve({
            applicationKey: project.applicationKey,
            projectTypeKey: project.projectTypeKey ?? ''
        })
        if (type.binding.kind === 'entity' || project.projectTypeSnapshot?.binding.kind === 'entity')
            throw new BadRequestException(t('server-ai:Error.ProjectApplicationWorkflowRequired'))
    }

    /** Resolve persisted classification after authorization; a View cannot choose an app or Assistant. */
    async entryForProject(projectId: string, input?: Omit<EntryFocus, 'projectId'>): Promise<XpertProjectEntry>
    async entryForProject(
        projectId: string,
        input: Omit<EntryFocus, 'projectId'>,
        hostId: string
    ): Promise<XpertProjectEntry | OtherAssistant>
    async entryForProject(projectId: string, input: Omit<EntryFocus, 'projectId'> = {}, hostId?: string) {
        const { project } = await this.access.assertCanRead(projectId)
        if (!project.applicationKey || !project.projectTypeKey)
            throw new NotFoundException(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
        return this.resolveEntry(
            { applicationKey: project.applicationKey, projectTypeKey: project.projectTypeKey },
            { ...input, projectId },
            hostId
        )
    }

    /**
     * Resolve a governed creation/opening destination rather than accepting a browser-provided URL.
     * Existing Projects require read access before provider resolution and access to the connected Assistant.
     */
    entry(ref: XpertProjectTypeRef, input: EntryFocus): Promise<XpertProjectEntry> {
        return this.resolveEntry(ref, input)
    }

    private resolveEntry(ref: XpertProjectTypeRef, input: EntryFocus): Promise<XpertProjectEntry>
    private resolveEntry(
        ref: XpertProjectTypeRef,
        input: EntryFocus,
        hostId?: string
    ): Promise<XpertProjectEntry | OtherAssistant>
    private async resolveEntry(
        ref: XpertProjectTypeRef,
        input: EntryFocus,
        hostId?: string
    ): Promise<XpertProjectEntry | OtherAssistant> {
        if (input.pipelineNodeId && !input.projectId)
            throw new BadRequestException(t('server-ai:Error.ProjectPipelineNotFound'))
        let project: XpertProject | undefined
        if (input.projectId) {
            project = (await this.access.assertCanRead(input.projectId)).project
            if (project.applicationKey !== ref.applicationKey || project.projectTypeKey !== ref.projectTypeKey) {
                throw new ConflictException(t('server-ai:Error.ProjectTypeConflict'))
            }
        }
        const type = await this.resolve(ref)
        if (type.binding.kind === 'project') {
            if (input.pipelineNodeId)
                throw new NotFoundException(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
            if (project) {
                const launch = await this.launchAssistantEntry(type, project)
                if (launch) {
                    if (hostId && hostId !== launch.xpertId) return { kind: 'other-assistant' }
                    return launch
                }
            }
            return { kind: 'project', projectId: input.projectId, projectType: ref }
        }
        const classification = project ?? (await this.classification(ref))
        const installation = classification.applicationInstallationId
            ? await this.installations.findOneBy({
                  id: classification.applicationInstallationId,
                  tenantId: RequestContext.currentTenantId(),
                  organizationId: RequestContext.getOrganizationId() ?? IsNull()
              })
            : null
        const suggestedXpertId = input.xpertId ?? installation?.xpertId ?? ''
        const provider = this.provider(type)
        const context = this.context(ref, suggestedXpertId, input.projectId ? 'open' : 'create')
        const binding = input.projectId
            ? await provider.resolve(context, input.projectId)
            : await provider.createEntry(context)
        const xpertId = binding.xpertId ?? suggestedXpertId
        if (!xpertId) throw new NotFoundException(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
        // An Assistant-scoped credential may discover a handoff, never resolve another host's View.
        if (hostId && hostId !== xpertId) return { kind: 'other-assistant' }
        const xpert = await this.xperts.getAccessiblePublishedXpert(xpertId)
        if ((xpert.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null))
            throw new NotFoundException(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
        if (input.projectId) await this.access.assertCanUseXpert(input.projectId, xpert.id)
        let selection: XpertProjectViewSelection = {
            viewKey: binding.viewKey,
            selectionId: binding.selectionId,
            ...(binding.parameters ? { parameters: binding.parameters } : {})
        }
        if (input.pipelineNodeId) {
            if (!provider.resolveNodeEntry)
                throw new NotFoundException(t('server-ai:Error.ProjectApplicationEntryUnavailable'))
            const focus = await pipelineEntryFocus(
                this.installations.manager,
                {
                    projectId: input.projectId!,
                    actor: {
                        tenantId: context.tenantId,
                        organizationId: context.organizationId,
                        userId: context.userId
                    }
                },
                input.pipelineNodeId
            )
            selection = await provider.resolveNodeEntry(context, input.projectId!, focus)
        }
        return {
            kind: 'assistant',
            xpertId: xpert.id,
            slug: xpert.slug,
            projectId: input.projectId,
            viewKey: selection.viewKey,
            selectionId: selection.selectionId,
            ...(selection.parameters ? { parameters: selection.parameters } : {})
        }
    }

    /** Resolve an application's declared business entry from its saved pipeline binding. */
    private async launchAssistantEntry(
        type: RegisteredType,
        project: XpertProject
    ): Promise<Extract<XpertProjectEntry, { kind: 'assistant' }> | undefined> {
        const directory = type.setupDirectory
        if (
            !directory ||
            !project.applicationInstallationId ||
            !this.pipelineBindings ||
            !this.pipelineDefinitions ||
            type.binding.kind !== 'project'
        )
            return
        const scope = {
            projectId: project.id,
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId() ?? IsNull()
        }
        const binding = await this.pipelineBindings.findOneBy(scope)
        if (!binding) return
        const definition = await this.pipelineDefinitions.findOneBy({ ...scope, id: binding.definitionId })
        if (!definition) return
        if (`${definition.templateKey}@${definition.version}` !== binding.configuration.templateRef) return
        const matches = directory.scenarios.filter((scenario) =>
            scenario.targets.some((target) => target.templateRef === binding.configuration.templateRef)
        )
        if (matches.length !== 1) return
        const launcher = matches[0].launchAssistant
        if (!launcher?.viewKey) return
        const installation = await this.installations.findOneBy({
            id: project.applicationInstallationId,
            tenantId: scope.tenantId,
            organizationId: RequestContext.getOrganizationId() ?? IsNull(),
            status: 'ready'
        })
        if (!installation) return
        const xpertId =
            'primary' in launcher ? installation.xpertId : installation.resourceRefs?.['role:' + launcher.memberKey]
        if (!xpertId) return
        const assistant = await this.xperts.getAccessiblePublishedXpert(xpertId)
        if ((assistant.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null)) return
        await this.access.assertCanUseXpert(project.id, assistant.id)
        return {
            kind: 'assistant',
            xpertId: assistant.id,
            slug: assistant.slug,
            projectId: project.id,
            viewKey: launcher.viewKey
        }
    }
}
