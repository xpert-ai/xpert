import { ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { getEndpointAuthorization } from '@xpert-ai/server-core'
import {
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectPermissionGuard
} from '../../xpert-project/guards'

/** Client-secret authentication replaces the scope headers. Retain explicit selectors only to detect conflicts. */
@Injectable()
export class InteractiveProjectAuthGuard extends XpertProjectAuthGuard {
    override async canActivate(context: ExecutionContext) {
        const request = context.switchToHttp().getRequest<{ headers: Record<string, string | string[] | undefined> }>()
        const tenant = request.headers['tenant-id']
        const organization = request.headers['organization-id']
        if (!(await super.canActivate(context))) return false
        const principal = RequestContext.currentApiPrincipal()
        if (!principal) return true
        if (
            (tenant !== undefined && tenant !== principal.tenantId) ||
            (organization !== undefined && organization !== principal.requestedOrganizationId)
        )
            throw new ForbiddenException()
        // The existing public Assistant directory has a separate resource authorization decision.
        if (
            getEndpointAuthorization(context) &&
            (principal.clientSecretBindingType === SecretTokenBindingType.PUBLIC ||
                principal.clientSecretBindingType === SecretTokenBindingType.PUBLIC_XPERT)
        )
            return true
        if (
            principal.principalType !== 'client_secret' ||
            principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
            principal.type !== UserType.USER ||
            principal.resourceScope?.kind !== 'assistant' ||
            !principal.resourceScope.xpertId ||
            !principal.id ||
            !principal.tenantId
        )
            throw new ForbiddenException()
        return true
    }
}

/** Reuse the same feature and permission decisions as the project management routes. */
@Injectable()
export class InteractiveProjectPermissionGuard {
    constructor(
        private readonly feature: XpertProjectFeatureGuard,
        private readonly permission: XpertProjectPermissionGuard
    ) {}
    async canActivate(context: ExecutionContext) {
        return (await this.feature.canActivate()) && this.permission.canActivate(context)
    }
}
