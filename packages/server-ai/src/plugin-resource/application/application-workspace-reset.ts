import { BadRequestException, ConflictException } from '@nestjs/common'
import { PLUGIN_APPLICATION_INSTALLATION_STATUS as Status } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { EntityManager, IsNull, JsonContains, Not, Raw, Repository } from 'typeorm'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { ActionNotificationDelivery } from '../../user-notification/channels/notification-delivery.entity'
import type { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { AppPlatformDelivery } from '../app-platform/app-platform-delivery.entity'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { applicationInstallationIdentity } from './application-scope'

function conflict(): never {
    throw new ConflictException(t('server-ai:Error.ApplicationSetupConflict'))
}

/** A retained installation has no active Workspace until prepare or initialize claims it again. */
export function pendingInitialization(row: Installation) {
    return row.status === Status.CONFIGURING && !row.workspaceId && !row.xpertId
}

/** Include soft-deleted Workspaces. A recoverable deletion must never reset the installation. */
export async function workspaceWasRemoved(workspaces: Repository<XpertWorkspace>, row: Installation) {
    if (!row?.workspaceId) return false
    const workspace = await workspaces.findOne({
        select: { id: true },
        where: { id: row.workspaceId, tenantId: row.tenantId, organizationId: row.organizationId },
        withDeleted: true
    })
    return !workspace
}

type SetupSharing = Pick<AssistantSharingService, 'revokeSetupSharing'>

async function tryLock(manager: EntityManager, key: string) {
    const result: { locked: boolean }[] = await manager.query(
        'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
        [key]
    )
    if (!result[0]?.locked) conflict()
}

/** The row lock protects the binding. The session lock also covers work between database writes. */
export async function lockApplicationLifecycle(manager: EntityManager, row: Installation) {
    const identity = applicationInstallationIdentity({ ...row, scope: row.declaredScope })
    if (row.scopeKey !== identity.scopeKey) conflict()
    await tryLock(manager, 'application-initialize:' + JSON.stringify(identity))
}

/** Check durable references while holding the same row lock used by Project writers. */
async function hasBusinessReferences(manager: EntityManager, row: Installation) {
    const scope = { tenantId: row.tenantId, organizationId: row.organizationId }
    const reference = { ...scope, installationId: row.id }
    return (
        !!row.notifications ||
        (await manager.exists(Installation, {
            where: { ...scope, id: row.id, organizationSettings: Not(IsNull()) }
        })) ||
        (await manager.exists(XpertProject, {
            where: { ...scope, applicationInstallationId: row.id },
            withDeleted: true
        })) ||
        (await manager.exists(AssistantAppointment, { where: reference })) ||
        (await manager.exists(ActionNotificationDelivery, { where: reference })) ||
        (row.declaredScope === 'organization' &&
            (await manager.exists(AppPlatformDelivery, {
                where: {
                    ...scope,
                    apps: Raw((column) => `${column} @> CAST(:app AS jsonb)`, {
                        app: JSON.stringify([{ installationId: row.id }])
                    })
                }
            })))
    )
}

/** The caller holds the installation row and lifecycle locks. Only a verified missing workspace permits recovery. */
export async function resetApplication(
    manager: EntityManager,
    row: Installation,
    sharing: SetupSharing,
    reason: 'delete' | 'recover'
) {
    if (reason === 'delete' && (row.status === Status.INITIALIZING || row.updateRelease?.status === 'running'))
        conflict()
    if (row.updateRelease?.status === 'running') await tryLock(manager, 'application-update:' + row.id)
    const { id, tenantId, organizationId, scopeKey, ownerUserId } = row
    const key = { id, tenantId, organizationId, scopeKey, ...(ownerUserId ? { ownerUserId } : {}) }
    const repository = manager.getRepository(Installation)
    // Receipts are private (select: false). Load them only for reset, without exposing them on setup responses.
    const { roleSharing } = await repository.findOneOrFail({ where: key, select: { id: true, roleSharing: true } })
    if (roleSharing) await sharing.revokeSetupSharing(manager, row.workspaceId, roleSharing)
    if (!(await hasBusinessReferences(manager, row))) {
        const removed = await repository.delete(key)
        if (removed.affected !== 1) conflict()
        return 'deleted'
    }
    await manager.update(
        AssistantAppointment,
        { tenantId, organizationId, installationId: id, endsAt: IsNull() },
        { endsAt: new Date(), updatedById: RequestContext.currentUserId() }
    )
    const cleared = {
        status: Status.CONFIGURING,
        workspaceId: null,
        xpertId: null,
        knowledgebaseIds: null,
        resourceRefs: null,
        roleSharing: null,
        updateRelease: null,
        operationId: null,
        errorCode: null,
        errorMessage: null
    }
    const result = await repository.update(key, cleared)
    if (result.affected !== 1) conflict()
    Object.assign(row, cleared)
    return 'retained'
}

/** The initializer already owns the session lock. Only compensate its own newly created workspace. */
export async function rollbackCreatedWorkspace(
    workspaces: Repository<XpertWorkspace>,
    installation: Installation,
    workspaceId: string
) {
    const { id, tenantId, organizationId, pluginName, appName } = installation
    const ownerId = RequestContext.currentUserId()
    if (
        !id ||
        !tenantId ||
        !organizationId ||
        !ownerId ||
        installation.status !== Status.INITIALIZING ||
        workspaceId !== installation.workspaceId
    )
        return false
    const result = await workspaces.delete({
        id: workspaceId,
        tenantId,
        organizationId,
        ownerId,
        settings: JsonContains({ system: { kind: 'plugin-app', pluginName, appName, applicationInstallationId: id } })
    })
    return result.affected === 1
}

/** Hard deletion and reset commit together. The same advisory key excludes initialization and updates. */
export async function deleteApplicationWorkspace(
    manager: EntityManager,
    workspace: XpertWorkspace,
    sharing: SetupSharing
) {
    const { id, tenantId, organizationId } = workspace
    const owner = workspace.settings?.system
    if (
        !tenantId ||
        !organizationId ||
        tenantId !== RequestContext.currentTenantId() ||
        organizationId !== RequestContext.getOrganizationId() ||
        owner?.kind !== 'plugin-app' ||
        !owner.pluginName ||
        !owner.appName
    )
        conflict()
    return manager.transaction(async (transaction) => {
        // Direct initialization commits the workspace before it writes installation.workspaceId.
        // Older workspaces may only have the reverse binding.
        const installationId = owner.applicationInstallationId
        const row = await transaction.findOne(Installation, {
            where: { tenantId, organizationId, ...(installationId ? { id: installationId } : { workspaceId: id }) },
            lock: { mode: 'pessimistic_write' }
        })
        if (installationId && !row) conflict()
        if (row) {
            if (
                owner.pluginName !== row.pluginName ||
                owner.appName !== row.appName ||
                (owner.applicationInstallationId && owner.applicationInstallationId !== row.id) ||
                (row.declaredScope === 'personal' && row.ownerUserId !== workspace.ownerId)
            )
                conflict()
            await lockApplicationLifecycle(transaction, row)
            if (row.workspaceId !== id) conflict()
        }
        const where = { id, tenantId, organizationId }
        const current = await transaction.findOne(XpertWorkspace, {
            where,
            lock: { mode: 'pessimistic_write' }
        })
        const system = current?.settings?.system
        if (
            system?.kind !== 'plugin-app' ||
            system.pluginName !== owner.pluginName ||
            system.appName !== owner.appName ||
            system.applicationInstallationId !== owner.applicationInstallationId ||
            current.ownerId !== workspace.ownerId
        )
            conflict()
        if (
            await transaction.exists(XpertProject, {
                where: { tenantId, organizationId, workspaceId: id },
                withDeleted: true
            })
        )
            throw new BadRequestException(t('server-ai:Error.ApplicationWorkspaceProjectInUse'))
        if (row) await resetApplication(transaction, row, sharing, 'delete')
        const result = await transaction.delete(XpertWorkspace, where)
        if (result.affected !== 1) conflict()
        return result
    })
}
