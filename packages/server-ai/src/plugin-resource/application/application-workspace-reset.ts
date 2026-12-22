import { BadRequestException, ConflictException } from '@nestjs/common'
import { PLUGIN_APPLICATION_INSTALLATION_STATUS as Status } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { EntityManager, IsNull, Not, Raw, Repository } from 'typeorm'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { ActionNotificationDelivery } from '../../user-notification/channels/notification-delivery.entity'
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
    if (!row?.workspaceId || row.status === Status.INITIALIZING || row.updateRelease?.status === 'running') return false
    const workspace = await workspaces.findOne({
        select: { id: true },
        where: { id: row.workspaceId, tenantId: row.tenantId, organizationId: row.organizationId },
        withDeleted: true
    })
    return !workspace
}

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
        (await manager.existsBy(AssistantAppointment, reference)) ||
        (await manager.existsBy(ActionNotificationDelivery, reference)) ||
        (await manager.existsBy(AppPlatformDelivery, {
            ...scope,
            apps: Raw((column) => `${column} @> CAST(:boundApp AS jsonb)`, {
                boundApp: JSON.stringify([{ installationId: row.id }])
            })
        }))
    )
}

/** Caller holds the installation row lock. Never delete a shared resource by its reference. */
export async function resetApplication(manager: EntityManager, row: Installation, reuse = false) {
    if (row.status === Status.INITIALIZING || row.updateRelease?.status === 'running') conflict()
    const { id, tenantId, organizationId, scopeKey, ownerUserId } = row
    const key = { id, tenantId, organizationId, scopeKey, ...(ownerUserId ? { ownerUserId } : {}) }
    const repository = manager.getRepository(Installation)
    if (!reuse && !(await hasBusinessReferences(manager, row))) {
        await repository.delete(key)
        return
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
    await repository.update(key, cleared)
    Object.assign(row, cleared)
}

/** Recheck the old binding after preflight, before reusing its ID for explicit reinitialization. */
export async function resetRemovedWorkspace(repository: Repository<Installation>, previous: Installation) {
    await repository.manager.transaction(async (manager) => {
        const { id, tenantId, organizationId, workspaceId, scopeKey } = previous
        const row = await manager.findOne(Installation, {
            where: { id, tenantId, organizationId, workspaceId, scopeKey },
            lock: { mode: 'pessimistic_write' }
        })
        if (!row || !(await workspaceWasRemoved(manager.getRepository(XpertWorkspace), row))) conflict()
        await resetApplication(manager, row, true)
    })
}

/** Hard deletion and reset commit together. The same advisory key excludes initialization and updates. */
export async function deleteApplicationWorkspace(manager: EntityManager, workspace: XpertWorkspace) {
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
        const row = await transaction.findOne(Installation, {
            where: { tenantId, organizationId, workspaceId: id },
            lock: { mode: 'pessimistic_write' }
        })
        if (row) {
            if (
                owner.pluginName !== row.pluginName ||
                owner.appName !== row.appName ||
                (owner.applicationInstallationId && owner.applicationInstallationId !== row.id) ||
                (row.declaredScope === 'personal' && row.ownerUserId !== workspace.ownerId)
            )
                conflict()
            const identity = applicationInstallationIdentity({ ...row, scope: row.declaredScope })
            if (row.scopeKey !== identity.scopeKey) conflict()
            const locks: { locked: boolean }[] = await transaction.query(
                'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
                ['application-initialize:' + JSON.stringify(identity)]
            )
            if (!locks[0]?.locked) conflict()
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
        if (row) await resetApplication(transaction, row)
        const result = await transaction.delete(XpertWorkspace, where)
        if (result.affected !== 1) conflict()
        return result
    })
}
