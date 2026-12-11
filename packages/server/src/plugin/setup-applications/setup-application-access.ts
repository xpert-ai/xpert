import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, PermissionsEnum } from '@xpert-ai/contracts'
import { GLOBAL_ORGANIZATION_SCOPE, RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'

export function assertSetupApplicationAccess(install = false): string {
	const organizationId = RequestContext.getOrganizationId()
	if (
		!RequestContext.currentUserId() ||
		!RequestContext.currentTenantId() ||
		RequestContext.currentApiPrincipal() ||
		!organizationId ||
		organizationId === GLOBAL_ORGANIZATION_SCOPE ||
		!RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL) ||
		(install &&
			!RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT) &&
			!RequestContext.hasPermission(PermissionsEnum.SUPER_ADMIN_EDIT))
	) {
		throw new ForbiddenException(t('server-ai:Error.ApplicationOrganizationAccessDenied'))
	}
	return organizationId
}
