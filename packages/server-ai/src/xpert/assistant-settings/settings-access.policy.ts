import { ForbiddenException, Injectable } from '@nestjs/common'
import {
    AIPermissionsEnum,
    SecretTokenBindingType,
    UserType,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertService } from '../xpert.service'

@Injectable()
export class AssistantSettingsAccessPolicy {
    constructor(private readonly xperts: XpertService) {}

    /** Use the host's resource-scoped permissions for discovery without querying the Assistant again. */
    canAccess(ctx: XpertResolvedViewHostContext): boolean {
        const principal = RequestContext.currentApiPrincipal()
        return (
            ctx.hostType === 'agent' &&
            !!ctx.hostId &&
            !!ctx.userId &&
            !!ctx.tenantId &&
            !!ctx.organizationId &&
            !!ctx.workspaceId?.trim() &&
            ctx.assistant?.organizationId === ctx.organizationId &&
            ctx.tenantId === RequestContext.currentTenantId() &&
            ctx.organizationId === RequestContext.getOrganizationId() &&
            ctx.userId === RequestContext.currentUserId() &&
            ctx.permissions?.includes(AIPermissionsEnum.XPERT_EDIT) === true &&
            RequestContext.currentUser()?.type === UserType.USER &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false) &&
            (!principal ||
                (principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
                    principal.resourceScope?.kind === 'assistant' &&
                    principal.resourceScope.xpertId === ctx.hostId &&
                    principal.grantSource?.kind === 'assistant'))
        )
    }

    /** A previously resolved host is not a grant for a later read or mutation. */
    async loadAuthorizedAssistant(
        ctx: XpertResolvedViewHostContext,
        relations: string[],
        options: { allowArchived?: boolean } = {}
    ) {
        if (!this.canAccess(ctx)) throw new ForbiddenException()
        await this.xperts.assertCanAuthorById(ctx.hostId)
        const row = await this.xperts.findOneByIdWithinTenant(ctx.hostId, { relations })
        if (
            row.id !== ctx.hostId ||
            row.tenantId !== ctx.tenantId ||
            row.organizationId !== ctx.organizationId ||
            row.workspaceId !== ctx.workspaceId ||
            (!options.allowArchived && row.active === false)
        ) {
            throw new ForbiddenException()
        }
        return row
    }
}
