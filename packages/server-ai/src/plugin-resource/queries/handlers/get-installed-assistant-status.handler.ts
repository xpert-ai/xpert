import { CommandBus, IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { PLUGIN_RESOURCE_INSTALLATION_STATUS } from '@xpert-ai/contracts'
import { In, Repository } from 'typeorm'
import { XpertWorkspaceAccessService } from '../../../xpert-workspace/workspace-access.service'
import { PluginResourceInstallation } from '../../plugin-resource-installation.entity'
import { TemplateInstallationEntity } from '../../template-installation/template-installation.entity'
import { resolveTemplateInstallationScope } from '../../template-installation/template-installation-scope'
import { GetInstalledAssistantStatusQuery } from '../get-installed-assistant-status.query'

/** Limit TypeORM's filter type to connection columns, excluding the recursive workspace graph. */
type Connection = Pick<
    PluginResourceInstallation,
    'id' | 'workspaceId' | 'tenantId' | 'organizationId' | 'enabled' | 'status'
>

/** Only the originating author can check whether an assistant's required connections are ready. */
@QueryHandler(GetInstalledAssistantStatusQuery)
export class GetInstalledAssistantStatusHandler implements IQueryHandler<GetInstalledAssistantStatusQuery> {
    constructor(
        @InjectRepository(TemplateInstallationEntity)
        private readonly installations: Repository<TemplateInstallationEntity>,
        @InjectRepository(PluginResourceInstallation)
        private readonly connections: Repository<Connection>,
        private readonly workspaces: XpertWorkspaceAccessService,
        private readonly commands: CommandBus
    ) {}

    async execute({ assistantId, keyPrefix }: GetInstalledAssistantStatusQuery) {
        const { tenantId, organizationId, userId } = await resolveTemplateInstallationScope(this.commands)
        if (!keyPrefix) return null
        const row = await this.installations.findOne({
            select: { workspaceId: true, idempotencyKey: true, pendingAuthInstallationIds: true },
            where: { tenantId, organizationId, userId, assistantId, status: 'succeeded' }
        })
        if (!row?.idempotencyKey.startsWith(keyPrefix)) return null

        await this.workspaces.assertCanAuthor(row.workspaceId)
        const ids = row.pendingAuthInstallationIds
        if (!ids.length) return { pendingAuthorizations: 0 }

        // Missing and disabled connections still require authorization.
        const ready = await this.connections.countBy({
            id: In(ids),
            workspaceId: row.workspaceId,
            tenantId,
            organizationId,
            enabled: true,
            status: PLUGIN_RESOURCE_INSTALLATION_STATUS.READY
        })
        return { pendingAuthorizations: ids.length - ready }
    }
}
