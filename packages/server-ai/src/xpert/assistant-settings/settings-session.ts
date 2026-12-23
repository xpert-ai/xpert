import { SecretTokenBindingType, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'

// Management reads require the signed-in user or their current, direct ChatKit session.
export function hasSettingsSession(ctx: XpertResolvedViewHostContext) {
    const principal = RequestContext.currentApiPrincipal()
    if (!principal) return true
    return (
        principal.principalType === 'client_secret' &&
        principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
        principal.resourceScope?.kind === 'assistant' &&
        principal.resourceScope.xpertId === ctx.hostId &&
        principal.grantSource?.kind === 'assistant' &&
        principal.requestedUserId === ctx.userId &&
        principal.tenantId === ctx.tenantId &&
        principal.requestedOrganizationId === ctx.organizationId &&
        principal.isActive !== false &&
        !!principal.clientSecretExpiresAt &&
        new Date(principal.clientSecretExpiresAt).getTime() > Date.now()
    )
}
