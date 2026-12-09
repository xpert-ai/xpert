import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { IsNull, Repository } from 'typeorm'
import { t } from 'i18next'
import { PublishedXpertAccessService } from '../../xpert/published-xpert-access.service'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { XpertProjectXpertBindingService } from '../services/project-xpert-binding.service'

@Injectable()
export class ProjectDefaultAssistantService {
    constructor(
        @InjectRepository(XpertProject) private readonly projects: Repository<XpertProject>,
        private readonly access: XpertProjectAccessService,
        private readonly bindings: XpertProjectXpertBindingService,
        private readonly published: PublishedXpertAccessService
    ) {}

    async get(projectId: string): Promise<{ assistantId: string | null }> {
        const { project } = await this.access.assertCanRead(projectId)
        const linked = await this.projects.findOneOrFail({ where: this.scope(project), relations: ['xperts'] })
        const id = linked.settings?.defaultAssistantId
        if (!id) return { assistantId: null }
        const assistant = await this.bindings.resolveCurrentById(id, {
            tenantId: project.tenantId,
            organizationId: project.organizationId
        })
        // A removed or unpublished expert must never silently route to another expert.
        return { assistantId: assistant && this.bindings.contains(linked, assistant) ? assistant.id : null }
    }

    async set(projectId: string, assistantId: string): Promise<{ assistantId: string }> {
        const { project } = await this.access.assertCanManage(projectId)
        const assistant = await this.bindings.resolveCurrentById(assistantId, {
            tenantId: project.tenantId,
            organizationId: project.organizationId
        })
        if (!assistant) throw this.unavailable()
        await this.published.getAccessiblePublishedXpert(assistant.id)
        return this.projects.manager.transaction(async (manager) => {
            const repository = manager.getRepository(XpertProject)
            const where = this.scope(project)
            const locked = await repository.findOneOrFail({ where, lock: { mode: 'pessimistic_write' } })
            const linked = await repository.findOneOrFail({ where, relations: ['xperts'] })
            if (!this.bindings.contains(linked, assistant)) throw this.unavailable()
            await repository.update(where, {
                settings: { ...locked.settings, defaultAssistantId: assistant.id }
            })
            return { assistantId: assistant.id }
        })
    }

    private scope(project: XpertProject) {
        return { id: project.id, tenantId: project.tenantId, organizationId: project.organizationId ?? IsNull() }
    }

    private unavailable() {
        return new BadRequestException(
            t('server-ai:Error.ProjectDefaultAssistantUnavailable', {
                defaultValue: 'Select a published expert already bound to this Project.'
            })
        )
    }
}
