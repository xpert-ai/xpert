import { ForbiddenException } from '@nestjs/common'
import type { CommandBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveUserOrganizationAccessCommand } from '@xpert-ai/server-core'
import { t } from 'i18next'

/** Recheck membership for each installation operation. A resource credential cannot act as its owner. */
export async function resolveTemplateInstallationScope(commands: CommandBus) {
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    const userId = RequestContext.currentUserId()
    if (!tenantId || !organizationId || !userId || RequestContext.currentApiPrincipal())
        throw new ForbiddenException(t('server-ai:Error.TemplateInstallationScope'))

    const scope = { tenantId, organizationId, userId }
    const user = await commands.execute(new ResolveUserOrganizationAccessCommand(scope))
    if (!user) throw new ForbiddenException(t('server-ai:Error.TemplateInstallationScope'))
    return { ...scope, user }
}
