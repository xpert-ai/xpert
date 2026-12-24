import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common'
import type { ConversationProjectMoveConfirmation, IXpertProjectCreateInput } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { getPublicXpertSessionAssistantId } from '../../authorization/assistant-session'
import { VOLUME_CLIENT, VolumeClient } from '../../shared/volume'
import { XpertProjectDto } from '../dto'
import { runtimeProject } from '../dto/runtime-project'
import { XpertProjectService } from '../project.service'
import { XpertProjectPlanService } from './project-plan.service'
import { XpertProjectActivityService } from './project-activity.service'
import { XpertProjectMembershipService } from './project-membership.service'
import { ConversationProjectMoveService } from './conversation-project-move'

export type CreateProjectInput = IXpertProjectCreateInput & Partial<Omit<ConversationProjectMoveConfirmation, 'target'>>
export interface ProjectDirectoryQuery {
    xpertId?: string
    status?: 'active' | 'archived' | 'all'
    skip?: string
    take?: string
    applicationKey?: string
    projectTypeKey?: string
    search?: string
    unclassified?: string
    manageableOnly?: string
}

/** Project operations shared by the management API and the interactive AI facade. */
@Injectable()
export class ProjectApplicationService {
    constructor(
        private readonly service: XpertProjectService,
        private readonly planService: XpertProjectPlanService,
        private readonly activityService: XpertProjectActivityService,
        private readonly membershipService: XpertProjectMembershipService,
        @Inject(VOLUME_CLIENT) private readonly volumeClient: VolumeClient,
        private readonly conversationMoves: ConversationProjectMoveService
    ) {}
    async create(entity: CreateProjectInput, installationId?: string) {
        if ('moveFromConversationId' in entity) {
            const { projectId } = await this.conversationMoves.confirm({
                requestId: entity.requestId,
                threadId: entity.threadId,
                shareHistory: entity.shareHistory,
                moveFromConversationId: entity.moveFromConversationId,
                target: { mode: 'create', name: entity.name }
            })
            return this.service.findOne(projectId, { relations: ['owner', 'members', 'xperts', 'copilotModel'] })
        }
        const { xpertIds, toolsetIds, knowledgebaseIds, memberIds, ...projectInput } = entity
        void toolsetIds
        void knowledgebaseIds
        const project = await this.service.createProject(
            {
                ...projectInput,
                xpertIds,
                status: projectInput.status ?? 'active',
                settings: {
                    instruction: projectInput.settings?.instruction ?? '',
                    mode: projectInput.settings?.mode,
                    managementMode: projectInput.settings?.managementMode ?? 'simple'
                }
            },
            installationId
        )

        const initialMemberIds = [
            ...new Set(
                (memberIds ?? []).map((id) => id?.trim()).filter((id): id is string => !!id && id !== project.ownerId)
            )
        ]

        for (const memberId of initialMemberIds) await this.membershipService.add(project.id, memberId, 'member')

        await this.planService.ensureDefaults(project.id)
        await this.activityService.record(project.id, {
            type: 'project.created',
            summary: `Project ${project.name} created`,
            entityType: 'project',
            entityId: project.id,
            payload: {
                xpertCount: project.xperts?.length ?? 0,
                // Deprecated direct capability selections are intentionally ignored.
                toolsetCount: 0,
                knowledgebaseCount: 0,
                memberCount: initialMemberIds.length
            }
        })
        return this.service.findOne(project.id, {
            relations: ['owner', 'members', 'xperts', 'copilotModel']
        })
    }
    async available({
        xpertId,
        status,
        skip,
        take,
        applicationKey,
        projectTypeKey,
        search,
        unclassified,
        manageableOnly
    }: ProjectDirectoryQuery) {
        const publicAssistantId = getPublicXpertSessionAssistantId()
        const requestedXpertId = xpertId?.trim()
        if (publicAssistantId && requestedXpertId && requestedXpertId !== publicAssistantId) {
            throw new ForbiddenException()
        }
        const effectiveXpertId = publicAssistantId ?? requestedXpertId
        if (!effectiveXpertId) {
            throw new BadRequestException(
                t('server-ai:Error.ProjectXpertIdRequired', { defaultValue: 'A Project Xpert ID is required' })
            )
        }
        const query = {
            xpertId: effectiveXpertId,
            filter: { applicationKey, projectTypeKey, search, unclassified: unclassified === 'true' },
            skip: Math.max(Number(skip) || 0, 0),
            take: Math.min(Math.max(Number(take) || 25, 1), 100)
        }
        if (publicAssistantId) return this.service.findPublicAssistantProjects(query)
        const page = await this.service.findAvailableForXpert({
            ...query,
            ...(manageableOnly === 'true' ? { manageableOnly: true } : {}),
            status
        })
        return {
            ...page,
            items: page.items.map((project) => ({
                ...runtimeProject(project),
                myRole: project.myRole,
                canEdit: project.canEdit,
                canManage: project.canManage
            }))
        }
    }
    async get(id: string) {
        const project = await this.service.findOne(id, {
            relations: ['createdBy', 'owner', 'members', 'xperts', 'copilotModel']
        })
        return runtimeProject(new XpertProjectDto(project))
    }
    async files(id: string, deepth: number, path: string) {
        const project = await this.service.findOne(id, { relations: ['createdBy'] })
        const client = await this.volumeClient
            .resolve({
                tenantId: project.tenantId,
                userId: project.ownerId,
                catalog: 'projects',
                projectId: project.id
            })
            .ensureRoot()

        return await client.list({ path, deepth })
    }
}
