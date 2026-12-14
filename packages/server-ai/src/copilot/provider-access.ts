import { AIPermissionsEnum, ICopilot, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { In, IsNull, Or, Raw } from 'typeorm'
import { t } from 'i18next'

export function providerActorId(): string | null {
    const principal = RequestContext.currentApiPrincipal()
    const userDelegation =
        principal?.principalType === 'client_secret' &&
        principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
        principal.resourceScope?.kind === 'assistant'
    if ((principal && !userDelegation) || RequestContext.currentUser()?.type === UserType.COMMUNICATION) return null
    // USER_XPERT authentication restores the actual user, never the Assistant creator.
    return RequestContext.currentUserId() ?? null
}

type ProviderScope = Pick<ICopilot, 'tenantId' | 'organizationId' | 'visibility' | 'createdById'>

/** Missing visibility only occurs on legacy shared records. */
export function sharedProviderVisibility() {
    return Or(IsNull(), In(['organization', 'tenant']))
}

/** Enforce visibility before pagination, including joins to a provider's models. */
export function visibleProviderScope(organizationId = RequestContext.getOrganizationId()) {
    const actor = providerActorId()
    const tenantId = RequestContext.currentTenantId()
    if (!actor || !tenantId || !organizationId || organizationId !== RequestContext.getOrganizationId()) {
        return sharedProviderVisibility()
    }
    return Raw(
        (column) => {
            const alias = column.slice(0, column.lastIndexOf('.') + 1)
            return `(${column} IS NULL OR ${column} IN ('organization', 'tenant') OR
                (${column} = 'private' AND ${alias}createdById = :providerCreator
                 AND ${alias}organizationId = :providerOrganization AND ${alias}tenantId = :providerTenant))`
        },
        { providerCreator: actor, providerOrganization: organizationId, providerTenant: tenantId }
    )
}

export function canAccessProvider(connection: ProviderScope): boolean {
    if (connection.visibility !== 'private') {
        return (
            connection.visibility == null ||
            connection.visibility === 'organization' ||
            connection.visibility === 'tenant'
        )
    }
    return (
        !!connection.createdById &&
        connection.createdById === providerActorId() &&
        !!connection.tenantId &&
        connection.tenantId === RequestContext.currentTenantId() &&
        !!connection.organizationId &&
        connection.organizationId === RequestContext.getOrganizationId()
    )
}

export function assertProviderAccess(connection: ProviderScope) {
    if (!canAccessProvider(connection)) throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
}

/** New organization providers are private unless an editor explicitly shares them. */
export function providerVisibilityOnCreate(requested?: ICopilot['visibility']): NonNullable<ICopilot['visibility']> {
    const organization = RequestContext.getOrganizationId()
    if (organization && (requested === undefined || requested === 'private')) {
        if (providerActorId() && !RequestContext.currentApiPrincipal()) return 'private'
    } else if (RequestContext.hasPermission(AIPermissionsEnum.COPILOT_EDIT, false)) {
        if (organization && requested === 'organization') return 'organization'
        if (!organization && (requested === undefined || requested === 'tenant')) return 'tenant'
    }
    throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
}

export function assertProviderEdit(connection: ProviderScope) {
    if (
        !connection ||
        connection.tenantId !== RequestContext.currentTenantId() ||
        (connection.organizationId ?? null) !== (RequestContext.getOrganizationId() ?? null) ||
        !canAccessProvider(connection) ||
        (connection.visibility !== 'private' && !RequestContext.hasPermission(AIPermissionsEnum.COPILOT_EDIT, false))
    )
        throw new ForbiddenException(t('server-ai:Error.ProviderAccessDenied'))
}
