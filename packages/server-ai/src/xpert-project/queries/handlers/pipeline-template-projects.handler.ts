import { QueryHandler, type IQueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { In, IsNull, Repository } from 'typeorm'
import { agentPipelineTemplateReferenceSchema } from '@xpert-ai/contracts'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'
import { XpertProject } from '../../entities/project.entity'
import { PipelineTemplateProjectsQuery, type PipelineTemplateProjects } from '../pipeline-template-projects.query'

@QueryHandler(PipelineTemplateProjectsQuery)
export class PipelineTemplateProjectsHandler implements IQueryHandler<PipelineTemplateProjectsQuery> {
    constructor(
        private readonly access: ProjectAccessRuntimeService,
        @InjectRepository(XpertProject) private readonly projects: Repository<XpertProject>,
        @InjectRepository(ProjectPipelineBindingEntity)
        private readonly bindings: Repository<ProjectPipelineBindingEntity>
    ) {}
    async execute({ actor }: PipelineTemplateProjectsQuery): Promise<PipelineTemplateProjects> {
        const readable = await this.access.listReadable({ actor })
        if (!readable.length) return { projects: [], usages: [] }
        const scope = {
            tenantId: actor.tenantId,
            organizationId: actor.organizationId ?? IsNull(),
            projectId: In(readable.map((p) => p.projectId))
        }
        const bindings = await this.bindings.find({ where: scope })
        const projects = await this.projects.find({
            where: { id: scope.projectId, tenantId: actor.tenantId },
            relations: ['xperts']
        })
        return {
            projects: readable.map((p) => ({
                id: p.projectId,
                name: p.name,
                canManage: p.canManage,
                assistants: (projects.find((v) => v.id === p.projectId)?.xperts ?? [])
                    .filter((a) => p.assistantIds.includes(a.id))
                    .map((a) => ({ id: a.id, name: a.title || a.name }))
            })),
            usages: bindings.flatMap((b) => {
                const parsed = agentPipelineTemplateReferenceSchema.safeParse(
                    b.configuration.parameters?.pipelineTemplate
                )
                return parsed.success ? [{ projectId: b.projectId, bindingId: b.id, reference: parsed.data }] : []
            })
        }
    }
}
