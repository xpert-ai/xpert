import { ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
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
        workspaceAccessService: XpertWorkspaceAccessService
    ) {
        super(repository, workspaceAccessService)
    }

    override async findOneForRuntime(
        id: string | number | FindOneOptions<Environment>,
        options?: FindOneOptions<Environment>
    ): Promise<Environment> {
        const principal = RequestContext.currentApiPrincipal()
        if (
            principal?.principalType !== 'client_secret' ||
            principal.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_XPERT
        )
            return super.findOneForRuntime(id, options)

        const denied = () => new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))
        if (
            typeof id !== 'string' ||
            !id ||
            (options && Object.keys(options).length) ||
            principal.type !== UserType.COMMUNICATION ||
            principal.isActive === false ||
            !principal.id ||
            !principal.tenantId ||
            !principal.clientSecretId ||
            principal.resourceScope?.kind !== 'assistant' ||
            !principal.resourceScope.xpertId
        )
            throw denied()

        // A public run may consume only its publication's bound environment internally.
        // This grants no workspace access, environment browsing, or caller-selected relations.
        const environment = await this.repository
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
            .andWhere('environment."tenantId" = :tenantId AND publication."tenantId" = :tenantId', {
                tenantId: principal.tenantId
            })
            .andWhere('publication.id = :assistantId', { assistantId: principal.resourceScope.xpertId })
            .andWhere('publication."organizationId" IS NOT DISTINCT FROM :organizationId', {
                organizationId: principal.requestedOrganizationId ?? null
            })
            .andWhere('environment."organizationId" IS NOT DISTINCT FROM publication."organizationId"')
            .andWhere('environment."workspaceId" IS NOT DISTINCT FROM publication."workspaceId"')
            .andWhere('publication.latest = true AND publication.active IS DISTINCT FROM false')
            .andWhere('publication."publishAt" IS NOT NULL AND publication."deletedAt" IS NULL')
            .andWhere(`COALESCE(publication.app::jsonb ->> 'enabled', 'false') = 'true'`)
            .andWhere(`COALESCE(publication.app::jsonb ->> 'public', 'false') = 'true'`)
            .andWhere('environment."isArchived" IS DISTINCT FROM true AND environment."deletedAt" IS NULL')
            .andWhere(
                `(environment."workspaceId" IS NULL OR
				(workspace.id IS NOT NULL AND workspace.status IS DISTINCT FROM 'archived'))`
            )
            .getOne()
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
