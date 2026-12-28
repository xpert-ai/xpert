import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { IXpert } from '@xpert-ai/contracts'
import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, In, Repository, type EntityManager } from 'typeorm'
import { XpertProject } from '../xpert-project/entities/project.entity'
import {
    WORKSPACE_MANAGEMENT_PROJECT_TYPE,
    WORKSPACE_MANAGEMENT_PROJECT_TYPE_SNAPSHOT
} from './workspace-management-project-type'
import { XpertWorkspace } from './workspace.entity'
import { XpertWorkspaceAccessService } from './workspace-access.service'
import { XpertProjectXpertBindingService } from '../xpert-project/services/project-xpert-binding.service'

export type WorkspaceManagementTarget = {
    projectId?: string
    projectName?: string
    projectStatus?: string | null
    workspaceId: string
    workspaceName: string
    workspaceStatus?: string | null
    canManage: true
    binding: 'bound' | 'unbound' | 'repair_required'
}

export type WorkspaceManagementTargetResolution =
    | { status: 'ok'; target: WorkspaceManagementTarget & { projectId: string; projectName: string } }
    | {
          status: 'not_found' | 'rejected'
          summary: string
          code: 'project_required' | 'workspace_target_not_found' | 'workspace_target_forbidden'
          projectId?: string
      }

@Injectable()
export class WorkspaceManagementTargetResolver {
    constructor(
        @InjectRepository(XpertWorkspace)
        private readonly workspaceRepository: Repository<XpertWorkspace>,
        @InjectRepository(XpertProject)
        private readonly projectRepository: Repository<XpertProject>,
        private readonly workspaceAccess: XpertWorkspaceAccessService,
        private readonly xpertBinding: XpertProjectXpertBindingService
    ) {}

    /** Existing mapped targets retained for middleware compatibility. */
    async listTargets(): Promise<Array<WorkspaceManagementTarget & { projectId: string; projectName: string }>> {
        const targets = await this.listAvailableTargets()
        return targets.filter(
            (target): target is WorkspaceManagementTarget & { projectId: string; projectName: string } =>
                target.binding === 'bound' && !!target.projectId && !!target.projectName
        )
    }

    /** All workspaces the current user may manage, including those awaiting a bridge Project. */
    async listAvailableTargets(): Promise<WorkspaceManagementTarget[]> {
        const tenantId = RequestContext.currentTenantId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !userId) return []
        const accessible =
            typeof this.workspaceAccess.findAccessibleWorkspaces === 'function'
                ? await this.workspaceAccess.findAccessibleWorkspaces(undefined, { purpose: 'authoring' })
                : undefined
        const workspaces =
            accessible ??
            (await this.workspaceRepository.find({
                where: { tenantId, organizationId: RequestContext.getOrganizationId() ?? IsNull() },
                select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'projectId', 'ownerId']
            }))
        const projectById = new Map<string, XpertProject>()
        if (!accessible) {
            const ids = workspaces.map((workspace) => workspace.projectId).filter((id): id is string => !!id)
            if (ids.length) {
                const projects = await this.projectRepository.find({
                    where: { id: In(ids), tenantId, organizationId: RequestContext.getOrganizationId() ?? IsNull() },
                    select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'applicationKey', 'projectTypeKey']
                })
                projects.forEach((project) => projectById.set(project.id, project))
            }
        }
        const targets: WorkspaceManagementTarget[] = []
        for (const workspace of workspaces) {
            try {
                const access = await this.workspaceAccess.assertCanManage(workspace.id, { relations: ['members'] })
                if (!access.capabilities.canManage) continue
            } catch (error) {
                if (error instanceof ForbiddenException || error instanceof NotFoundException) continue
                throw error
            }
            const project = workspace.projectId
                ? (projectById.get(workspace.projectId) ??
                  (accessible
                      ? await this.projectRepository.findOne({
                            where: {
                                id: workspace.projectId,
                                tenantId,
                                organizationId: RequestContext.getOrganizationId() ?? IsNull()
                            },
                            select: [
                                'id',
                                'tenantId',
                                'organizationId',
                                'name',
                                'status',
                                'applicationKey',
                                'projectTypeKey'
                            ]
                        })
                      : null))
                : null
            const binding = !workspace.projectId
                ? 'unbound'
                : !project ||
                    project.applicationKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey ||
                    project.projectTypeKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
                  ? 'repair_required'
                  : 'bound'
            targets.push({
                ...(project ? { projectId: project.id, projectName: project.name, projectStatus: project.status } : {}),
                workspaceId: workspace.id,
                workspaceName: workspace.name,
                workspaceStatus: workspace.status,
                canManage: true,
                binding
            })
        }
        return targets.sort((left, right) =>
            `${left.workspaceName}\0${left.workspaceId}`.localeCompare(`${right.workspaceName}\0${right.workspaceId}`)
        )
    }

    /** Create or reuse the one-to-one management Project and bind it to the current Assistant. */
    async ensureManagementProject(
        workspaceId: string,
        assistantId: string,
        requestedName?: string,
        requestedDescription?: string
    ) {
        const normalizedWorkspaceId = workspaceId?.trim()
        if (!normalizedWorkspaceId) throw new ConflictException('Workspace id is required.')
        const normalizedAssistantId = assistantId?.trim()
        if (!normalizedAssistantId) throw new ConflictException('Current Assistant id is required.')
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const ownerId = RequestContext.currentUserId()
        if (!tenantId || !ownerId) throw new ForbiddenException('Authenticated tenant context is required.')
        await this.workspaceAccess.assertCanManage(normalizedWorkspaceId, { relations: ['members'] })
        const assistant = await this.xpertBinding.resolveCurrentById(normalizedAssistantId, {
            tenantId,
            organizationId
        })
        if (!assistant) throw new NotFoundException('The current Assistant was not found.')
        try {
            const target = await this.workspaceRepository.manager.transaction(async (manager) => {
                const workspace = await manager.getRepository(XpertWorkspace).findOne({
                    where: { id: normalizedWorkspaceId, tenantId, organizationId: organizationId ?? IsNull() },
                    lock: { mode: 'pessimistic_write' },
                    select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'projectId', 'ownerId']
                })
                if (!workspace || workspace.status === 'archived')
                    throw new NotFoundException('Workspace was not found.')
                if (workspace.projectId) {
                    const existing = await manager.getRepository(XpertProject).findOne({
                        where: { id: workspace.projectId, tenantId, organizationId: organizationId ?? IsNull() },
                        relations: ['xperts']
                    })
                    if (existing) {
                        if (
                            existing.applicationKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey ||
                            existing.projectTypeKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
                        )
                            throw new ConflictException('Workspace is bound to a Project with an incompatible type.')
                        await this.ensureAssistantBinding(manager, existing, assistant)
                        return this.targetFrom(workspace, existing)
                    }
                }
                const projectRepository = manager.getRepository(XpertProject)
                const project = projectRepository.create({
                    tenantId,
                    organizationId: organizationId ?? undefined,
                    ownerId,
                    createdById: ownerId,
                    updatedById: ownerId,
                    name: (requestedName?.trim() || `${workspace.name} 管理`).slice(0, 240),
                    description: requestedDescription?.trim().slice(0, 500) || 'Workspace management Project',
                    status: 'active',
                    applicationKey: WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey,
                    projectTypeKey: WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey,
                    projectTypeSnapshot: WORKSPACE_MANAGEMENT_PROJECT_TYPE_SNAPSHOT,
                    xperts: [assistant]
                })
                const saved = await projectRepository.save(project)
                workspace.projectId = saved.id
                await manager.getRepository(XpertWorkspace).save(workspace)
                return this.targetFrom(workspace, saved)
            })
            return { status: 'ok' as const, target }
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === '23505') {
                const resolved = await this.resolveByWorkspace(normalizedWorkspaceId)
                if (resolved) {
                    await this.repairAssistantBinding(resolved.projectId, assistant)
                    return { status: 'ok' as const, target: resolved }
                }
            }
            throw error
        }
    }

    private async ensureAssistantBinding(manager: EntityManager, project: XpertProject, assistant: IXpert) {
        if (this.xpertBinding.contains(project, assistant)) return
        const xperts = [...(project.xperts ?? []), assistant]
        await manager.getRepository(XpertProject).save({ id: project.id, xperts, updatedAt: new Date() })
        project.xperts = xperts
    }

    private async repairAssistantBinding(projectId: string, assistant: IXpert) {
        await this.projectRepository.manager.transaction(async (manager) => {
            const project = await manager.getRepository(XpertProject).findOne({
                where: {
                    id: projectId,
                    tenantId: RequestContext.currentTenantId(),
                    organizationId: RequestContext.getOrganizationId() ?? IsNull()
                },
                relations: ['xperts']
            })
            if (project) await this.ensureAssistantBinding(manager, project, assistant)
        })
    }

    async resolve(projectId?: string | null): Promise<WorkspaceManagementTargetResolution> {
        const normalizedProjectId = projectId?.trim()
        if (!normalizedProjectId)
            return {
                status: 'rejected',
                code: 'project_required',
                summary: 'Select a Project before managing workspace resources.'
            }
        const target = await this.resolveByProject(normalizedProjectId)
        if (!target)
            return {
                status: 'not_found',
                code: 'workspace_target_not_found',
                projectId: normalizedProjectId,
                summary: `No workspace is mapped to Project '${normalizedProjectId}'.`
            }
        try {
            const access = await this.workspaceAccess.assertCanManage(target.workspaceId, { relations: ['members'] })
            if (!access.capabilities.canManage) throw new ForbiddenException()
        } catch (error) {
            if (error instanceof ForbiddenException || error instanceof NotFoundException)
                return {
                    status: 'rejected',
                    code: 'workspace_target_forbidden',
                    projectId: normalizedProjectId,
                    summary: `You do not have permission to manage the workspace mapped to Project '${normalizedProjectId}'.`
                }
            throw error
        }
        return { status: 'ok', target }
    }

    private async resolveByProject(projectId: string) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (!tenantId) return null
        const workspace = await this.workspaceRepository.findOne({
            where: { projectId, tenantId, organizationId: organizationId ?? IsNull() },
            select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'projectId']
        })
        const project = await this.projectRepository.findOne({
            where: { id: projectId, tenantId, organizationId: organizationId ?? IsNull() },
            select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'applicationKey', 'projectTypeKey']
        })
        if (
            !workspace ||
            !project ||
            workspace.status === 'archived' ||
            project.status === 'archived' ||
            project.applicationKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey ||
            project.projectTypeKey !== WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
        )
            return null
        return this.targetFrom(workspace, project)
    }

    private async resolveByWorkspace(workspaceId: string) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        if (!tenantId) return null
        const workspace = await this.workspaceRepository.findOne({
            where: { id: workspaceId, tenantId, organizationId: organizationId ?? IsNull() },
            select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'projectId']
        })
        if (!workspace?.projectId) return null
        const project = await this.projectRepository.findOne({
            where: { id: workspace.projectId, tenantId, organizationId: organizationId ?? IsNull() },
            select: ['id', 'tenantId', 'organizationId', 'name', 'status', 'applicationKey', 'projectTypeKey']
        })
        return project &&
            project.applicationKey === WORKSPACE_MANAGEMENT_PROJECT_TYPE.applicationKey &&
            project.projectTypeKey === WORKSPACE_MANAGEMENT_PROJECT_TYPE.projectTypeKey
            ? this.targetFrom(workspace, project)
            : null
    }

    private targetFrom(
        workspace: Pick<XpertWorkspace, 'id' | 'name' | 'status'>,
        project: Pick<XpertProject, 'id' | 'name' | 'status'>
    ): WorkspaceManagementTarget & { projectId: string; projectName: string } {
        return {
            projectId: project.id,
            projectName: project.name,
            projectStatus: project.status,
            workspaceId: workspace.id,
            workspaceName: workspace.name,
            workspaceStatus: workspace.status,
            canManage: true,
            binding: 'bound'
        }
    }
}
