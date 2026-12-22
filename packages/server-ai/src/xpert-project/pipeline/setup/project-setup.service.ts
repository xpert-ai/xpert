import { ConflictException, ForbiddenException, HttpException, Injectable } from '@nestjs/common'
import {
    type ProjectSetupConfirmInput,
    type ProjectSetupCreateInput,
    type ProjectSetupApplyInput,
    type ProjectSetupPipelineResult,
    type ProjectSetupCreateResult,
    type ProjectSetupResult,
    type ProjectSetupPreviewInput,
    type ProjectSetupNewPreviewInput,
    projectSetupCreateResultSchema
} from '@xpert-ai/contracts'
import { type EntityManager } from 'typeorm'
import { withAppPlatformProjectLimit } from '../../../shared/app-platform-resource-policy'
import { XpertProject } from '../../entities/project.entity'
import { XpertProjectActivity } from '../../entities/project-activity.entity'
import { XpertProjectPlan } from '../../entities/project-plan.entity'
import { XpertProjectMilestone } from '../../entities/project-milestone.entity'
import { insertProjectMembers } from '../../services/project-creation'
import { XpertProjectContentService } from '../../services/project-content.service'
import { withProjectProvisioning } from '../../services/purge/project-purge-receipt'
import { ProjectPipelineCatalogService } from '../configuration/pipeline-catalog.service'
import { pipelineDigest } from '../persistence/pipeline-identity'
import { ProjectSetupPreviewService, setupActor } from './setup-preview.service'
import { configurationId, setupId } from './setup-selection'

import type { CreationDetails } from './setup-creation'
type Resolution = Awaited<ReturnType<ProjectSetupPreviewService['resolve']>>
function assertFresh(input: ProjectSetupConfirmInput, { preview, installationId }: Resolution) {
    if (
        !installationId ||
        !preview.previewDigest ||
        preview.previewDigest !== input.previewDigest ||
        pipelineDigest(input.appointmentIds) !== pipelineDigest(preview.appointmentIds)
    )
        throw new ConflictException('PREVIEW_STALE')
}

async function defaults(manager: EntityManager, project: XpertProject, count: number) {
    const identity = {
        tenantId: project.tenantId,
        organizationId: project.organizationId,
        projectId: project.id,
        createdById: project.ownerId
    }
    const plans = manager.getRepository(XpertProjectPlan)
    const plan = await plans.save(
        plans.create({
            ...identity,
            name: 'Default plan',
            description: 'Project delivery plan',
            status: 'active',
            view: 'board',
            order: 0
        })
    )
    const milestones = manager.getRepository(XpertProjectMilestone)
    await milestones.save(
        milestones.create({ ...identity, planId: plan.id, name: 'Uncategorized', status: 'planned', order: 0 })
    )
    const activities = manager.getRepository(XpertProjectActivity)
    await activities.save(
        activities.create({
            ...identity,
            type: 'project.created',
            summary: 'Project ' + project.name + ' created',
            entityType: 'project',
            entityId: project.id,
            payload: { xpertCount: count, memberCount: 0, toolsetCount: 0, knowledgebaseCount: 0 }
        })
    )
}

@Injectable()
export class ProjectPipelineSetupService {
    constructor(
        private readonly resolver: ProjectSetupPreviewService,
        private readonly content: XpertProjectContentService,
        private readonly catalog: ProjectPipelineCatalogService
    ) {}
    options(type: ProjectSetupPreviewInput['projectType']) {
        return this.resolver.options(type)
    }
    async preview(input: ProjectSetupPreviewInput | ProjectSetupNewPreviewInput, projectId?: string) {
        return (await this.resolver.resolve(input, projectId)).preview
    }
    async apply(projectId: string, input: ProjectSetupApplyInput): Promise<ProjectSetupResult> {
        const { tenantId, organizationId } = setupActor()
        return this.resolver.projects.manager.transaction(async (manager) => {
            await manager.findOneOrFail(XpertProject, {
                where: { id: projectId, tenantId, organizationId },
                lock: { mode: 'pessimistic_write' }
            })
            const resolved = await this.resolver.resolve(input, projectId, manager)
            assertFresh(input, resolved)
            const { preview, installationId, additions } = resolved
            if (preview.requiresInstallationLink && !input.confirmInstallationLink)
                throw new ConflictException('INSTALLATION_UNRESOLVED')
            if (additions.length)
                await manager
                    .createQueryBuilder()
                    .relation(XpertProject, 'xperts')
                    .of(projectId)
                    .add(additions.map((x) => x.id))
            if (additions.length || preview.requiresInstallationLink)
                await manager
                    .getRepository(XpertProject)
                    .update(
                        { id: projectId, tenantId, organizationId },
                        { applicationInstallationId: installationId, updatedAt: new Date() }
                    )
            return { projectId, addedCount: additions.length, installationLinked: preview.requiresInstallationLink }
        })
    }

    async create(input: ProjectSetupCreateInput & CreationDetails): Promise<ProjectSetupCreateResult> {
        const actor = setupActor()
        const projectId = setupId(actor, input.requestId)
        const repository = this.resolver.projects
        return withProjectProvisioning(repository.manager, { projectId, xpertId: input.entryXpertId }, async () => {
            const committed = await withAppPlatformProjectLimit(repository, () =>
                repository.manager.transaction(async (manager) => {
                    const resolved = await this.resolver.resolve(input, undefined, manager)
                    assertFresh(input, resolved)
                    const { type, additions, installationId, preview } = resolved
                    if (!preview.initialPipeline?.expectedConfigurationDigest)
                        throw new ConflictException('PREVIEW_STALE')
                    const project = repository.create({
                        id: projectId,
                        name: input.name,
                        status: 'active',
                        isPublic: false,
                        description: input.description,
                        settings: { instruction: '', managementMode: input.managementMode ?? 'simple' },
                        tenantId: actor.tenantId,
                        organizationId: actor.organizationId,
                        ownerId: actor.userId,
                        createdById: actor.userId,
                        ...input.projectType,
                        applicationInstallationId: installationId,
                        projectTypeSnapshot: {
                            applicationTitle: type.applicationTitle,
                            title: type.title,
                            binding: type.binding
                        }
                    })
                    try {
                        await insertProjectMembers(manager, project, additions)
                    } catch (error) {
                        if (error && typeof error === 'object' && 'code' in error && error.code === '23505')
                            throw new ConflictException('PROJECT_SETUP_CONFLICT')
                        throw error
                    }
                    project.xperts = additions
                    await defaults(manager, project, additions.length)
                    return { project, initial: preview.initialPipeline }
                })
            )
            const result = { projectId, addedCount: committed.project.xperts.length, installationLinked: true }
            try {
                await this.content.initialize(committed.project)
            } catch {
                return {
                    ...result,
                    initializationPending: true,
                    pipeline: { status: 'not_attempted', issue: { code: 'INITIALIZATION_PENDING' } }
                }
            }
            const pipeline = await this.configure(input, projectId, committed.initial)
            const response = { ...result, initializationPending: false, pipeline }
            projectSetupCreateResultSchema.parse(response)
            return response
        })
    }

    private async configure(
        input: ProjectSetupCreateInput,
        projectId: string,
        initial: NonNullable<Resolution['preview']['initialPipeline']>
    ): Promise<ProjectSetupPipelineResult> {
        const context = { projectId, actor: setupActor() }
        let receipt: Awaited<ReturnType<ProjectPipelineCatalogService['configure']>>
        try {
            receipt = await this.catalog.configure(
                context,
                {
                    requestId: configurationId(projectId, input.requestId),
                    contributionKey: input.choice.contributionKey,
                    templateRef: input.choice.templateRef,
                    appointmentIds: input.appointmentIds,
                    ...initial.settings
                },
                true
            )
        } catch (error) {
            if (error instanceof ForbiddenException) throw error
            if (error instanceof HttpException && [400, 409, 422].includes(error.getStatus()))
                return { status: 'rejected', issue: { code: 'CONFIGURATION_REJECTED' } }
            return { status: 'unknown', issue: { code: 'CONFIGURATION_UNCONFIRMED' } }
        }
        if (receipt.bindingId !== initial.expectedBindingId)
            return { status: 'rejected', issue: { code: 'CONFIGURATION_CONFLICT' } }
        try {
            const saved = await this.catalog.binding(context, initial.expectedBindingId, { protocol: 3 })
            const { template, binding } = saved.configuration
            if (
                saved.id === initial.expectedBindingId &&
                saved.revision === receipt.revision &&
                pipelineDigest({ template, binding }) === initial.expectedConfigurationDigest
            )
                return {
                    status: 'configured',
                    bindingId: saved.id,
                    revision: saved.revision,
                    definitionDigest: receipt.definitionDigest
                }
        } catch (error) {
            if (error instanceof ForbiddenException) throw error
        }
        return { status: 'unknown', issue: { code: 'CONFIGURATION_UNCONFIRMED' } }
    }
}
