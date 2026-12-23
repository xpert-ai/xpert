jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentTenantId: () => 'tenant',
        getOrganizationId: () => 'org',
        currentUserId: () => 'owner',
        currentUser: jest.fn(),
        currentApiPrincipal: jest.fn(),
        hasPermission: jest.fn()
    }
}))
jest.mock('@xpert-ai/server-core', () => ({
    User: class User {},
    UserGroup: class UserGroup {},
    UserOrganization: class UserOrganization {}
}))
jest.mock('../xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../../plugin-resource/plugin-application-installation.entity', () => ({
    PluginApplicationInstallation: class PluginApplicationInstallation {}
}))
jest.mock('../../xpert-workspace/workspace-access.service', () => ({
    XpertWorkspaceAccessService: class XpertWorkspaceAccessService {
        getCapabilities() {
            return { canRead: true, canManage: true }
        }
    }
}))
jest.mock('i18next', () => ({ t: (key: string) => key }))

import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { DataSource, EntityManager, EntitySchema, SelectQueryBuilder } from 'typeorm'
import {
    AIPermissionsEnum,
    PermissionsEnum,
    SecretTokenBindingType,
    type IApiPrincipal,
    type XpertResolvedViewHostContext,
    UserGroupManagedByEnum,
    UserType,
    XpertTypeEnum
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { User, UserGroup, UserOrganization } from '@xpert-ai/server-core'
import { Xpert } from '../xpert.entity'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { AssistantSharingService, SetupSharingReceipt } from './sharing.service'

jest.mock('../../xpert-workspace/workspace.entity', () => ({ XpertWorkspace: class XpertWorkspace {} }))

const id = { type: 'varchar', primary: true } as const
const scopeColumns = { id, tenantId: { type: 'varchar' }, organizationId: { type: 'varchar' } } as const
const scope = { tenantId: 'tenant', organizationId: 'org' }
const nullable = { type: 'varchar', nullable: true } as const
const entities = [
    new EntitySchema<PluginApplicationInstallation>({
        name: 'PluginApplicationInstallation',
        target: PluginApplicationInstallation,
        columns: {
            ...scopeColumns,
            workspaceId: nullable,
            declaredScope: { type: 'varchar', default: 'organization' },
            resourceRefs: { type: 'simple-json', nullable: true },
            roleSharing: { type: 'simple-json', nullable: true, select: false }
        }
    }),
    new EntitySchema<User>({
        name: 'User',
        target: User,
        columns: {
            id,
            tenantId: scopeColumns.tenantId,
            type: { type: 'varchar', default: UserType.USER },
            isActive: { type: 'boolean', default: true },
            deletedAt: { type: 'datetime', deleteDate: true, nullable: true },
            email: nullable,
            firstName: nullable,
            lastName: nullable,
            username: nullable,
            imageUrl: nullable
        },
        relations: { organizations: { type: 'one-to-many', target: 'UserOrganization', inverseSide: 'user' } }
    }),
    new EntitySchema<UserOrganization>({
        name: 'UserOrganization',
        target: UserOrganization,
        columns: { ...scopeColumns, userId: { type: 'varchar' }, isActive: { type: 'boolean', default: true } },
        relations: { user: { type: 'many-to-one', target: 'User', joinColumn: { name: 'userId' } } }
    }),
    new EntitySchema<UserGroup>({
        name: 'UserGroup',
        target: UserGroup,
        columns: {
            ...scopeColumns,
            id: { type: 'uuid', primary: true, generated: 'uuid' },
            name: { type: 'varchar' },
            description: nullable,
            managedBy: nullable,
            managedEntityType: nullable,
            managedEntityId: nullable,
            createdById: nullable,
            updatedById: nullable
        },
        relations: {
            members: {
                type: 'many-to-many',
                target: 'User',
                joinTable: {
                    name: 'user_group_to_user',
                    joinColumn: { name: 'userGroupId' },
                    inverseJoinColumn: { name: 'userId' }
                }
            }
        }
    }),
    new EntitySchema({ name: 'Organization', columns: { id, name: { type: 'varchar' } } }),
    new EntitySchema<XpertWorkspace>({
        name: 'XpertWorkspace',
        target: XpertWorkspace,
        columns: { ...scopeColumns },
        relations: { members: { type: 'many-to-many', target: 'User', joinTable: true } }
    }),
    new EntitySchema<Xpert>({
        name: 'Xpert',
        target: Xpert,
        columns: {
            ...scopeColumns,
            slug: { type: 'varchar' },
            type: { type: 'varchar' },
            name: { type: 'varchar' },
            workspaceId: nullable,
            latest: { type: 'boolean', default: true },
            publishAt: { type: 'datetime', nullable: true },
            createdById: { type: 'varchar' },
            updatedById: nullable
        },
        relations: {
            workspace: { type: 'many-to-one', target: 'XpertWorkspace', joinColumn: { name: 'workspaceId' } },
            organization: { type: 'many-to-one', target: 'Organization', joinColumn: { name: 'organizationId' } },
            createdBy: { type: 'many-to-one', target: 'User', joinColumn: { name: 'createdById' } },
            userGroups: { type: 'many-to-many', target: 'UserGroup', joinTable: true }
        }
    })
]
const empty: SetupSharingReceipt = { userIds: [], groupIds: [], addedUserIds: [], addedGroupIds: [] }
const select = (userIds: string[] = [], groupIds: string[] = []) => ({ userIds, groupIds })

describe('Application setup uses the Assistant sharing ACL', () => {
    let db: DataSource, service: AssistantSharingService
    const configure = (groups = true, edit = true) => {
        jest.mocked(RequestContext.currentUser).mockReturnValue({
            id: 'owner',
            tenantId: 'tenant',
            type: UserType.USER
        })
        jest.mocked(RequestContext.hasPermission).mockImplementation(
            (permission) =>
                permission === AIPermissionsEnum.XPERT_VIEW ||
                (edit && permission === AIPermissionsEnum.XPERT_EDIT) ||
                (groups &&
                    (permission === PermissionsEnum.ORG_USERS_VIEW || permission === PermissionsEnum.ORG_USERS_EDIT))
        )
    }
    const sync = (prior: SetupSharingReceipt, next = select()) =>
        db.transaction((manager) => service.syncSetupSharing(manager, 'assistant', prior, next))
    beforeEach(async () => {
        configure()
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
        // Keep real transactions and relation writes, substituting PostgreSQL locks in SQL.js.
        jest.spyOn(EntityManager.prototype, 'query').mockImplementation(async (sql) => {
            expect(sql).toContain('pg_advisory_xact_lock')
            return []
        })
        jest.spyOn(SelectQueryBuilder.prototype, 'setLock').mockReturnThis()
        db = await new DataSource({ type: 'sqljs', entities, synchronize: true }).initialize()
        service = new AssistantSharingService(
            db.getRepository(Xpert),
            new XpertWorkspaceAccessService(db.getRepository(XpertWorkspace))
        )
        await db.getRepository('Organization').insert({ id: 'org', name: 'Organization' })
        for (const key of ['owner', 'reviewer', 'manual', 'external', 'expired', 'disabled', 'machine']) {
            await db.getRepository(User).insert({
                id: key,
                tenantId: scope.tenantId,
                email: key + '@example.test',
                isActive: key !== 'disabled',
                type: key === 'machine' ? UserType.COMMUNICATION : UserType.USER
            })
            await db.getRepository(UserOrganization).insert({
                ...scope,
                id: key,
                userId: key,
                organizationId: key === 'external' ? 'elsewhere' : scope.organizationId,
                isActive: key !== 'expired'
            })
        }
        await db.getRepository(UserGroup).insert(
            ['team', 'manual-team', 'elsewhere'].map((key) => ({
                ...scope,
                id: key,
                name: key,
                organizationId: key === 'elsewhere' ? 'elsewhere' : scope.organizationId
            }))
        )
        await db.getRepository(Xpert).insert(
            ['assistant', 'old', 'other'].map((key) => ({
                ...scope,
                id: key,
                slug: key === 'other' ? 'other' : 'assistant',
                name: key,
                type: XpertTypeEnum.Agent,
                createdById: 'owner'
            }))
        )
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await db.destroy()
    })

    const provision = async (install = true) => {
        await db.getRepository(XpertWorkspace).insert({ ...scope, id: 'workspace' })
        await db.getRepository(Xpert).update(['assistant', 'old'], { workspaceId: 'workspace', publishAt: new Date() })
        await db.getRepository(Xpert).update('old', { latest: false })
        if (!install) return
        const receipt = await sync(empty, select(['manual', 'reviewer'], ['manual-team', 'team']))
        await db.getRepository(PluginApplicationInstallation).insert({
            ...scope,
            id: 'install',
            workspaceId: 'workspace',
            roleSharing: { assistant: { ...receipt, revision: 'initial', roleKey: 'role' } }
        })
    }

    const readReceipt = async () => {
        const row = await db.getRepository(PluginApplicationInstallation).findOneOrFail({
            where: { id: 'install' },
            select: { id: true, roleSharing: true }
        })
        return row.roleSharing.assistant
    }

    it('revokes only setup additions on surviving assistants, including earlier versions', async () => {
        await provision(false)
        await service.grantUsers('assistant', ['manual'])
        await service.setGroups('assistant', ['manual-team'])
        const receipt = await sync(empty, select(['manual', 'reviewer'], ['manual-team', 'team']))
        await db.transaction((manager) =>
            service.revokeSetupSharing(manager, 'deleted-workspace', {
                assistant: { ...receipt, roleKey: 'hr', revision: 'initial' }
            })
        )
        for (const id of ['assistant', 'old']) {
            const remaining = await service.get(id)
            expect(remaining.users.map((u) => u.id)).toEqual(['manual'])
            expect(remaining.groups.map((g) => g.id)).toEqual(['manual-team'])
        }
    })

    it('skips local or already deleted assistants and refuses unauthorized external revocation', async () => {
        await provision()
        const receipt = await readReceipt()
        configure(false)
        await db.transaction((manager) =>
            service.revokeSetupSharing(manager, 'workspace', { assistant: receipt, missing: receipt })
        )
        await expect(
            db.transaction((manager) => service.revokeSetupSharing(manager, 'elsewhere', { assistant: receipt }))
        ).rejects.toBeInstanceOf(ForbiddenException)
        expect((await service.get('assistant')).users).toHaveLength(2)
    })

    it('preserves manually restored grants on a standalone assistant managed by another workspace', async () => {
        await provision()
        await db.getRepository(PluginApplicationInstallation).update('install', {
            workspaceId: 'app-workspace',
            resourceRefs: { 'role:hr': 'assistant', 'workspace:role:hr': 'workspace' }
        })
        await service.revokeUser('old', 'manual')
        await service.grantUsers('assistant', ['manual'])
        await service.setGroups('assistant', ['team'])
        await service.setGroups('old', ['team', 'manual-team'])
        const receipt = await readReceipt()
        expect(receipt.addedUserIds).toEqual(['reviewer'])
        expect(receipt.addedGroupIds).toEqual(['team'])
        await db.transaction((manager) => service.revokeSetupSharing(manager, 'app-workspace', { assistant: receipt }))
        const remaining = await service.get('assistant')
        expect(remaining.users.map((u) => u.id)).toEqual(['manual'])
        expect(remaining.groups.map((g) => g.id)).toEqual(['manual-team'])
    })

    it('orders targets by sharing lock, denies two versions of one family, and checks every resource', async () => {
        await db.getRepository(Xpert).update('other', { slug: 'aaaa' })
        await expect(service.orderedSetupTargets(db.manager, ['assistant', 'other'])).resolves.toEqual([
            'other',
            'assistant'
        ])
        await expect(service.orderedSetupTargets(db.manager, ['assistant', 'old'])).rejects.toBeInstanceOf(
            ConflictException
        )
        await db.getRepository(Xpert).update('other', { createdById: 'manual' })
        await expect(service.orderedSetupTargets(db.manager, ['assistant', 'other'])).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    const view: XpertResolvedViewHostContext = {
        ...scope,
        hostType: 'agent',
        hostId: 'assistant',
        userId: 'owner',
        workspaceId: 'workspace',
        permissions: [AIPermissionsEnum.XPERT_EDIT],
        slots: [],
        assistant: {
            instanceId: 'assistant',
            currentId: 'assistant',
            versionIds: ['assistant'],
            organizationId: scope.organizationId
        }
    }
    function session(): IApiPrincipal {
        return {
            id: 'owner',
            type: UserType.USER,
            tenantId: scope.tenantId,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            requestedUserId: 'owner',
            requestedOrganizationId: scope.organizationId,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            grantSource: { kind: 'assistant' },
            clientSecretExpiresAt: new Date(Date.now() + 60_000)
        }
    }
    it('uses live member authority for a bound settings session without granting access to other sharing APIs', async () => {
        await provision(false)
        const capabilities = jest.spyOn(XpertWorkspaceAccessService.prototype, 'getCapabilities')
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(session())
        const initial = await service.get(view)
        expect(capabilities).toHaveBeenCalledWith(expect.objectContaining({ id: 'workspace' }), {
            includePublishedRunAccess: false,
            excludeUserAssistantGrant: true
        })
        await expect(service.get('assistant')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.saveSelection('assistant', { add: ['manual'], remove: [] })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await expect(service.setupCandidates({ search: '', skip: 0 })).rejects.toBeInstanceOf(ForbiddenException)
        expect((await service.candidates(view, { search: '', skip: 0 })).items.map((m) => m.id)).toContain('reviewer')
        const groups = { groupIds: ['team'], revision: initial.groupRevision }
        await service.saveSelection(view, { add: ['reviewer'], remove: [], groups })
        const result = await service.get(view)
        expect(result.users.map((m) => m.id)).toEqual(['reviewer'])
        expect(result.groups.map((m) => m.id)).toEqual(['team'])
        configure(false)
        expect((await service.get(view)).groups).toEqual([])
        await expect(service.candidates(view, { search: '', skip: 0 }, true)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(service.saveSelection(view, { add: [], remove: ['reviewer'], groups })).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await service.saveSelection(view, { add: [], remove: ['reviewer'] })
        expect((await service.get(view)).users).toEqual([])
    })
    it('rejects foreign, expired and indirect grants and rechecks workspace and membership changes', async () => {
        await provision(false)
        const principal = jest.mocked(RequestContext.currentApiPrincipal)
        const denied = async (target = view) => {
            await expect(service.get(target)).rejects.toBeInstanceOf(ForbiddenException)
            await expect(service.candidates(target, { search: '', skip: 0 })).rejects.toBeInstanceOf(ForbiddenException)
            await expect(service.saveSelection(target, { add: ['reviewer'], remove: [] })).rejects.toBeInstanceOf(
                ForbiddenException
            )
        }
        for (const override of [
            { principalType: 'api_key' },
            { clientSecretExpiresAt: new Date(0) },
            { requestedUserId: 'other' },
            { requestedOrganizationId: 'foreign' },
            { tenantId: 'other' },
            { resourceScope: { kind: 'assistant', xpertId: 'other' } },
            { grantSource: { kind: 'project', projectId: 'p' } },
            { grantSource: { kind: 'conversation', conversationId: 'c', requesterXpertId: 'other' } },
            { clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT }
        ] satisfies Partial<IApiPrincipal>[]) {
            principal.mockReturnValue({ ...session(), ...override })
            await denied()
        }
        principal.mockReturnValue(session())
        await denied({ ...view, workspaceId: 'moved' })
        await denied({ ...view, permissions: [] })
        await db.getRepository(UserOrganization).update('owner', { isActive: false })
        await denied()
    })

    it('commits individual and group changes together, rejecting stale groups and inactive users', async () => {
        const { groupRevision: revision } = await service.get('assistant')
        await service.saveSelection('assistant', {
            add: ['reviewer'],
            remove: [],
            groups: { groupIds: ['team'], revision }
        })
        const saved = await service.get('old')
        expect(saved.users.map((user) => user.id)).toEqual(['reviewer'])
        expect(saved.groups.map((group) => group.id)).toEqual(['team'])
        await expect(
            service.saveSelection('old', { add: [], remove: ['reviewer'], groups: { groupIds: [], revision } })
        ).rejects.toThrow(ConflictException)
        await expect(
            service.saveSelection('assistant', {
                add: ['disabled'],
                remove: ['reviewer'],
                groups: { groupIds: [], revision: saved.groupRevision }
            })
        ).rejects.toThrow()
        expect(await service.get('old')).toMatchObject({ users: saved.users, groups: saved.groups })
        await service.saveSelection('old', {
            add: ['manual'],
            remove: ['reviewer'],
            groups: { groupIds: [], revision: saved.groupRevision }
        })
        expect(await service.get('assistant')).toMatchObject({ users: [{ id: 'manual' }], groups: [] })
    })

    it('locks installations before the family and protects new manual user grants across versions', async () => {
        await provision()
        jest.mocked(EntityManager.prototype.query).mockClear()
        await service.revokeUser('old', 'reviewer')
        const appLocks = jest.mocked(SelectQueryBuilder.prototype.setLock).mock
        expect(appLocks.invocationCallOrder[0]).toBeLessThan(
            jest.mocked(EntityManager.prototype.query).mock.invocationCallOrder[0]
        )
        const current = await readReceipt()
        expect(current.revision).not.toBe('initial')
        expect(current.userIds).toEqual(['manual'])
        expect(current.addedUserIds).toEqual(['manual'])
        await service.grantUsers('assistant', ['reviewer'])
        await sync(current)
        expect((await service.get('old')).users.map((user) => user.id)).toEqual(['reviewer'])
    })

    it.each(['assistant', 'directory'])('protects group grants restored through the %s page', async (source) => {
        await provision()
        if (source === 'assistant') {
            await service.setGroups('old', ['manual-team'])
            await service.setGroups('assistant', ['manual-team', 'team'])
        } else {
            await service.updateGroupAuthorizations('team', [])
            await service.updateGroupAuthorizations('team', ['assistant'])
        }
        const current = await readReceipt()
        expect(current.revision).not.toBe('initial')
        expect(current.groupIds).toEqual(['manual-team'])
        expect(current.addedGroupIds).toEqual(['manual-team'])
        await sync(current)
        expect((await service.get('old')).groups.map((group) => group.id)).toEqual(['team'])
    })

    it('removes empty receipts and rolls back receipt edits on stale user group requests', async () => {
        await provision()
        await expect(service.setGroups('assistant', [], 'stale')).rejects.toBeInstanceOf(ConflictException)
        expect((await readReceipt()).revision).toBe('initial')
        await service.setGroups('assistant', [])
        await service.revokeUser('assistant', 'manual')
        await service.revokeUser('assistant', 'reviewer')
        expect(await readReceipt()).toBeUndefined()
    })

    it('continues to support workspace Assistants without any application installation', async () => {
        await provision(false)
        await service.grantUsers('assistant', ['reviewer'])
        await service.revokeUser('assistant', 'reviewer')
        await service.setGroups('assistant', ['team'])
        await service.setGroups('assistant', [])
        expect(await service.get('assistant')).toMatchObject({ groups: [], users: [] })
    })

    it('grants both versions, respects separate sharing and only revokes additions owned by setup', async () => {
        await service.grantUsers('assistant', ['manual'])
        await service.setGroups('assistant', ['manual-team'])
        const desired = select(['manual', 'reviewer', 'reviewer'], ['team', 'manual-team'])
        const receipt = await sync(empty, desired)
        expect(receipt).toEqual({
            userIds: ['manual', 'reviewer'],
            groupIds: ['team', 'manual-team'],
            addedUserIds: ['reviewer'],
            addedGroupIds: ['team']
        })
        expect(await sync(receipt, desired)).toEqual(receipt)
        const previous = await service.get('old')
        expect(previous.users.map((x) => x.id)).toEqual(['manual', 'reviewer'])
        expect(previous.groups.map((x) => x.id).sort()).toEqual(['manual-team', 'team'])
        expect((await service.get('other')).users).toHaveLength(0)
        expect(await sync(receipt)).toEqual(empty)
        const after = await service.get('assistant')
        expect(after.users.map((x) => x.id)).toEqual(['manual'])
        expect(after.groups.map((x) => x.id)).toEqual(['manual-team'])
    })

    it('keeps marketplace grants independent after removing setup personal access', async () => {
        const receipt = await sync(empty, select(['reviewer']))
        await service.grantUsers('assistant', ['reviewer'], UserGroupManagedByEnum.XPERT_MARKETPLACE)
        await sync(receipt)
        expect((await service.get('assistant')).users.map((user) => user.id)).toEqual(['reviewer'])
    })

    it('only returns eligible members and directory groups from this organization', async () => {
        await sync(empty, select(['reviewer']))
        const recipients = await service.setupRecipients(
            ['reviewer', 'external', 'expired', 'disabled', 'machine'],
            ['team', 'elsewhere']
        )
        expect(recipients.users.map((x) => x.id)).toEqual(['reviewer'])
        expect(recipients.groups.map((x) => x.id)).toEqual(['team'])
        expect((await service.setupCandidates({ search: '', skip: 0 })).items.map((user) => user.id).sort()).toEqual([
            'manual',
            'owner',
            'reviewer'
        ])
        expect((await service.setupCandidates({ search: '', skip: 0 }, true)).items.map((group) => group.id)).toEqual([
            'manual-team',
            'team'
        ])
    })

    it('checks new recipients before altering existing grants', async () => {
        const receipt = await sync(empty, select(['manual']))
        for (const bad of ['external', 'expired', 'disabled', 'machine']) {
            await expect(sync(receipt, select(['reviewer', bad]))).rejects.toBeInstanceOf(BadRequestException)
        }
        const personal = await db
            .getRepository(UserGroup)
            .findOneByOrFail({ managedBy: UserGroupManagedByEnum.XPERT_SHARING })
        for (const bad of ['elsewhere', personal.id]) {
            await expect(sync(receipt, select(['reviewer'], [bad]))).rejects.toBeInstanceOf(BadRequestException)
        }
        expect((await service.get('assistant')).users.map((user) => user.id)).toEqual(['manual'])
    })

    it('does not reveal or modify groups without directory permission', async () => {
        const receipt = await sync(empty, select([], ['team']))
        configure(false)
        expect((await service.setupRecipients([], ['team'])).groups).toHaveLength(0)
        await expect(service.setupCandidates({ search: '', skip: 0 }, true)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sync(receipt)).rejects.toBeInstanceOf(ForbiddenException)
        expect((await sync(receipt, select(['reviewer'], ['team']))).addedGroupIds).toEqual(['team'])
    })

    it('denies setup sharing for actors without edit or resource access', async () => {
        configure(true, false)
        expect(service.setupCapabilities().canManage).toBe(false)
        await expect(service.setupCandidates({ search: '', skip: 0 })).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sync(empty, select(['reviewer']))).rejects.toBeInstanceOf(ForbiddenException)
        configure()
        await db.getRepository(Xpert).update('assistant', { createdById: 'manual' })
        await expect(sync(empty, select(['reviewer']))).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('checks authority again after taking the Assistant family lock', async () => {
        jest.mocked(EntityManager.prototype.query).mockImplementationOnce(async () => {
            configure(true, false)
            return []
        })
        await expect(sync(empty, select(['reviewer']))).rejects.toBeInstanceOf(ForbiddenException)
        expect(await db.getRepository(UserGroup).countBy({ managedBy: UserGroupManagedByEnum.XPERT_SHARING })).toBe(0)
    })

    it('reports the same membership boundary for the initial form and both recipient directories', async () => {
        await expect(service.setupDirectoryCapabilities()).resolves.toEqual({ canManage: true, canUseGroups: true })
        configure(false)
        await expect(service.setupDirectoryCapabilities()).resolves.toEqual({ canManage: true, canUseGroups: false })
        configure()
        await db.getRepository(UserOrganization).delete('owner')
        await expect(service.setupDirectoryCapabilities()).resolves.toEqual({ canManage: false, canUseGroups: false })
        for (const groups of [true, false]) {
            await expect(service.setupCandidates({ search: '', skip: 0 }, groups)).rejects.toBeInstanceOf(
                ForbiddenException
            )
        }
    })

    it('rejects inactive organization operators and non-human callers', async () => {
        jest.mocked(RequestContext.currentUser).mockReturnValue({
            id: 'owner',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION
        })
        expect(service.setupCapabilities().canManage).toBe(false)
        await expect(sync(empty, select(['reviewer']))).rejects.toBeInstanceOf(ForbiddenException)
        configure()
        await db.getRepository(UserOrganization).update('owner', { isActive: false })
        await expect(service.setupRecipients(['reviewer'], [])).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sync(empty, select(['reviewer']))).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('rolls the whole setup back if another change fails', async () => {
        await expect(
            db.transaction(async (manager) => {
                await service.syncSetupSharing(manager, 'assistant', empty, select(['reviewer'], ['team']))
                throw new Error('other role failed')
            })
        ).rejects.toThrow('other role failed')
        expect(await db.getRepository(UserGroup).countBy({ managedBy: UserGroupManagedByEnum.XPERT_SHARING })).toBe(0)
        expect((await service.get('assistant')).groups).toHaveLength(0)
    })
})
