// Initialization locks the installation before the Assistant family. Manual removals must use
// that same order and invalidate stale setup selections before a later manual grant can reuse them.
import { randomUUID } from 'node:crypto'
import { EntityManager, In } from 'typeorm'
import type { Xpert } from '../../xpert/xpert.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'

export async function lockSetupReceipts(manager: EntityManager, targets: Xpert[]) {
    const workspaces = [...new Set(targets.flatMap((item) => (item.workspaceId ? [item.workspaceId] : [])))]
    if (!workspaces.length) return []
    const { tenantId, organizationId } = targets[0]
    return manager
        .getRepository(PluginApplicationInstallation)
        .createQueryBuilder('app')
        .select(['app.id', 'app.tenantId', 'app.organizationId', 'app.workspaceId', 'app.roleSharing'])
        .where({ tenantId, organizationId, declaredScope: 'organization', workspaceId: In(workspaces) })
        .orderBy('app.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany()
}

export async function releaseSetupGrants(
    manager: EntityManager,
    installations: PluginApplicationInstallation[],
    family: Xpert[],
    removed: { userId?: string; groupIds?: string[] }
) {
    for (const app of installations) {
        const receipts = app.roleSharing
        if (!receipts) continue
        let changed = false
        for (const assistant of family) {
            const row = receipts[assistant.id]
            if (!row || assistant.workspaceId !== app.workspaceId) continue
            const userIds = row.userIds.filter((id) => id !== removed.userId)
            const groupIds = row.groupIds.filter((id) => !removed.groupIds?.includes(id))
            if (userIds.length === row.userIds.length && groupIds.length === row.groupIds.length) continue
            changed = true
            if (!userIds.length && !groupIds.length) delete receipts[assistant.id]
            else
                receipts[assistant.id] = {
                    roleKey: row.roleKey,
                    revision: randomUUID(),
                    userIds,
                    groupIds,
                    addedUserIds: row.addedUserIds.filter((id) => userIds.includes(id)),
                    addedGroupIds: row.addedGroupIds.filter((id) => groupIds.includes(id))
                }
        }
        if (changed) {
            const { id, tenantId, organizationId } = app
            await manager.update(
                PluginApplicationInstallation,
                { id, tenantId, organizationId },
                { roleSharing: receipts }
            )
        }
    }
}
