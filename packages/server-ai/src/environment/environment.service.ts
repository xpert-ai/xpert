import { AuthorizationService } from '@xpert-ai/server-core'
import { assistantEnvironmentAccess } from '../authorization/assistant-session'
import { requireAssistantPublication } from '../xpert/shared/assistant-publication-binding'
import { ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { t } from 'i18next'
import { FindOneOptions, IsNull, Repository } from 'typeorm'
import { XpertWorkspaceAccessService, XpertWorkspaceBaseService } from '../xpert-workspace'
import { Environment } from './environment.entity'

@Injectable()
export class EnvironmentService extends XpertWorkspaceBaseService<Environment> {
    private readonly logger = new Logger(EnvironmentService.name)

    constructor(
        @InjectRepository(Environment)
        readonly repository: Repository<Environment>,
        workspaceAccessService: XpertWorkspaceAccessService,
        private readonly authorization?: AuthorizationService
    ) {
        super(repository, workspaceAccessService)
    }

    override async findOneForRuntime(
        id: string | number | FindOneOptions<Environment>,
        options?: FindOneOptions<Environment>
    ): Promise<Environment> {
        const binding = await assistantEnvironmentAccess(this.authorization)
        if (!binding) return super.findOneForRuntime(id, options)

        const denied = () => new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        if (typeof id !== 'string' || !id || (options && Object.keys(options).length)) throw denied()

        // Only the exact environment referenced by the live publication can be consumed at runtime.
        const query = this.repository
            .createQueryBuilder('environment')
            .innerJoin('xpert', 'publication', 'publication."environmentId" = environment.id')
            .leftJoin(
                'xpert_workspace',
                'workspace',
                `workspace.id = environment."workspaceId"
				AND workspace."tenantId" = environment."tenantId"
				AND workspace."organizationId" IS NOT DISTINCT FROM environment."organizationId"`
            )
            .where('environment.id = :environmentId', { environmentId: id })
            .andWhere('environment."tenantId" = publication."tenantId"')
            .andWhere('environment."organizationId" IS NOT DISTINCT FROM publication."organizationId"')
            .andWhere('environment."workspaceId" IS NOT DISTINCT FROM publication."workspaceId"')
            .andWhere('environment."isArchived" IS DISTINCT FROM true AND environment."deletedAt" IS NULL')
            .andWhere(
                `(environment."workspaceId" IS NULL OR
				(workspace.id IS NOT NULL AND workspace.status IS DISTINCT FROM 'archived'))`
            )
        requireAssistantPublication(query, binding)
        const environment = await query.getOne()
        if (!environment) throw denied()
        return environment
    }

    async setAsDefault(id: string) {
        const env = await this.findOne(id)
        if (env.isDefault) {
            return
        }
        const { items } = await this.findAll({ where: { workspaceId: env.workspaceId, isDefault: true } })
        for await (const other of items) {
            await this.update(other.id, { isDefault: false })
        }
        await this.update(env.id, { isDefault: true })
    }

    async getDefaultByWorkspace(workspaceId: string) {
        const { items } = await this.findAll({
            where: [
                { workspaceId, isDefault: true, isArchived: false },
                { workspaceId, isDefault: true, isArchived: IsNull() }
            ]
        })
        if (items.length > 0) {
            return items[0]
        } else {
            this.logger.warn(`No default environment found for workspaceId: ${workspaceId}`)
            return null
        }
    }
}
