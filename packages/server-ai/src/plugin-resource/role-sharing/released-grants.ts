// Initialization locks the installation before the Assistant family. Manual removals must use
// that same order and invalidate stale setup selections before a later manual grant can reuse them.
import { randomUUID } from 'node:crypto'
import { EntityManager } from 'typeorm'
import { applicationAssistantWorkspace } from '../application/application-assistant-workspace'
import type { Xpert } from '../../xpert/xpert.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'

export async function lockSetupReceipts(manager: EntityManager, targets: Xpert[]) {
    const workspaces = [...new Set(targets.flatMap((item) => (item.workspaceId ? [item.workspaceId] : [])))]
    if (!workspaces.length) return []
    const { tenantId, organizationId } = targets[0]
    // An application can also own grants on standalone assistants from a different workspace.
    const entries = manager.connection.options.type === 'sqljs' ? 'json_each' : 'jsonb_each_text'
    return manager
        .getRepository(PluginApplicationInstallation)
        .createQueryBuilder('app')
        .select([
            'app.id',
            'app.tenantId',
            'app.organizationId',
            'app.workspaceId',
            'app.resourceRefs',
            'app.roleSharing'
        ])
        .where({ tenantId, organizationId, declaredScope: 'organization' })
        .andWhere(
            `(app.workspaceId IN (:...workspaces) OR EXISTS (
                SELECT 1 FROM ${entries}(app."resourceRefs") ref
                WHERE ref.key LIKE 'workspace:role:%' AND ref.value IN (:...workspaces)
            ))`,
            { workspaces }
        )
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
            if (!row || assistant.workspaceId !== applicationAssistantWorkspace(app, assistant.id)) continue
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
