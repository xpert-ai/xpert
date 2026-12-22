import { BadRequestException, ConflictException } from '@nestjs/common'
import { PLUGIN_APPLICATION_INSTALLATION_STATUS as Status } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { EntityManager, IsNull, JsonContains, Repository } from 'typeorm'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import type { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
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

type SetupSharing = Pick<AssistantSharingService, 'revokeSetupSharing'>

/** The caller holds the installation lock. Projects may already have read this ID before their inserts commit. */
export async function resetApplication(manager: EntityManager, row: Installation, sharing: SetupSharing) {
    if (row.status === Status.INITIALIZING || row.updateRelease?.status === 'running') conflict()
    const { id, tenantId, organizationId, scopeKey, ownerUserId } = row
    const key = { id, tenantId, organizationId, scopeKey, ...(ownerUserId ? { ownerUserId } : {}) }
    const repository = manager.getRepository(Installation)
    // Receipts are private (select: false). Load them only for reset, without exposing them on setup responses.
    const { roleSharing } = await repository.findOneOrFail({ where: key, select: { id: true, roleSharing: true } })
    if (roleSharing) await sharing.revokeSetupSharing(manager, row.workspaceId, roleSharing)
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
            const identity = applicationInstallationIdentity({ ...row, scope: row.declaredScope })
            if (row.scopeKey !== identity.scopeKey) conflict()
            const locks: { locked: boolean }[] = await transaction.query(
                'SELECT pg_try_advisory_xact_lock(hashtextextended($1, 0)) AS locked',
                ['application-initialize:' + JSON.stringify(identity)]
            )
            if (!locks[0]?.locked || row.workspaceId !== id) conflict()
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
        if (row) await resetApplication(transaction, row, sharing)
        const result = await transaction.delete(XpertWorkspace, where)
        if (result.affected !== 1) conflict()
        return result
    })
}
