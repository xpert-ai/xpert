import { randomUUID } from 'node:crypto'
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { t } from 'i18next'
import type { EntityManager, Repository } from 'typeorm'
import type { AssistantSharingUser, AssistantSharingGroup } from '@xpert-ai/contracts'
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import {
    appointmentConflict,
    assistantRows,
    type Assignments
} from '../../assistant-appointment/assistant-appointment-policy'
import type { ResolvedApplication } from '../application/loaded-applications'
import { applicationInstallationIdentity } from '../application/application-scope'
import { detachedInstallation } from '../application/application-workspace-reset'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import type { RecipientSearch, SharingInput } from './role-sharing.schema'
import type { RoleSharingReceipts } from './receipt.schema'

type AccessRow = { users: AssistantSharingUser[]; groups: AssistantSharingGroup[]; revision: string }

@Injectable()
export class ApplicationRoleSharingService {
    constructor(
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>,
        private readonly sharing: AssistantSharingService
    ) {}

    async form(resolved: ResolvedApplication) {
        const capabilities = await this.sharing.setupDirectoryCapabilities()
        const rows: Record<string, AccessRow> = {}
        if (!capabilities.canManage) return { ...capabilities, rows }
        const installation = await this.installations.findOne({
            where: applicationInstallationIdentity(resolved.application),
            select: {
                id: true,
                tenantId: true,
                organizationId: true,
                status: true,
                workspaceId: true,
                xpertId: true,
                resourceRefs: true,
                roleSharing: true
            }
        })
        if (!installation || (await detachedInstallation(this.installations.manager, installation)))
            return { ...capabilities, rows }
        for (const { key, xpertId } of assistantRows(resolved, installation)) {
            if (!xpertId) continue
            const receipt = installation.roleSharing?.[xpertId]
            // A private or missing Assistant must not block the rest of the installation or expose a partial roster.
            const access = await this.sharing.load(xpertId).catch((error) => {
                if (error instanceof ForbiddenException || error instanceof NotFoundException) return null
                throw error
            })
            if (!access?.capabilities.canManageAccess) return { canManage: false, canUseGroups: false, rows: {} }
            if (!receipt) continue
            const recipients = await this.sharing.setupRecipients(receipt.userIds, receipt.groupIds)
            rows[key] = { ...recipients, revision: receipt.revision }
        }
        return { ...capabilities, rows }
    }

    candidates({ search, skip }: RecipientSearch, groups: boolean) {
        return this.sharing.setupCandidates({ search, skip }, groups)
    }

    /** The caller holds the installation row lock. Never derive an Assistant id from the submitted member key alone. */
    async apply(
        manager: EntityManager,
        resolved: ResolvedApplication,
        installation: PluginApplicationInstallation,
        assignments: Assignments,
        ended: string[],
        input: SharingInput | undefined,
        previous: RoleSharingReceipts = {}
    ) {
        const receipts = { ...previous }
        const targets = new Map<string, { key: string; roleKey: string | null }>()
        const members = assistantRows(resolved, installation)
        for (const [key, selection] of Object.entries(input ?? {})) {
            const id = members.find((row) => row.key === key)?.xpertId
            if (!id || !assignments[key] || (previous[id]?.revision ?? null) !== selection.revision)
                throw appointmentConflict()
            const roleKey = assignments[key].roleKey
            if (!roleKey && (selection.userIds.length || selection.groupIds.length)) throw appointmentConflict()
            targets.set(id, { key, roleKey })
        }
        for (const id of ended) if (previous[id] && !targets.has(id)) targets.set(id, { key: '', roleKey: null })
        if (!targets.size) return
        const { canManage, canUseGroups } = this.sharing.setupCapabilities()
        if (!canManage) throw new ForbiddenException(t('server-ai:Error.AssistantSharingForbidden'))
        for (const id of await this.sharing.orderedSetupTargets(manager, [...targets.keys()])) {
            const { key, roleKey } = targets.get(id)!
            const old = previous[id] ?? { userIds: [], groupIds: [], addedUserIds: [], addedGroupIds: [] }
            const next = input?.[key]
            const userIds = next?.userIds ?? []
            const groupIds =
                !canUseGroups && !ended.includes(id) && !next?.groupIds.length ? old.groupIds : (next?.groupIds ?? [])
            const receipt = await this.sharing.syncSetupSharing(manager, id, old, { userIds, groupIds })
            if (roleKey && (userIds.length || groupIds.length)) {
                receipts[id] = { ...receipt, roleKey, revision: randomUUID() }
            } else delete receipts[id]
        }
        const { id, tenantId, organizationId } = installation
        const changed = await manager.update(
            PluginApplicationInstallation,
            { id, tenantId, organizationId },
            { roleSharing: receipts }
        )
        if (changed.affected !== 1) throw appointmentConflict()
    }
}
