// Organization entry always uses the authenticated current scope. Never replace it
// with the tenant default or infer management responsibility from the user's role name.
import { ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { AIPermissionsEnum, IUser } from '@xpert-ai/contracts'
import { GLOBAL_ORGANIZATION_SCOPE, RequestContext } from '@xpert-ai/plugin-sdk'
import { Organization, ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'
import { Repository } from 'typeorm'
import { t } from 'i18next'
import { userHasPermission } from '../../shared/service-operation'

@Injectable()
export class OrganizationOnboardingScopeService {
    constructor(
        private readonly commands: CommandBus,
        @InjectRepository(Organization) private readonly organizations: Repository<Organization>
    ) {}

    async context(manageApplications = false) {
        const tenantId = RequestContext.currentTenantId(),
            organizationId = RequestContext.getOrganizationId(),
            userId = RequestContext.currentUserId()
        if (
            !tenantId ||
            !organizationId ||
            organizationId === GLOBAL_ORGANIZATION_SCOPE ||
            !userId ||
            RequestContext.currentApiPrincipal()
        )
            throw new ForbiddenException(t('server-ai:Error.EntryOnboardingForbidden'))
        const user = await this.commands.execute<ResolveUserOrganizationAccessCommand, IUser | null>(
            new ResolveUserOrganizationAccessCommand({ tenantId, organizationId, userId })
        )
        const organization =
            user && (await this.organizations.findOneBy({ id: organizationId, tenantId, isActive: true }))
        if (!user || !organization) throw new ForbiddenException(t('server-ai:Error.EntryOnboardingForbidden'))
        const canManageApplications = userHasPermission(user, AIPermissionsEnum.APPLICATION_INSTALL)
        if (manageApplications && !canManageApplications)
            throw new ForbiddenException(t('server-ai:Error.EntryOnboardingForbidden'))
        return {
            tenantId,
            organizationId,
            userId,
            organization,
            canManageApplications,
            canCreateBosi: userHasPermission(user, AIPermissionsEnum.XPERT_EDIT)
        }
    }
}
