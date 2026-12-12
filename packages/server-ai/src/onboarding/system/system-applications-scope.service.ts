// Setup resolves the persisted default organization; browser selection cannot choose its owner.
// Recheck it on every request, including resumes and configuration writes.
import { CanActivate, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { t } from 'i18next'
import { AIPermissionsEnum, IUser, SetupApplicationsContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { Organization, ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'

@Injectable()
export class SystemApplicationsScopeService {
    constructor(
        @InjectRepository(Organization) private readonly organizations: Repository<Organization>,
        private readonly commands: CommandBus
    ) {}

    async context(): Promise<SetupApplicationsContext> {
        const tenantId = RequestContext.currentTenantId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !userId || RequestContext.currentApiPrincipal()) {
            throw new ForbiddenException(t('server-ai:Error.ApplicationUserRequired'))
        }
        const organizations = await this.organizations.find({
            where: { tenantId, isDefault: true },
            take: 2
        })
        if (organizations.length !== 1) {
            throw new NotFoundException(t('server-ai:Error.SetupApplicationsDefaultOrganizationUnavailable'))
        }
        const organization = organizations[0]
        const user = await this.commands.execute<ResolveUserOrganizationAccessCommand, IUser | null>(
            new ResolveUserOrganizationAccessCommand({ tenantId, userId, organizationId: organization.id })
        )
        if (!user) throw new ForbiddenException(t('server-ai:Error.ApplicationOrganizationAccessDenied'))
        return { organization }
    }

    async assertScope() {
        const { organization } = await this.context()
        if (RequestContext.getOrganizationId() !== organization.id) {
            throw new ForbiddenException(t('server-ai:Error.SetupApplicationsDefaultOrganizationRequired'))
        }
        if (!RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)) {
            throw new ForbiddenException(t('server-ai:Error.ApplicationOrganizationAccessDenied'))
        }
    }
}

@Injectable()
export class SystemApplicationsGuard implements CanActivate {
    constructor(private readonly scope: SystemApplicationsScopeService) {}
    async canActivate() {
        await this.scope.assertScope()
        return true
    }
}
