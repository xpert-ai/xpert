import { capabilityMethodFor } from '../../shared/runtime/capability-method'
import { registerAccessBinding } from './project-capability-bindings'
import {
    pluginCallers,
    requirePluginCallers,
    type PluginCallerChain,
    LOADED_PLUGINS,
    type LoadedPluginRecord
} from '@xpert-ai/server-core'
import { constrainPluginProjects } from './project-plugin-read-scope'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { AssistantPrincipalAccessService } from '../../xpert/assistant-principal/assistant-principal-access.service'
import { ConflictException, ForbiddenException, Inject, Injectable, Optional } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import {
    ProjectAccessRuntimeCapability,
    type ProjectAccessApi,
    type ProjectAccessActor,
    type ProjectHumanAccess
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { EntityManager, Repository } from 'typeorm'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectMembership } from '../entities/project-membership.entity'
import { RuntimeCapabilityProvider } from '../../shared/runtime'
import { XpertProjectAccessService } from './project-access.service'

const CapabilityMethod = capabilityMethodFor(ProjectAccessRuntimeCapability)

@Injectable()
@RuntimeCapabilityProvider(ProjectAccessRuntimeCapability)
export class ProjectAccessRuntimeService implements ProjectAccessApi {
    constructor(
        @InjectRepository(XpertProject) private readonly projects: Repository<XpertProject>,
        private readonly access: XpertProjectAccessService,
        @Inject(AssistantPrincipalAccessService)
        private readonly principals: Pick<AssistantPrincipalAccessService, 'isPrincipal' | 'find'>,
        @Optional() @Inject(LOADED_PLUGINS) private readonly plugins: LoadedPluginRecord[] = []
    ) {
        registerAccessBinding(this, (chain) => this.forCaller(chain))
    }

    private forCaller(bound: PluginCallerChain): ProjectAccessApi {
        const actorFor = (supplied: ProjectAccessActor) => {
            const chain = requirePluginCallers(bound)
            const { tenantId, organizationId, userId } = chain[chain.length - 1]
            if (
                !userId ||
                !tenantId ||
                supplied.userId !== userId ||
                supplied.tenantId !== tenantId ||
                (supplied.organizationId ?? null) !== (organizationId ?? null)
            )
                throw new ForbiddenException()
            return Object.freeze({ tenantId, organizationId, userId })
        }
        const api: ProjectAccessApi = {
            listReadable: async (input) =>
                this.readFor({ ...input, actor: actorFor(input.actor) }, requirePluginCallers(bound)),
            assertManage: async (input) => this.assertManage({ ...input, actor: actorFor(input.actor) }),
            assertEdit: async (input) => this.assertEdit({ ...input, actor: actorFor(input.actor) }),
            assertAssistant: async (input) => this.assertAssistant({ ...input, actor: actorFor(input.actor) })
        }
        return Object.freeze(api)
    }

    private callers() {
        // Legacy injection and nested platform services still enter through the host invocation.
        return pluginCallers().length ? requirePluginCallers() : []
    }

    @CapabilityMethod({ access: 'read', maxArgs: 1, resource: ['describe', 'read', 'write', 'session'] })
    async listReadable(input: Parameters<ProjectAccessApi['listReadable']>[0]): Promise<ProjectHumanAccess[]> {
        return this.readFor(input, this.callers())
    }

    private async readFor(
        input: Parameters<ProjectAccessApi['listReadable']>[0],
        callers: PluginCallerChain
    ): Promise<ProjectHumanAccess[]> {
        const { actor, projectIds } = input
        const assistantId = input.filter?.assistantId
        if (!actor.tenantId || !actor.userId || projectIds?.length === 0) return []
        if (await this.principals.isPrincipal(actor)) {
            if (!actor.organizationId) return []
            const authorized = await this.principals.find({ ...actor, organizationId: actor.organizationId })
            if (!authorized) return []
            const query = this.projects
                .createQueryBuilder('project')
                .innerJoin('project.xperts', 'assistant')
                .where('project.tenantId = :tenantId AND project.organizationId = :organizationId', actor)
                .andWhere('assistant.id = :assistantId', { assistantId: authorized.assistant.id })
                .andWhere("project.status <> 'archived'")
            if (projectIds) query.andWhere('project.id IN (:...projectIds)', { projectIds })
            constrainPluginProjects(query, actor, this.plugins, callers, projectIds)
            const projects = await query.getMany()
            const readable = await Promise.all(
                projects.map(async (project) => {
                    const access = await this.principals.find(
                        { ...actor, organizationId: actor.organizationId },
                        { projectId: project.id }
                    )
                    return {
                        projectId: project.id,
                        name: project.name,
                        applicationKey: project.applicationKey,
                        projectTypeKey: project.projectTypeKey,
                        assistantIds: access?.assistants.map((item) => item.id) ?? [],
                        role: 'assistant' as const,
                        archived: false,
                        canManage: false
                    }
                })
            )
            return assistantId === undefined
                ? readable
                : readable.filter((project) => project.assistantIds.includes(assistantId))
        }
        const query = this.readableQuery(input, this.projects, callers)
        let rows = await query.getRawMany<ProjectHumanAccess & { status: string }>()
        if (assistantId !== undefined) {
            const bound = await this.access.assistantBoundProjects(
                actor,
                rows.map((row) => row.projectId),
                assistantId
            )
            rows = rows.filter((row) => bound.has(row.projectId))
        }
        const bindings = rows.length
            ? await this.projects
                  .createQueryBuilder('project')
                  .innerJoin('project.xperts', 'assistant')
                  .where('project.id IN (:...projectIds)', { projectIds: rows.map((row) => row.projectId) })
                  .andWhere('project.tenantId = :tenantId AND assistant.tenantId = :tenantId', {
                      tenantId: actor.tenantId
                  })
                  .select('project.id', 'projectId')
                  .addSelect('assistant.id', 'assistantId')
                  .getRawMany<{ projectId: string; assistantId: string }>()
            : []
        return rows.map((row) => ({
            assistantIds: bindings
                .filter((binding) => binding.projectId === row.projectId)
                .map((binding) => binding.assistantId),
            projectId: row.projectId,
            name: row.name,
            applicationKey: row.applicationKey,
            projectTypeKey: row.projectTypeKey,
            role: row.role,
            archived: row.status === 'archived',
            canManage: row.status !== 'archived' && ['owner', 'manager'].includes(row.role)
        }))
    }

    /** Human Project membership uses the portfolio snapshot; Assistant execution revalidates its live Project binding. */
    async assertAllReadableWithinTransaction(actor: ProjectAccessActor, projectIds: string[], manager: EntityManager) {
        if (!actor.tenantId || !actor.userId || !projectIds.length)
            throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
        if (await this.principals.isPrincipal(actor)) {
            const rows = await this.listReadable({ actor, projectIds })
            if (new Set(rows.map((row) => row.projectId)).size !== new Set(projectIds).size)
                throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
            return
        }
        const rows = await this.readableQuery({ actor, projectIds }, manager.getRepository(XpertProject))
            .select('project.id', 'projectId')
            .getRawMany<{ projectId: string }>()
        if (new Set(rows.map((row) => row.projectId)).size !== projectIds.length)
            throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
    }

    private readableQuery(
        input: { actor: ProjectAccessActor; projectIds?: string[] },
        projects: Repository<XpertProject>,
        callers: PluginCallerChain = this.callers()
    ) {
        const { actor, projectIds } = input
        const query = projects
            .createQueryBuilder('project')
            .leftJoin(
                XpertProjectMembership,
                'membership',
                'membership.projectId = project.id AND membership.tenantId = project.tenantId AND membership.organizationId IS NOT DISTINCT FROM project.organizationId AND membership.userId = :userId AND membership.deletedAt IS NULL AND membership.removedAt IS NULL',
                { userId: actor.userId }
            )
            .where('project.tenantId = :tenantId', { tenantId: actor.tenantId })
            .andWhere(
                actor.organizationId ? 'project.organizationId = :organizationId' : 'project.organizationId IS NULL',
                { organizationId: actor.organizationId }
            )
            .andWhere('(project.ownerId = :userId OR membership.id IS NOT NULL)', { userId: actor.userId })
            .select('project.id', 'projectId')
            .addSelect('project.name', 'name')
            .addSelect('project.status', 'status')
            .addSelect('project.applicationKey', 'applicationKey')
            .addSelect('project.projectTypeKey', 'projectTypeKey')
            .addSelect("CASE WHEN project.ownerId = :userId THEN 'owner' ELSE membership.role END", 'role')
        if (projectIds) query.andWhere('project.id IN (:...projectIds)', { projectIds })
        constrainPluginProjects(query, actor, this.plugins, callers, projectIds)
        return query
    }

    @CapabilityMethod({ access: 'read', maxArgs: 1, resource: ['describe', 'read', 'write', 'session'] })
    async assertManage(input: {
        actor: ProjectAccessActor
        projectId: string
        includeApplicationBindings?: boolean
    }): Promise<ProjectHumanAccess> {
        const access = (await this.listReadable({ actor: input.actor, projectIds: [input.projectId] }))[0]
        if (!access?.canManage) throw new ForbiddenException(t('server-ai:Error.ProjectManagerRequired'))
        if (!input.includeApplicationBindings || !input.actor.organizationId || !access.applicationKey) return access
        const separator = access.applicationKey.lastIndexOf(':')
        if (separator < 1) return access
        const project = await this.projects.findOne({
            select: { id: true, applicationInstallationId: true },
            where: {
                id: input.projectId,
                tenantId: input.actor.tenantId,
                organizationId: input.actor.organizationId,
                applicationKey: access.applicationKey
            }
        })
        if (!project) throw new ForbiddenException(t('server-ai:Error.ProjectManagerRequired'))
        const installation = await this.projects.manager.getRepository(PluginApplicationInstallation).findOne({
            select: { status: true, errorCode: true, xpertId: true, resourceRefs: true, organizationSettings: true },
            where: {
                tenantId: input.actor.tenantId,
                organizationId: input.actor.organizationId,
                ...(project.applicationInstallationId && { id: project.applicationInstallationId }),
                scopeKey: input.actor.organizationId,
                declaredScope: 'organization',
                pluginName: access.applicationKey.slice(0, separator),
                appName: access.applicationKey.slice(separator + 1)
            }
        })
        if (installation && installation.status !== 'ready') {
            throw new ConflictException({
                errorCode: 'organization_application_installation_not_ready',
                installationStatus: installation.status,
                reason: installation.errorCode,
                message: t('server-ai:Error.ProjectApplicationInstallationNotReady', {
                    status: installation.status,
                    defaultValue:
                        'The organization application installation is {{status}}. Check its resources in application details.'
                })
            })
        }
        if (installation?.xpertId) {
            const roles = Object.fromEntries(
                Object.entries(installation.resourceRefs ?? {})
                    .filter(([key]) => key.startsWith('role:'))
                    .map(([key, id]) => [key.slice(5), id])
            )
            access.applicationBindings = {
                coordinatorId: installation.xpertId,
                roles,
                settings: installation.organizationSettings ?? { revision: 0, members: {}, queries: {} }
            }
        }
        return access
    }

    async assertManageWithinTransaction(
        input: { actor: ProjectAccessActor; projectId: string },
        manager: EntityManager
    ) {
        if (await this.principals.isPrincipal(input.actor)) {
            await this.assertManage(input)
            return
        }
        return this.assertHumanManageWithinTransaction(input, manager)
    }

    /** Recheck an already-authorized human manager using only the lock-owning connection. */
    async assertHumanManageWithinTransaction(
        input: { actor: ProjectAccessActor; projectId: string },
        manager: EntityManager
    ) {
        const access = await this.readableQuery(
            { actor: input.actor, projectIds: [input.projectId] },
            manager.getRepository(XpertProject)
        ).getRawOne<{ role: string; status: string }>()
        if (!access || access.status === 'archived' || !['owner', 'manager'].includes(access.role))
            throw new ForbiddenException(t('server-ai:Error.ProjectManagerRequired'))
    }

    @CapabilityMethod({ access: 'read', maxArgs: 1, resource: ['describe', 'read', 'write', 'session'] })
    async assertEdit(input: { actor: ProjectAccessActor; projectId: string }): Promise<ProjectHumanAccess> {
        const access = (await this.listReadable({ actor: input.actor, projectIds: [input.projectId] }))[0]
        if (!access || access.archived || !['owner', 'manager', 'editor', 'assistant'].includes(access.role)) {
            throw new ForbiddenException(t('server-ai:Error.ProjectEditorRequired'))
        }
        return access
    }

    @CapabilityMethod({ access: 'read', maxArgs: 1, resource: ['describe', 'read', 'write', 'session'] })
    async assertAssistant(input: { actor: ProjectAccessActor; projectId: string; assistantId: string }) {
        if (await this.principals.isPrincipal(input.actor)) {
            const access = await this.assertEdit(input)
            if (!access.assistantIds?.includes(input.assistantId))
                throw new ForbiddenException(t('server-ai:Error.ProjectTaskAccessDenied'))
            return access
        }
        await this.access.assertCanReadXpert(input.projectId, input.assistantId, input.actor)
        const access = (await this.listReadable({ actor: input.actor, projectIds: [input.projectId] }))[0]
        if (!access) throw new ForbiddenException(t('server-ai:Error.ProjectMembershipRequired'))
        return access
    }
}
