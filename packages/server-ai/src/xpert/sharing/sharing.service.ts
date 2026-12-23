// Invariants: personal shares use resource-owned groups as a private ACL storage detail. They are never
// organization directory groups. Every writer locks the Assistant family before changing relations.
import { assistantSharingLock } from './sharing-lock'
import { createHash } from 'node:crypto'
import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    Injectable,
    NotFoundException
} from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import {
    AIPermissionsEnum,
    AssistantSharingCapabilities,
    AssistantSharingState,
    AssistantSharingUser,
    PermissionsEnum,
    type XpertResolvedViewHostContext,
    UserGroupManagedByEnum,
    UserGroupManagedEntityTypeEnum,
    UserType,
    isOrganizationSharedXpertWorkspace
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { User, UserGroup, UserOrganization } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { EntityManager, In, IsNull, Not, Repository } from 'typeorm'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { lockSetupReceipts, releaseSetupGrants } from '../../plugin-resource/role-sharing/released-grants'
import type { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { Xpert } from '../xpert.entity'
import { hasSettingsSession } from '../assistant-settings/settings-session'
import { SharingSearch, SharingSelection } from './sharing.schema'

// Only the built-in settings provider supplies a resolved target. IDs from other callers
// keep the original user-session boundary, including the Studio and installation APIs.
type SharingTarget = string | XpertResolvedViewHostContext

const userFields = ['id', 'firstName', 'lastName', 'email', 'username', 'imageUrl'] as const
const publicUser = (user: AssistantSharingUser): AssistantSharingUser =>
    Object.fromEntries(userFields.map((field) => [field, user[field]]))
const publicGroup = (group: UserGroup) => ({ id: group.id, name: group.name, description: group.description })
const revision = (ids: string[]) =>
    createHash('sha256')
        .update([...new Set(ids)].sort().join(','))
        .digest('hex')
const managedSources = [UserGroupManagedByEnum.XPERT_SHARING, UserGroupManagedByEnum.XPERT_MARKETPLACE]

type Selection = { userIds: string[]; groupIds: string[] }
export type SetupSharingReceipt = Selection & { addedUserIds: string[]; addedGroupIds: string[] }

@Injectable()
export class AssistantSharingService {
    constructor(
        @InjectRepository(Xpert) private readonly repository: Repository<Xpert>,
        private readonly workspaces: XpertWorkspaceAccessService
    ) {}

    private scope(target?: SharingTarget) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        const principal = RequestContext.currentApiPrincipal()
        if (!tenantId || !organizationId || !userId || !RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW))
            this.denied()
        if (typeof target === 'object') {
            if (
                target.hostType !== 'agent' ||
                !target.hostId ||
                !target.workspaceId ||
                target.tenantId !== tenantId ||
                target.organizationId !== organizationId ||
                target.userId !== userId ||
                target.assistant?.organizationId !== organizationId ||
                !target.permissions?.includes(AIPermissionsEnum.XPERT_EDIT) ||
                !RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT) ||
                RequestContext.currentUser()?.type !== UserType.USER
            )
                this.denied()
            if (!hasSettingsSession(target)) this.denied()
        } else if (principal) this.denied()
        return { tenantId, organizationId, userId }
    }

    private denied(): never {
        throw new ForbiddenException(t('server-ai:Error.AssistantSharingForbidden'))
    }

    setupCapabilities() {
        const canManage = !!(
            RequestContext.currentTenantId() &&
            RequestContext.getOrganizationId() &&
            RequestContext.currentUserId() &&
            !RequestContext.currentApiPrincipal() &&
            RequestContext.currentUser()?.type === UserType.USER &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW) &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)
        )
        return { canManage, canUseGroups: canManage && RequestContext.hasPermission(PermissionsEnum.ORG_USERS_VIEW) }
    }

    // Installation permission can include tenant administrators without an active directory membership.
    async setupDirectoryCapabilities() {
        const capabilities = this.setupCapabilities()
        if (!capabilities.canManage) return capabilities
        const { tenantId, organizationId, userId } = this.scope()
        const member = await this.repository.manager.getRepository(UserOrganization).existsBy({
            tenantId,
            organizationId,
            userId,
            isActive: true
        })
        return member ? capabilities : { canManage: false, canUseGroups: false }
    }

    private async assertSetupDirectory(groups: boolean) {
        const capabilities = await this.setupDirectoryCapabilities()
        if (!capabilities.canManage || (groups && !capabilities.canUseGroups)) this.denied()
        return capabilities
    }

    private activeUsers(manager: EntityManager, target?: SharingTarget) {
        const { tenantId, organizationId } = this.scope(target)
        return manager
            .getRepository(User)
            .createQueryBuilder('user')
            .innerJoin(
                'user.organizations',
                'membership',
                'membership.tenantId = :tenantId AND membership.organizationId = :organizationId AND membership.isActive = true',
                { tenantId, organizationId }
            )
            .where('user.tenantId = :tenantId', { tenantId })
            .andWhere('user.deletedAt IS NULL')
            .andWhere('user.type = :humanType', { humanType: UserType.USER })
            .select(userFields.map((field) => `user.${field}`))
    }

    async load(id: string, manager = this.repository.manager) {
        return this.loadAccess(id, manager, false)
    }

    private async loadAccess(target: SharingTarget, manager: EntityManager, withDeleted: boolean) {
        const { tenantId, organizationId, userId } = this.scope(target)
        const id = typeof target === 'string' ? target : target.hostId
        const xpert = await manager.getRepository(Xpert).findOne({
            where: { id, tenantId, organizationId },
            withDeleted,
            relations: ['workspace', 'workspace.members', 'organization', 'createdBy']
        })
        if (!xpert) throw new NotFoundException(t('server-ai:Error.AssistantSharingNotFound'))
        if (typeof target !== 'string' && (xpert.workspaceId !== target.workspaceId || xpert.active === false))
            this.denied()
        const membership = await manager.getRepository(UserOrganization).findOne({
            where: { tenantId, organizationId, userId },
            select: { isActive: true }
        })
        const workspace = xpert.workspace
        const access = workspace
            ? await this.workspaces.getCapabilities(workspace, {
                  includePublishedRunAccess: false,
                  // The runtime grant cannot substitute for the user's own workspace membership.
                  ...(typeof target !== 'string' && { excludeUserAssistantGrant: true })
              })
            : null
        const canEdit = RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT)
        // A workspace administrator need not belong to the directory. An explicit suspension still wins.
        const managesWorkspace =
            workspace?.tenantId === tenantId &&
            workspace.organizationId === organizationId &&
            access?.canManage &&
            canEdit &&
            RequestContext.currentUser()?.type === UserType.USER
        if (membership ? !membership.isActive : !managesWorkspace) this.denied()
        const owner = !xpert.workspaceId && xpert.createdById === userId
        const capabilities: AssistantSharingCapabilities = {
            canViewAccess: owner || !!access?.canRead,
            canManageAccess: canEdit && (owner || !!access?.canManage),
            canUseGroups: RequestContext.hasPermission(PermissionsEnum.ORG_USERS_VIEW),
            canManageGroups: RequestContext.hasPermission(PermissionsEnum.ORG_USERS_EDIT)
        }
        if (!capabilities.canViewAccess) this.denied()
        return { xpert, capabilities }
    }

    async assertManage(id: string, manager = this.repository.manager, groups = false) {
        return this.checkManagement(id, manager, groups, false)
    }

    private async checkManagement(
        target: SharingTarget,
        manager: EntityManager,
        groups: boolean,
        withDeleted: boolean
    ) {
        const access = await this.loadAccess(target, manager, withDeleted)
        if (!access.capabilities.canManageAccess || (groups && !access.capabilities.canUseGroups)) this.denied()
        return access
    }

    private familyWhere(xpert: Xpert) {
        return xpert.slug
            ? {
                  tenantId: xpert.tenantId,
                  organizationId: xpert.organizationId,
                  slug: xpert.slug,
                  workspaceId: xpert.workspaceId ?? IsNull(),
                  type: xpert.type
              }
            : { id: xpert.id, tenantId: xpert.tenantId, organizationId: xpert.organizationId }
    }

    private async familyGroups(xpert: Xpert, manager = this.repository.manager, withDeleted = false) {
        const family = await manager
            .getRepository(Xpert)
            .find({ where: this.familyWhere(xpert), relations: ['userGroups'], withDeleted })
        const groups = [
            ...new Map(family.flatMap((row) => row.userGroups ?? []).map((group) => [group.id, group])).values()
        ].filter((group) => group.tenantId === xpert.tenantId && group.organizationId === xpert.organizationId)
        const ownedIds = new Set(family.map((row) => row.id))
        const personal = groups.filter(
            (group) =>
                managedSources.includes(group.managedBy) &&
                group.managedEntityType === UserGroupManagedEntityTypeEnum.XPERT &&
                ownedIds.has(group.managedEntityId)
        )
        return { family, personal, groups: groups.filter((group) => !group.managedBy) }
    }

    async get(target: SharingTarget): Promise<AssistantSharingState> {
        const { xpert, capabilities } = await this.loadAccess(target, this.repository.manager, false)
        const { personal, groups } = await this.familyGroups(xpert)
        const users = personal.length
            ? await this.activeUsers(this.repository.manager, target)
                  .innerJoin(
                      'user_group_to_user',
                      'recipient',
                      'recipient."userId" = user.id AND recipient."userGroupId" IN (:...personalIds)',
                      { personalIds: personal.map((group) => group.id) }
                  )
                  .distinct(true)
                  .orderBy('user.email', 'ASC')
                  .getMany()
            : []
        return {
            capabilities,
            organization: { id: xpert.organizationId, name: xpert.organization?.name ?? '' },
            users: users.map(publicUser),
            groups: capabilities.canUseGroups ? groups.map(publicGroup) : [],
            groupRevision: capabilities.canUseGroups ? revision(groups.map((group) => group.id)) : '',
            inherited: {
                creator: xpert.createdBy ? publicUser(xpert.createdBy) : undefined,
                workspace: xpert.workspace
                    ? {
                          id: xpert.workspace.id,
                          name: xpert.workspace.name,
                          organizationShared: isOrganizationSharedXpertWorkspace(xpert.workspace),
                          memberCount: new Set(
                              [
                                  xpert.workspace.ownerId,
                                  ...(xpert.workspace.members ?? []).map((user) => user.id)
                              ].filter(Boolean)
                          ).size
                      }
                    : undefined
            }
        }
    }

    async candidates(target: SharingTarget, query: SharingSearch, groups = false) {
        await this.checkManagement(target, this.repository.manager, groups, false)
        return this.directoryCandidates(query, groups, target)
    }

    async setupCandidates(query: SharingSearch, groups = false) {
        await this.assertSetupDirectory(groups)
        return this.directoryCandidates(query, groups)
    }

    private async directoryCandidates(query: SharingSearch, groups: boolean, target?: SharingTarget) {
        const { tenantId, organizationId } = this.scope(target)
        const search = query.search.replace(/[\\%_]/g, '\\$&')
        if (groups) {
            const qb = this.repository.manager
                .getRepository(UserGroup)
                .createQueryBuilder('group')
                .select(['group.id', 'group.name', 'group.description'])
                .where(
                    'group.tenantId = :tenantId AND group.organizationId = :organizationId AND group.managedBy IS NULL',
                    { tenantId, organizationId }
                )
            if (search)
                qb.andWhere('(group.name ILIKE :search OR group.description ILIKE :search)', { search: `%${search}%` })
            const [items, total] = await qb
                .orderBy('group.name', 'ASC')
                .addOrderBy('group.id', 'ASC')
                .skip(query.skip)
                .take(30)
                .getManyAndCount()
            return { items: items.map(publicGroup), total }
        }
        const qb = this.activeUsers(this.repository.manager, target).andWhere({ isActive: true })
        if (search)
            qb.andWhere(
                '(user.email ILIKE :search OR user.firstName ILIKE :search OR user.lastName ILIKE :search OR user.username ILIKE :search)',
                { search: `%${search}%` }
            )
        const [items, total] = await qb
            .orderBy('user.email', 'ASC')
            .addOrderBy('user.id', 'ASC')
            .skip(query.skip)
            .take(30)
            .getManyAndCount()
        return { items: items.map(publicUser), total }
    }

    private async recipients(manager: EntityManager, userIds: string[], groupIds: string[]) {
        const { tenantId, organizationId } = this.scope()
        const users = userIds.length
            ? await this.activeUsers(manager)
                  .andWhere({ id: In(userIds), isActive: true })
                  .getMany()
            : []
        const groups = groupIds.length
            ? await manager.getRepository(UserGroup).find({
                  where: { id: In(groupIds), tenantId, organizationId, managedBy: IsNull() }
              })
            : []
        return { users: users.map(publicUser), groups: groups.map(publicGroup) }
    }

    async setupRecipients(userIds: string[], groupIds: string[]) {
        const { canUseGroups } = await this.assertSetupDirectory(false)
        return this.recipients(this.repository.manager, userIds, canUseGroups ? groupIds : [])
    }

    async orderedSetupTargets(manager: EntityManager, ids: string[]): Promise<string[]> {
        const families = new Map<string, string>()
        for (const id of ids) {
            const { xpert } = await this.assertManage(id, manager)
            const key = assistantSharingLock(xpert)
            if (families.has(key)) throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
            families.set(key, id)
        }
        return this.orderedFamilies(families)
    }

    private orderedFamilies<T>(families: Map<string, T>): T[] {
        return [...families.entries()]
            .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
            .map(([, target]) => target)
    }

    private async lock(
        manager: EntityManager,
        xpert: Xpert,
        groups: boolean,
        withDeleted = false,
        target: SharingTarget = xpert.id
    ) {
        await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [assistantSharingLock(xpert)])
        // Recheck inside the write boundary; do not trust a prior page load or the generic XpertGuard cache.
        const current = await this.checkManagement(target, manager, groups, withDeleted)
        if (assistantSharingLock(current.xpert) !== assistantSharingLock(xpert))
            throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
        return current.xpert
    }

    private async editShares(
        target: SharingTarget,
        groups: boolean,
        action: (manager: EntityManager, xpert: Xpert, installs: PluginApplicationInstallation[]) => Promise<void>
    ) {
        return this.repository.manager.transaction(async (manager) => {
            const { xpert } = await this.checkManagement(target, manager, groups, false)
            const installs = await lockSetupReceipts(manager, [xpert])
            await action(manager, await this.lock(manager, xpert, groups, false, target), installs)
        })
    }

    async grantUsers(
        id: string,
        userIds: string[],
        source = UserGroupManagedByEnum.XPERT_SHARING,
        transaction?: EntityManager
    ) {
        const grant = async (manager: EntityManager) => {
            const xpert = await this.lock(manager, (await this.assertManage(id, manager)).xpert, false)
            const ids = [...new Set(userIds)]
            if (!ids.length) throw new BadRequestException(t('server-ai:Error.InvalidUserGroupMembers'))
            const users = await this.activeUsers(manager)
                .andWhere({ isActive: true })
                .andWhere('user.id IN (:...ids)', { ids })
                .getMany()
            if (users.length !== ids.length) throw new BadRequestException(t('server-ai:Error.InvalidUserGroupMembers'))
            const { family } = await this.familyGroups(xpert, manager)
            const { groupId } = await this.grantPersonal(manager, xpert, family, ids, source)
            return { groupId }
        }
        return transaction ? grant(transaction) : this.repository.manager.transaction(grant)
    }

    private async grantPersonal(
        manager: EntityManager,
        xpert: Xpert,
        family: Xpert[],
        ids: string[],
        source: UserGroupManagedByEnum
    ) {
        const repo = manager.getRepository(UserGroup)
        let group = await repo.findOne({
            where: {
                tenantId: xpert.tenantId,
                organizationId: xpert.organizationId,
                managedBy: source,
                managedEntityType: UserGroupManagedEntityTypeEnum.XPERT,
                managedEntityId: In(family.map((row) => row.id))
            },
            relations: ['members']
        })
        if (!group)
            group = await repo.save(
                repo.create({
                    tenantId: xpert.tenantId,
                    organizationId: xpert.organizationId,
                    managedBy: source,
                    managedEntityType: UserGroupManagedEntityTypeEnum.XPERT,
                    managedEntityId: xpert.id,
                    name: `Assistant access - ${xpert.name}`.slice(0, 100),
                    createdById: RequestContext.currentUserId(),
                    members: []
                })
            )
        const existing = new Set(group.members?.map((user) => user.id))
        const added = ids.filter((id) => !existing.has(id))
        if (added.length) await manager.createQueryBuilder().relation(UserGroup, 'members').of(group.id).add(added)
        for (const row of family) {
            if (!row.userGroups?.some((item) => item.id === group.id))
                await manager.createQueryBuilder().relation(Xpert, 'userGroups').of(row.id).add(group.id)
        }
        if (added.length) await repo.update(group.id, { updatedById: RequestContext.currentUserId() })
        return { groupId: group.id, added }
    }

    private async removePersonal(manager: EntityManager, groups: UserGroup[], ids: string[]) {
        if (!ids.length) return
        for (const group of groups) {
            await manager.createQueryBuilder().relation(UserGroup, 'members').of(group.id).remove(ids)
            await manager.getRepository(UserGroup).update(group.id, { updatedById: RequestContext.currentUserId() })
        }
    }

    async revokeUser(id: string, userId: string) {
        await this.editShares(id, false, async (manager, xpert, installs) => {
            const { personal, family } = await this.familyGroups(xpert, manager)
            await this.removePersonal(manager, personal, [userId])
            await releaseSetupGrants(manager, installs, family, { userId })
        })
    }

    /** Workspace-local assistants cascade on deletion. Revoke only setup-owned shares on surviving assistants. */
    private async setupRevocations(
        manager: EntityManager,
        workspaceId: string | null | undefined,
        receipts: NonNullable<PluginApplicationInstallation['roleSharing']>
    ) {
        const ids = Object.keys(receipts).filter(
            (id) => receipts[id].addedUserIds.length || receipts[id].addedGroupIds.length
        )
        if (!ids.length) return []
        const { tenantId, organizationId } = this.scope()
        const assistants = await manager.find(Xpert, {
            where: { tenantId, organizationId, id: In(ids) },
            select: { id: true, tenantId: true, organizationId: true, workspaceId: true, slug: true, type: true },
            withDeleted: true
        })
        // Soft-deleted versions can be restored. Include them only when removing setup grants.
        const surviving = assistants.filter((item) => !workspaceId || item.workspaceId !== workspaceId)
        const families = new Map(surviving.map((item) => [assistantSharingLock(item), item]))
        if (families.size !== surviving.length)
            throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
        const { canManage, canUseGroups } = this.setupCapabilities()
        for (const target of surviving) {
            if (!canManage || (receipts[target.id].addedGroupIds.length && !canUseGroups)) this.denied()
        }
        return this.orderedFamilies(families)
    }

    async previewSetupRevocations(
        manager: EntityManager,
        workspaceId: string,
        receipts: NonNullable<PluginApplicationInstallation['roleSharing']>
    ) {
        const targets = await this.setupRevocations(manager, workspaceId, receipts)
        for (const target of targets) {
            await this.checkManagement(target.id, manager, receipts[target.id].addedGroupIds.length > 0, true)
        }
        return targets.map(({ id }) => id)
    }

    async revokeSetupSharing(
        manager: EntityManager,
        workspaceId: string | null | undefined,
        receipts: NonNullable<PluginApplicationInstallation['roleSharing']>
    ) {
        const targets = await this.setupRevocations(manager, workspaceId, receipts)
        const { canUseGroups } = this.setupCapabilities()
        for (const target of targets) {
            const prior = receipts[target.id]
            const xpert = await this.lock(manager, target, prior.addedGroupIds.length > 0, true)
            await this.applySetupGrants(manager, xpert, prior, null, canUseGroups)
        }
    }

    /** Runs in the installation transaction. Only the grants contributed by this setup can be removed. */
    async syncSetupSharing(
        manager: EntityManager,
        id: string,
        previous: SetupSharingReceipt,
        desired: Selection
    ): Promise<SetupSharingReceipt> {
        const { canManage, canUseGroups } = this.setupCapabilities()
        const userIds = [...new Set(desired.userIds)]
        const groupIds = [...new Set(desired.groupIds)]
        const changingGroups = revision(groupIds) !== revision(previous.groupIds)
        if (!canManage || (changingGroups && !canUseGroups)) this.denied()
        const xpert = await this.lock(
            manager,
            (await this.assertManage(id, manager, changingGroups)).xpert,
            changingGroups
        )
        const { users, groups } = await this.recipients(manager, userIds, canUseGroups ? groupIds : [])
        if (users.length !== userIds.length) throw new BadRequestException(t('server-ai:Error.InvalidUserGroupMembers'))
        if (canUseGroups && groups.length !== groupIds.length)
            throw new BadRequestException(t('server-ai:Error.AssistantSharingInvalidGroups'))

        return this.applySetupGrants(manager, xpert, previous, { userIds, groupIds }, canUseGroups)
    }

    private async applySetupGrants(
        manager: EntityManager,
        xpert: Xpert,
        previous: SetupSharingReceipt,
        desired: Selection | null,
        canUseGroups: boolean
    ): Promise<SetupSharingReceipt> {
        const { userIds, groupIds } = desired ?? { userIds: [], groupIds: [] }
        const current = await this.familyGroups(xpert, manager, desired === null)
        const personal = current.personal.filter((group) => group.managedBy === UserGroupManagedByEnum.XPERT_SHARING)
        const added = userIds.length
            ? (await this.grantPersonal(manager, xpert, current.family, userIds, UserGroupManagedByEnum.XPERT_SHARING))
                  .added
            : []
        await this.removePersonal(
            manager,
            personal,
            previous.addedUserIds.filter((user) => !userIds.includes(user))
        )
        const addedUserIds = userIds.filter((user) => added.includes(user) || previous.addedUserIds.includes(user))
        if (!canUseGroups) return { userIds, groupIds, addedUserIds, addedGroupIds: previous.addedGroupIds }

        const existing = new Set(current.groups.map((group) => group.id))
        const addedGroupIds = groupIds.filter((group) => !existing.has(group) || previous.addedGroupIds.includes(group))
        const removed = previous.addedGroupIds.filter((group) => !groupIds.includes(group) && existing.has(group))
        for (const row of current.family) {
            const attached = new Set(row.userGroups?.map((group) => group.id))
            const add = groupIds.filter((group) => !attached.has(group))
            const remove = removed.filter((group) => attached.has(group))
            if (add.length || remove.length) {
                await manager.createQueryBuilder().relation(Xpert, 'userGroups').of(row.id).addAndRemove(add, remove)
                await manager.getRepository(Xpert).update(row.id, { updatedById: RequestContext.currentUserId() })
            }
        }
        return { userIds, groupIds, addedUserIds, addedGroupIds }
    }

    async getGroupAuthorizations(groupId?: string) {
        const { tenantId, organizationId } = this.scope()
        if (!RequestContext.hasPermission(PermissionsEnum.ORG_USERS_VIEW)) this.denied()
        if (
            groupId &&
            !(await this.repository.manager.getRepository(UserGroup).findOneBy({
                id: groupId,
                tenantId,
                organizationId,
                managedBy: IsNull()
            }))
        )
            throw new NotFoundException(t('server-ai:Error.AssistantSharingInvalidGroups'))
        const candidates = await this.repository.find({
            where: { tenantId, organizationId, latest: true, publishAt: Not(IsNull()) },
            relations: ['userGroups']
        })
        const items: Xpert[] = []
        for (const candidate of candidates) {
            try {
                await this.assertManage(candidate.id, this.repository.manager, true)
                items.push(candidate)
            } catch (error) {
                if (!(error instanceof ForbiddenException)) throw error
            }
        }
        return {
            items,
            selectedXpertIds: items
                .filter((item) => item.userGroups?.some((group) => group.id === groupId))
                .map((item) => item.id)
        }
    }

    async updateGroupAuthorizations(groupId: string, xpertIds: string[]) {
        if (!RequestContext.hasPermission(PermissionsEnum.ORG_USERS_EDIT)) this.denied()
        const current = await this.getGroupAuthorizations(groupId)
        const selected = new Set(xpertIds)
        if ([...selected].some((id) => !current.items.some((item) => item.id === id))) this.denied()
        const changes = current.items.filter(
            (item) => selected.has(item.id) !== current.selectedXpertIds.includes(item.id)
        )
        await this.repository.manager.transaction(async (manager) => {
            const installs = await lockSetupReceipts(
                manager,
                changes.filter((item) => !selected.has(item.id))
            )
            const locks = [...new Set(changes.map(assistantSharingLock))].sort()
            for (const key of locks) await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key])
            // Authorize every changed resource before performing the first relation write.
            const authorized: Xpert[] = []
            for (const item of changes) {
                const current = await this.assertManage(item.id, manager, true)
                if (assistantSharingLock(current.xpert) !== assistantSharingLock(item))
                    throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
                authorized.push(current.xpert)
            }
            for (const item of authorized) {
                const { family } = await this.familyGroups(item, manager)
                if (!selected.has(item.id)) await releaseSetupGrants(manager, installs, family, { groupIds: [groupId] })
                for (const row of family) {
                    const exists = row.userGroups?.some((group) => group.id === groupId)
                    const relation = manager.createQueryBuilder().relation(Xpert, 'userGroups').of(row.id)
                    if (selected.has(item.id) && !exists) await relation.add(groupId)
                    if (!selected.has(item.id) && exists) await relation.remove(groupId)
                    await manager.getRepository(Xpert).update(row.id, { updatedById: RequestContext.currentUserId() })
                }
            }
        })
        return this.getGroupAuthorizations(groupId)
    }

    async setGroups(id: string, ids: string[], expectedRevision?: string) {
        await this.editShares(id, true, async (manager, xpert, installs) => {
            await this.replaceGroups(manager, xpert, installs, ids, expectedRevision)
        })
        return (await this.get(id)).groups
    }

    private async replaceGroups(
        manager: EntityManager,
        xpert: Xpert,
        installs: PluginApplicationInstallation[],
        ids: string[],
        expectedRevision?: string
    ) {
        const unique = [...new Set(ids)]
        const groups = unique.length
            ? await manager.getRepository(UserGroup).find({
                  where: {
                      id: In(unique),
                      tenantId: xpert.tenantId,
                      organizationId: xpert.organizationId,
                      managedBy: IsNull()
                  }
              })
            : []
        if (groups.length !== unique.length)
            throw new BadRequestException(t('server-ai:Error.AssistantSharingInvalidGroups'))
        const current = await this.familyGroups(xpert, manager)
        if (expectedRevision && expectedRevision !== revision(current.groups.map((group) => group.id)))
            throw new ConflictException(t('server-ai:Error.AssistantSharingChanged'))
        const removed = current.groups.filter((group) => !unique.includes(group.id)).map((group) => group.id)
        if (removed.length) await releaseSetupGrants(manager, installs, current.family, { groupIds: removed })
        for (const row of current.family) {
            const previous = (row.userGroups ?? []).filter(
                (group) => !group.managedBy && group.organizationId === xpert.organizationId
            )
            await manager
                .createQueryBuilder()
                .relation(Xpert, 'userGroups')
                .of(row.id)
                .addAndRemove(
                    unique.filter((id) => !previous.some((group) => group.id === id)),
                    previous.filter((group) => !unique.includes(group.id)).map((group) => group.id)
                )
            await manager.getRepository(Xpert).update(row.id, { updatedById: RequestContext.currentUserId() })
        }
    }

    /** One submit, one locked family. Only explicit edits affect personal grants. */
    async saveSelection(target: SharingTarget, changes: SharingSelection) {
        await this.editShares(target, !!changes.groups, async (manager, xpert, installs) => {
            const add = [...new Set(changes.add)]
            const remove = [...new Set(changes.remove)]
            if (add.some((user) => remove.includes(user)))
                throw new BadRequestException(t('server-ai:Error.AssistantSharingInvalidInput'))
            if (changes.groups)
                await this.replaceGroups(manager, xpert, installs, changes.groups.groupIds, changes.groups.revision)
            const { family, personal } = await this.familyGroups(xpert, manager)
            if (add.length) {
                const users = await this.activeUsers(manager, target)
                    .andWhere({ isActive: true })
                    .andWhere('user.id IN (:...ids)', { ids: add })
                    .getMany()
                if (users.length !== add.length)
                    throw new BadRequestException(t('server-ai:Error.InvalidUserGroupMembers'))
                await this.grantPersonal(manager, xpert, family, add, UserGroupManagedByEnum.XPERT_SHARING)
            }
            await this.removePersonal(manager, personal, remove)
            for (const userId of remove) await releaseSetupGrants(manager, installs, family, { userId })
        })
    }
}
