import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PermissionGuard, Permissions, ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'
import { applyDecorators, CanActivate, Injectable, Type, UseGuards } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { providerActorId } from './provider-access'

@Injectable()
export class ProviderManagementGuard implements CanActivate {
    constructor(private readonly commands: CommandBus) {}
    async canActivate() {
        const organizationId = RequestContext.getOrganizationId()
        if (!organizationId) return RequestContext.hasPermission(AIPermissionsEnum.COPILOT_EDIT, false)
        const userId = providerActorId()
        const tenantId = RequestContext.currentTenantId()
        if (!userId || !tenantId || RequestContext.currentApiPrincipal()) return false
        return !!(await this.commands.execute(
            new ResolveUserOrganizationAccessCommand({ tenantId, organizationId, userId })
        ))
    }
}

/** Admission to provider configuration. Writes to existing resources also require per-provider authorization. */
export function ProviderManagement(...resourceGuards: Type<CanActivate>[]) {
    return applyDecorators(
        Permissions(AIPermissionsEnum.COPILOT_EDIT, AIPermissionsEnum.COPILOT_VIEW),
        UseGuards(PermissionGuard, ProviderManagementGuard, ...resourceGuards)
    )
}
