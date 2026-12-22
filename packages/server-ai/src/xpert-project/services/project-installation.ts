import { ConflictException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import type { EntityManager } from 'typeorm'
import { installationBoundary } from '../../plugin-resource/application/application-scope'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'

/** Classification may predate a workspace reset. Hold the installation until the Project insert commits. */
export async function lockProjectInstallation(manager: EntityManager, id?: string | null) {
    if (!id) return
    const tenantId = RequestContext.currentTenantId()
    const organizationId = RequestContext.getOrganizationId()
    const userId = RequestContext.currentUserId()
    if (!tenantId || !organizationId || !userId)
        throw new ConflictException(t('server-ai:Error.ApplicationSetupConflict'))
    const key = { id, tenantId, organizationId, status: 'ready' as const }
    const installation = await manager.findOne(PluginApplicationInstallation, {
        select: { id: true },
        where: [
            { ...key, ...installationBoundary(organizationId) },
            { ...key, ...installationBoundary(organizationId, userId) }
        ],
        lock: { mode: 'pessimistic_read' }
    })
    if (!installation) throw new ConflictException(t('server-ai:Error.ApplicationSetupConflict'))
}
