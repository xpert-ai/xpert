import { QueryBus } from '@nestjs/cqrs'
import { IApiPrincipal, SecretTokenBindingType } from '@xpert-ai/contracts'
import { ApiKeyOrClientSecretAuthGuard, AuthorizationService, getEndpointAuthorization } from '@xpert-ai/server-core'
import { ExecutionContext, ForbiddenException, Injectable, Optional } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { t } from 'i18next'

// Only an explicit, per-request project decision can admit a non-interactive visitor.
@Injectable()
export class XpertProjectAuthGuard extends ApiKeyOrClientSecretAuthGuard {
    constructor(reflector: Reflector, queries: QueryBus, @Optional() authorization?: AuthorizationService) {
        super(reflector, queries, authorization)
    }

    override async canActivate(context: ExecutionContext): Promise<boolean> {
        const authenticated = await super.canActivate(context)
        if (!authenticated) return false

        const resourceKind = getEndpointAuthorization(context)?.resource?.kind
        if (resourceKind === 'project' || resourceKind === 'assistant') return true
        const principal = context.switchToHttp().getRequest<{ user?: IApiPrincipal }>().user
        assertProjectInteractivePrincipal(principal)
        return true
    }
}

export function assertProjectInteractivePrincipal(principal: IApiPrincipal | null | undefined) {
    if (
        principal?.principalType === 'client_secret' &&
        principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT
    ) {
        throw new ForbiddenException(
            t('server-ai:Error.ProjectInteractiveSessionRequired', {
                defaultValue: 'An interactive user ChatKit session is required to access Projects'
            })
        )
    }
}
