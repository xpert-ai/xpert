import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { hasPublicResourceScope } from '@xpert-ai/server-core'

/** The authenticated account or public visitor owns preferences for its authorized Assistant. */
export function isAssistantUserSession(): boolean {
    const userId = RequestContext.currentUserId()
    if (!userId) return false
    const principal = RequestContext.currentApiPrincipal()
    if (!principal) return RequestContext.currentUser()?.type === UserType.USER
    if (principal.principalType !== 'client_secret') return false
    if (hasPublicResourceScope(principal, 'assistant')) return true
    return (
        (principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT ||
            principal.clientSecretBindingType === SecretTokenBindingType.ENTERPRISE_XPERT) &&
        principal.requestedUserId === userId
    )
}
