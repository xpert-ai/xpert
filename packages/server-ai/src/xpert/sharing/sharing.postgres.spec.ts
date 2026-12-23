jest.mock('@xpert-ai/plugin-sdk', () => ({
    ...jest.requireActual('@xpert-ai/plugin-sdk'),
    RequestContext: {
        currentTenantId: jest.fn(),
        getOrganizationId: jest.fn(),
        currentUserId: jest.fn(),
        currentUser: jest.fn(),
        currentApiPrincipal: jest.fn(),
        hasPermission: jest.fn(),
        isTenantScope: () => false
    }
}))
jest.mock('../../xpert-project/entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('../../assistant-appointment/assistant-appointment.entity', () => ({
    AssistantAppointment: class AssistantAppointment {}
}))
jest.mock('../xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../../xpert-workspace/workspace.entity', () => ({ XpertWorkspace: class XpertWorkspace {} }))
jest.mock('i18next', () => ({ t: (key: string) => key }))
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { createProjectWithAssistants } from '../../xpert-project/services/project-creation'
import { lockProjectInstallation } from '../../xpert-project/services/project-installation'
import { XpertProjectXpertBindingService } from '../../xpert-project/services/project-xpert-binding.service'
import { ActionNotificationDelivery } from '../../user-notification/channels/notification-delivery.entity'
import { AppPlatformDelivery } from '../../plugin-resource/app-platform/app-platform-delivery.entity'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import {
    deleteApplicationWorkspace,
    lockApplicationLifecycle,
    resetApplication,
    rollbackCreatedWorkspace,
    workspaceWasRemoved
} from '../../plugin-resource/application/application-workspace-reset'
import { applicationInstallationIdentity } from '../../plugin-resource/application/application-scope'
import { ApplicationInitializationLocks } from '../../plugin-resource/application/application-initialization-locks'
import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { DataSource, EntitySchema } from 'typeorm'
import {
    IUserOrganization,
    PermissionsEnum,
    AIPermissionsEnum,
    UserType,
    SecretTokenBindingType,
    XpertTypeEnum,
    UserGroupManagedByEnum,
    UserGroupManagedEntityTypeEnum
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { User, UserGroup, UserOrganization } from '@xpert-ai/server-core'
import { Xpert } from '../xpert.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { PublishedXpertAccessService } from '../published-access/index'
import { AssistantSharingService } from './sharing.service'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'

const postgres = process.env.XPERT_SHARING_TEST_DATABASE_URL ? describe : describe.skip
const schema = `sharing_${randomUUID().replace(/-/g, '')}`
const tenant = randomUUID(),
    org = randomUUID(),
    otherOrg = randomUUID()
const owner = randomUUID(),
    member = randomUUID(),
    editor = randomUUID(),
    foreign = randomUUID(),
    inactive = randomUUID(),
    deleted = randomUUID()
const workspace = randomUUID(),
    assistant = randomUUID(),
    oldVersion = randomUUID(),
    unrelated = randomUUID(),
    group = randomUUID()
const scopeColumns = {
    id: { type: 'uuid', primary: true, generated: 'uuid' },
    tenantId: { type: 'uuid' },
    organizationId: { type: 'uuid', nullable: true }
} as const

postgres('assistant sharing and runtime boundaries on PostgreSQL', () => {
    let db: DataSource,
        sharing: AssistantSharingService,
        runtime: PublishedXpertAccessService,
        access: XpertWorkspaceAccessService
    const actor = (id: string, groups = false, manageWorkspaces = false) => {
        jest.mocked(RequestContext.currentUserId).mockReturnValue(id)
        jest.mocked(RequestContext.currentUser).mockReturnValue({ id, tenantId: tenant, type: UserType.USER })
        jest.mocked(RequestContext.hasPermission).mockImplementation(
            (permission) =>
                [AIPermissionsEnum.XPERT_VIEW, AIPermissionsEnum.XPERT_EDIT, AIPermissionsEnum.CHAT_VIEW].includes(
                    permission as AIPermissionsEnum
                ) ||
                (manageWorkspaces && permission === AIPermissionsEnum.XPERT_WORKSPACE_MANAGE) ||
                (groups &&
                    [PermissionsEnum.ORG_USERS_VIEW, PermissionsEnum.ORG_USERS_EDIT].includes(
                        permission as PermissionsEnum
                    ))
        )
    }
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: process.env.XPERT_SHARING_TEST_DATABASE_URL,
            schema,
            extra: { options: `-c search_path=${schema},public` },
            entities: [
                new EntitySchema<ActionNotificationDelivery>({
                    name: 'ActionNotificationDelivery',
                    target: ActionNotificationDelivery,
                    tableName: 'action_notification_delivery',
                    columns: { ...scopeColumns, installationId: { type: 'uuid' } }
                }),
                new EntitySchema<AppPlatformDelivery>({
                    name: 'AppPlatformDelivery',
                    target: AppPlatformDelivery,
                    tableName: 'app_platform_delivery',
                    columns: {
                        ...scopeColumns,
                        userId: { type: 'uuid', nullable: true },
                        apps: { type: 'jsonb' },
                        configuration: { type: 'jsonb', nullable: true },
                        readyAt: { type: 'timestamptz', nullable: true }
                    }
                }),
                new EntitySchema<XpertProject>({
                    name: 'XpertProject',
                    target: XpertProject,
                    tableName: 'xpert_project',
                    columns: {
                        ...scopeColumns,
                        workspaceId: { type: 'uuid', nullable: true },
                        applicationInstallationId: { type: 'uuid', nullable: true }
                    }
                }),
                new EntitySchema<AssistantAppointment>({
                    name: 'AssistantAppointment',
                    target: AssistantAppointment,
                    tableName: 'assistant_appointment',
                    columns: {
                        ...scopeColumns,
                        installationId: { type: 'uuid' },
                        endsAt: { type: 'timestamptz', nullable: true },
                        updatedById: { type: 'uuid', nullable: true }
                    }
                }),
                new EntitySchema<PluginApplicationInstallation>({
                    name: 'PluginApplicationInstallation',
                    target: PluginApplicationInstallation,
                    tableName: 'plugin_application_installation',
                    columns: {
                        ...scopeColumns,
                        archivedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
                        workspaceId: { type: 'text', nullable: true },
                        scopeKey: { type: 'text' },
                        ownerUserId: { type: 'uuid', nullable: true },
                        organizationSettings: { type: 'jsonb', nullable: true, select: false },
                        notifications: { type: 'jsonb', nullable: true },
                        status: { type: 'text' },
                        xpertId: { type: 'text', nullable: true },
                        knowledgebaseIds: { type: 'jsonb', nullable: true },
                        updateRelease: { type: 'jsonb', nullable: true },
                        operationId: { type: 'text', nullable: true },
                        errorCode: { type: 'text', nullable: true },
                        errorMessage: { type: 'text', nullable: true },
                        resourceRefs: { type: 'jsonb', nullable: true },
                        pluginName: { type: 'text' },
                        appName: { type: 'text' },
                        declaredScope: { type: 'varchar', default: 'organization' },
                        roleSharing: { type: 'jsonb', nullable: true, select: false }
                    }
                }),
                new EntitySchema<User>({
                    name: 'User',
                    target: User,
                    tableName: 'user',
                    columns: {
                        id: { type: 'uuid', primary: true },
                        tenantId: { type: 'uuid' },
                        type: { type: 'varchar', default: 'user' },
                        isActive: { type: 'boolean', default: true },
                        email: { type: 'varchar' },
                        firstName: { type: 'varchar', nullable: true },
                        lastName: { type: 'varchar', nullable: true },
                        username: { type: 'varchar', nullable: true },
                        imageUrl: { type: 'varchar', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true }
                    },
                    relations: {
                        organizations: { type: 'one-to-many', target: 'UserOrganization', inverseSide: 'user' }
                    }
                }),
                new EntitySchema<IUserOrganization>({
                    name: 'UserOrganization',
                    target: UserOrganization,
                    tableName: 'user_organization',
                    columns: {
                        ...scopeColumns,
                        userId: { type: 'uuid' },
                        isActive: { type: 'boolean', default: true }
                    },
                    relations: { user: { type: 'many-to-one', target: 'User', joinColumn: { name: 'userId' } } }
                }),
                new EntitySchema({
                    name: 'Organization',
                    tableName: 'organization',
                    columns: { id: { type: 'uuid', primary: true }, name: { type: 'varchar' } }
                }),
                new EntitySchema<UserGroup>({
                    name: 'UserGroup',
                    target: UserGroup,
                    tableName: 'user_group',
                    columns: {
                        ...scopeColumns,
                        name: { type: 'varchar' },
                        description: { type: 'varchar', nullable: true },
                        managedBy: { type: 'varchar', nullable: true },
                        managedEntityType: { type: 'varchar', nullable: true },
                        managedEntityId: { type: 'uuid', nullable: true },
                        createdById: { type: 'uuid', nullable: true },
                        updatedById: { type: 'uuid', nullable: true }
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
                new EntitySchema<XpertWorkspace>({
                    name: 'XpertWorkspace',
                    target: XpertWorkspace,
                    tableName: 'xpert_workspace',
                    columns: {
                        ...scopeColumns,
                        name: { type: 'varchar' },
                        ownerId: { type: 'uuid' },
                        status: { type: 'varchar', nullable: true },
                        settings: { type: 'json', nullable: true }
                    },
                    relations: { members: { type: 'many-to-many', target: 'User', joinTable: true } }
                }),
                new EntitySchema<Xpert>({
                    name: 'Xpert',
                    target: Xpert,
                    tableName: 'xpert',
                    columns: {
                        ...scopeColumns,
                        name: { type: 'varchar' },
                        slug: { type: 'varchar' },
                        type: { type: 'varchar' },
                        workspaceId: { type: 'uuid', nullable: true },
                        businessAreaId: { type: 'uuid', nullable: true },
                        userId: { type: 'uuid', nullable: true },
                        active: { type: 'boolean', default: true },
                        createdById: { type: 'uuid' },
                        updatedById: { type: 'uuid', nullable: true },
                        publishAt: { type: 'timestamptz', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
                        latest: { type: 'boolean', default: true },
                        version: { type: 'varchar', nullable: true },
                        options: { type: 'jsonb', nullable: true },
                        app: { type: 'jsonb', nullable: true }
                    },
                    relations: {
                        workspace: {
                            type: 'many-to-one',
                            target: 'XpertWorkspace',
                            joinColumn: { name: 'workspaceId' }
                        },
                        organization: {
                            type: 'many-to-one',
                            target: 'Organization',
                            joinColumn: { name: 'organizationId' }
                        },
                        createdBy: { type: 'many-to-one', target: 'User', joinColumn: { name: 'createdById' } },
                        userGroups: {
                            type: 'many-to-many',
                            target: 'UserGroup',
                            joinTable: {
                                name: 'xpert_to_user_group',
                                joinColumn: { name: 'xpertId' },
                                inverseJoinColumn: { name: 'userGroupId' }
                            }
                        }
                    }
                })
            ]
        }).initialize()
        await db.query(`CREATE SCHEMA "${schema}"`)
        await db.synchronize()
        await db.query(
            `CREATE TABLE role_permission ("roleId" uuid, "tenantId" uuid, permission text, enabled boolean)`
        )
        await db.query(`ALTER TABLE "user" ADD COLUMN "roleId" uuid`)
        await db.query(
            `ALTER TABLE organization ADD COLUMN "tenantId" uuid, ADD COLUMN "isActive" boolean DEFAULT true`
        )
        await db.query(
            `CREATE TABLE business_area_access_grant (id uuid PRIMARY KEY, "tenantId" uuid NOT NULL, "organizationId" uuid NOT NULL, "businessAreaId" uuid NOT NULL, "subjectType" varchar NOT NULL, "userId" uuid, "userGroupId" uuid, role varchar NOT NULL)`
        )
        await db.query('CREATE TABLE business_area (id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid)')
        access = new XpertWorkspaceAccessService(db.getRepository(XpertWorkspace))
        sharing = new AssistantSharingService(db.getRepository(Xpert), access)
        runtime = new PublishedXpertAccessService(db.getRepository(Xpert), access)
    })
    afterAll(async () => {
        if (db?.isInitialized) {
            await db.query(`DROP SCHEMA "${schema}" CASCADE`)
            await db.destroy()
        }
    })
    beforeEach(async () => {
        await db.query(
            `TRUNCATE "${schema}".xpert, "${schema}".user_group, "${schema}".xpert_workspace, "${schema}"."user", "${schema}".organization CASCADE`
        )
        await db.query(
            `TRUNCATE "${schema}".plugin_application_installation, "${schema}".xpert_project, "${schema}".assistant_appointment`
        )
        await db.query('TRUNCATE business_area_access_grant, action_notification_delivery, app_platform_delivery')
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(tenant)
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(org)
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
        actor(owner)
        await db.getRepository('Organization').save([
            { id: org, name: 'Organization' },
            { id: otherOrg, name: 'Other' }
        ])
        for (const id of [owner, member, editor, foreign, inactive, deleted]) {
            await db.getRepository(User).save({
                id,
                tenantId: tenant,
                email: `${id}@example.test`,
                deletedAt: id === deleted ? new Date() : null
            })
            await db.getRepository(UserOrganization).save({
                tenantId: tenant,
                organizationId: id === foreign ? otherOrg : org,
                userId: id,
                isActive: id !== inactive
            })
        }
        await db.getRepository(XpertWorkspace).save({
            id: workspace,
            tenantId: tenant,
            organizationId: org,
            name: 'Workspace',
            ownerId: owner,
            members: [{ id: editor }]
        })
        for (const id of [assistant, oldVersion, unrelated])
            await db.getRepository(Xpert).save({
                id,
                tenantId: tenant,
                organizationId: org,
                name: 'Assistant',
                slug: id === unrelated ? 'other' : 'assistant',
                type: XpertTypeEnum.Agent,
                workspaceId: workspace,
                createdById: owner,
                publishAt: new Date(),
                latest: id !== oldVersion
            })
        await db.getRepository(UserGroup).save({
            id: group,
            tenantId: tenant,
            organizationId: org,
            name: 'Team',
            members: [{ id: member }, { id: inactive }]
        })
    })
    const count = (id = assistant) => runtime.countAccessiblePublishedXperts({ id })

    describe('dedicated application workspace reset', () => {
        const pluginName = 'example'
        const appName = 'recruitment'
        const scope = { tenantId: tenant, organizationId: org }
        async function prepare(initializing = false) {
            const installationId = randomUUID()
            const dedicated = await db.getRepository(XpertWorkspace).save({
                ...scope,
                name: 'Application',
                ownerId: owner,
                settings: {
                    system: { kind: 'plugin-app', pluginName, appName, applicationInstallationId: installationId }
                }
            })
            const installs = db.getRepository(PluginApplicationInstallation)
            await installs.insert({
                ...scope,
                id: installationId,
                pluginName,
                appName,
                scopeKey: org,
                workspaceId: initializing ? null : dedicated.id,
                status: initializing ? 'initializing' : 'ready',
                resourceRefs: { 'role:hr': assistant, 'workspace:role:hr': workspace }
            })
            return {
                installationId,
                installs,
                dedicated,
                remove: () => deleteApplicationWorkspace(db.manager, dedicated, sharing)
            }
        }

        function createProject(applicationInstallationId: string, id?: string) {
            const repository = db.getRepository(XpertProject)
            return createProjectWithAssistants(
                {
                    repository,
                    bindings: new XpertProjectXpertBindingService(db.getRepository(Xpert), repository),
                    create: jest.fn(),
                    initialize: jest.fn()
                },
                { applicationInstallationId, id, name: 'Example' },
                []
            )
        }

        it.each(['settings', 'notifications', 'delivery', 'platform', 'ended appointment'])(
            'archives the installation for %s alone',
            async (kind) => {
                const { remove, installs, installationId } = await prepare()
                const reference = { ...scope, installationId }
                if (kind === 'settings')
                    await installs.update(installationId, {
                        organizationSettings: { revision: 1, members: {}, queries: {} }
                    })
                if (kind === 'notifications')
                    await installs.update(installationId, {
                        notifications: { schemaVersion: 2, revision: 1, channels: {} }
                    })
                if (kind === 'delivery') await db.getRepository(ActionNotificationDelivery).insert(reference)
                if (kind === 'platform')
                    await db.getRepository(AppPlatformDelivery).insert({
                        ...scope,
                        apps: [{ key: appName, installationId, status: 'ready', attempts: 1 }]
                    })
                if (kind === 'ended appointment')
                    await db.getRepository(AssistantAppointment).insert({ ...reference, endsAt: new Date() })
                await remove()
                expect(await installs.existsBy({ id: installationId })).toBe(false)
                const row = await installs.findOneOrFail({
                    where: { id: installationId },
                    withDeleted: true,
                    select: {
                        archivedAt: true,
                        id: true,
                        status: true,
                        workspaceId: true,
                        organizationSettings: true,
                        notifications: true
                    }
                })
                expect(row).toMatchObject({ archivedAt: expect.any(Date), workspaceId: null })
                if (kind === 'settings') expect(row.organizationSettings?.revision).toBe(1)
                if (kind === 'notifications') expect(row.notifications?.revision).toBe(1)
            }
        )

        it('deletes an unused installation when its empty dedicated workspace is removed', async () => {
            actor(owner, true)
            const { remove, installs, installationId, dedicated } = await prepare()
            await installs.update(installationId, { status: 'configuring', resourceRefs: { workspace: dedicated.id } })
            await remove()
            expect(await installs.exists({ where: { id: installationId }, withDeleted: true })).toBe(false)
        })

        it('resets a referenced application and preserves its project and ID', async () => {
            actor(owner, true)
            const { remove, installs, installationId } = await prepare()
            const projects = db.getRepository(XpertProject)
            const project = await createProject(installationId)
            await remove()
            expect(await projects.existsBy({ id: project.id, applicationInstallationId: installationId })).toBe(true)
            expect(await installs.findOneBy({ id: installationId })).toBeNull()
            const row = await installs.findOneOrFail({ where: { id: installationId }, withDeleted: true })
            expect(row).toMatchObject({ workspaceId: null, resourceRefs: null, archivedAt: expect.any(Date) })
        })

        it('revokes setup grants on a soft-deleted external assistant before it can be restored', async () => {
            actor(owner, true)
            const { remove, installs, installationId } = await prepare()
            await db.getRepository(AssistantAppointment).insert({ ...scope, installationId, endsAt: null })
            const receipt = await db.transaction((manager) =>
                sharing.syncSetupSharing(
                    manager,
                    assistant,
                    { userIds: [], groupIds: [], addedUserIds: [], addedGroupIds: [] },
                    { userIds: [member], groupIds: [group] }
                )
            )
            await installs.update(installationId, {
                roleSharing: { [assistant]: { ...receipt, roleKey: 'hr', revision: randomUUID() } }
            })
            await db.getRepository(Xpert).softDelete([assistant, oldVersion])
            await expect(sharing.get(assistant)).rejects.toMatchObject({ status: 404 })
            actor(owner, false)
            await expect(remove()).rejects.toBeInstanceOf(ForbiddenException)
            actor(owner, true)
            await remove()
            expect(
                (await db.getRepository(AssistantAppointment).findOneByOrFail({ installationId })).endsAt
            ).toBeInstanceOf(Date)
            expect(await installs.findOneOrFail({ where: { id: installationId }, withDeleted: true })).toMatchObject({
                archivedAt: expect.any(Date)
            })
            await db.getRepository(Xpert).restore([assistant, oldVersion])
            actor(member)
            expect(await count()).toBe(0)
            expect(await count(oldVersion)).toBe(0)
        })

        it('releases only setup grants and rolls back a reset without group authority', async () => {
            actor(owner, true)
            const { installationId, installs, dedicated, remove } = await prepare()
            await sharing.grantUsers(assistant, [editor])
            await db.getRepository(AssistantAppointment).insert({ ...scope, installationId, endsAt: null })
            const receipt = await db.transaction((manager) =>
                sharing.syncSetupSharing(
                    manager,
                    assistant,
                    { userIds: [], groupIds: [], addedUserIds: [], addedGroupIds: [] },
                    { userIds: [member, editor], groupIds: [group] }
                )
            )
            const roleSharing = { [assistant]: { ...receipt, roleKey: 'hr', revision: randomUUID() } }
            await installs.update(installationId, { roleSharing })
            const read = () =>
                installs.findOneOrFail({
                    where: { id: installationId },
                    withDeleted: true,
                    select: { roleSharing: true, status: true, workspaceId: true, archivedAt: true }
                })
            actor(member)
            expect(await count()).toBe(1)
            actor(owner, false)
            await expect(remove()).rejects.toBeInstanceOf(ForbiddenException)
            expect(await read()).toMatchObject({ roleSharing, status: 'ready', workspaceId: dedicated.id })
            expect(await db.getRepository(XpertWorkspace).existsBy({ id: dedicated.id })).toBe(true)
            actor(owner, true)
            await remove()
            expect(await read()).toMatchObject({ roleSharing: null, workspaceId: null })
            expect((await sharing.get(assistant)).users.map((item) => item.id)).toEqual([editor])
            actor(member)
            expect(await count()).toBe(0)
            expect(await count(oldVersion)).toBe(0)
        })

        it('protects a standalone grant restored manually after the application added it', async () => {
            actor(owner, true)
            const { installationId, installs, remove } = await prepare()
            const receipt = await db.transaction((manager) =>
                sharing.syncSetupSharing(
                    manager,
                    assistant,
                    { userIds: [], groupIds: [], addedUserIds: [], addedGroupIds: [] },
                    { userIds: [member], groupIds: [] }
                )
            )
            await installs.update(installationId, {
                roleSharing: { [assistant]: { ...receipt, roleKey: 'hr', revision: randomUUID() } }
            })
            await sharing.revokeUser(oldVersion, member)
            await sharing.grantUsers(assistant, [member])
            await remove()
            actor(member)
            expect(await count()).toBe(1)
        })

        it('rejects deletion before the initializing session has saved the reverse binding', async () => {
            const { remove, dedicated } = await prepare(true)
            const identity = applicationInstallationIdentity({ pluginName, appName, scope: 'organization' })
            await new ApplicationInitializationLocks(db).run(JSON.stringify(identity), async () => {
                await expect(remove()).rejects.toBeInstanceOf(ConflictException)
            })
            expect(await db.getRepository(XpertWorkspace).existsBy({ id: dedicated.id })).toBe(true)
        })

        it('allows the initializer to compensate only the workspace it created while holding the lock', async () => {
            const { installationId, installs, dedicated, remove } = await prepare()
            const identity = applicationInstallationIdentity({ pluginName, appName, scope: 'organization' })
            const workspaces = db.getRepository(XpertWorkspace)
            await new ApplicationInitializationLocks(db).run(JSON.stringify(identity), async () => {
                await expect(remove()).rejects.toBeInstanceOf(ConflictException)
                const ready = await installs.findOneByOrFail({ id: installationId })
                expect(await rollbackCreatedWorkspace(workspaces, ready, dedicated.id)).toBe(false)
                await installs.update(installationId, { status: 'initializing' })
                const row = await installs.findOneByOrFail({ id: installationId })
                const wrong = Object.assign(new PluginApplicationInstallation(), row, { id: randomUUID() })
                expect(await rollbackCreatedWorkspace(workspaces, wrong, dedicated.id)).toBe(false)
                expect(await rollbackCreatedWorkspace(workspaces, row, dedicated.id)).toBe(true)
                expect(await installs.existsBy({ id: installationId, status: 'initializing' })).toBe(true)
            })
        })

        it('recovers interrupted work only after the live update lock is released', async () => {
            const { installationId, installs, dedicated } = await prepare()
            await db.getRepository(XpertWorkspace).delete(dedicated.id)
            await db.getRepository(AssistantAppointment).insert({ ...scope, installationId, endsAt: null })
            await installs.update(installationId, {
                status: 'degraded',
                updateRelease: {
                    status: 'running',
                    operationId: randomUUID(),
                    updatedAt: new Date().toISOString(),
                    errorCode: null,
                    receipt: null
                }
            })
            const recover = () =>
                db.transaction(async (manager) => {
                    const row = await manager.findOneOrFail(PluginApplicationInstallation, {
                        where: { ...scope, id: installationId },
                        lock: { mode: 'pessimistic_write' }
                    })
                    expect(await workspaceWasRemoved(manager.getRepository(XpertWorkspace), row)).toBe(true)
                    await lockApplicationLifecycle(manager, row)
                    return resetApplication(manager, row, sharing, 'recover')
                })
            await db.transaction(async (manager) => {
                await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
                    'application-update:' + installationId
                ])
                await expect(recover()).rejects.toBeInstanceOf(ConflictException)
                expect((await installs.findOneByOrFail({ id: installationId })).workspaceId).toBe(dedicated.id)
            })
            await expect(recover()).resolves.toBe('archived')
            expect(await installs.findOneOrFail({ where: { id: installationId }, withDeleted: true })).toMatchObject({
                archivedAt: expect.any(Date),
                status: 'configuring',
                workspaceId: null,
                updateRelease: null
            })
        })

        it('keeps project writes within the current organization and personal owner', async () => {
            const { installationId, installs } = await prepare()
            await installs.update(installationId, {
                declaredScope: 'personal',
                scopeKey: `personal:${org}:${owner}`,
                ownerUserId: owner
            })
            actor(member)
            await expect(createProject(installationId)).rejects.toBeInstanceOf(ConflictException)
            actor(owner)
            jest.mocked(RequestContext.getOrganizationId).mockReturnValue(otherOrg)
            await expect(createProject(installationId)).rejects.toBeInstanceOf(ConflictException)
            jest.mocked(RequestContext.getOrganizationId).mockReturnValue(org)
            await expect(createProject(installationId)).resolves.toMatchObject({
                applicationInstallationId: installationId
            })
        })

        it('rejects a stale installation read before reset for both project creation paths', async () => {
            const { remove, installationId } = await prepare()
            await remove()
            await expect(createProject(installationId)).rejects.toBeInstanceOf(ConflictException)
            await expect(createProject(installationId, randomUUID())).rejects.toBeInstanceOf(ConflictException)
            expect(await db.getRepository(XpertProject).count()).toBe(0)
        })

        it('waits for an in-flight project insert before choosing whether to keep the ID', async () => {
            const { remove, installationId, installs } = await prepare()
            const writer = db.createQueryRunner()
            await writer.connect()
            await writer.startTransaction()
            try {
                await lockProjectInstallation(writer.manager, installationId)
                const removing = remove()
                await writer.manager
                    .getRepository(XpertProject)
                    .insert({ ...scope, applicationInstallationId: installationId })
                await writer.commitTransaction()
                await removing
                expect(
                    await installs.findOneOrFail({ where: { id: installationId }, withDeleted: true })
                ).toMatchObject({ archivedAt: expect.any(Date) })
                await expect(createProject(installationId)).rejects.toBeInstanceOf(ConflictException)
            } finally {
                if (writer.isTransactionActive) await writer.rollbackTransaction()
                await writer.release()
            }
        })
    })

    it('allows the resource manager to share personally without any organization user permission; shares grant runtime only', async () => {
        expect((await sharing.get(assistant)).capabilities).toMatchObject({
            canManageAccess: true,
            canUseGroups: false
        })
        const candidates = await sharing.candidates(assistant, { search: '', skip: 0 })
        expect(candidates.items.map((user) => user.id).sort()).toEqual([owner, member, editor].sort())
        expect(candidates.items[0]).not.toHaveProperty('tenantId')
        await sharing.grantUsers(assistant, [member])
        actor(member)
        expect(await count()).toBe(1)
        expect(await count(oldVersion)).toBe(1)
        expect(await count(unrelated)).toBe(0)
        await expect(access.assertCanAuthor(workspace)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sharing.grantUsers(assistant, [editor])).rejects.toBeInstanceOf(ForbiddenException)
        const caps = await access.getAccess(workspace)
        expect(caps.capabilities).toMatchObject({ canRead: false, canWrite: false, canManage: false, canRun: true })
        actor(owner)
        await sharing.revokeUser(assistant, member)
        actor(member)
        expect(await count()).toBe(0)
        expect(await count(oldVersion)).toBe(0)
    })
    it.each([foreign, inactive, deleted])(
        'rejects foreign, inactive and deleted recipients atomically',
        async (invalid) => {
            await expect(sharing.grantUsers(assistant, [member, invalid])).rejects.toBeInstanceOf(BadRequestException)
            actor(member)
            expect(await count()).toBe(0)
        }
    )
    it('allows management outside the directory only for the specific workspace, keeping recipients scoped', async () => {
        await db.getRepository(UserOrganization).delete({ userId: owner, organizationId: org })
        actor(owner, true)
        const initial = await sharing.get(assistant)
        expect(initial.capabilities).toMatchObject({ canViewAccess: true, canManageAccess: true })
        const candidates = await sharing.candidates(assistant, { search: '', skip: 0 })
        expect(candidates.items.map((item) => item.id).sort()).toEqual([member, editor].sort())
        expect((await sharing.candidates(assistant, { search: '', skip: 0 }, true)).items).toContainEqual(
            expect.objectContaining({ id: group })
        )
        for (const invalid of [owner, inactive, foreign, deleted]) {
            await expect(
                sharing.saveSelection(assistant, { add: [member, invalid], remove: [] })
            ).rejects.toBeInstanceOf(BadRequestException)
        }
        expect((await sharing.get(assistant)).users).toHaveLength(0)
        await sharing.saveSelection(assistant, {
            add: [member],
            remove: [],
            groups: { groupIds: [group], revision: initial.groupRevision }
        })
        expect((await sharing.get(assistant)).users).toEqual([expect.objectContaining({ id: member })])
        await sharing.saveSelection(assistant, { add: [], remove: [member] })
        expect((await sharing.get(assistant)).users).toHaveLength(0)
        await db.getRepository(XpertWorkspace).update(workspace, { ownerId: editor })
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sharing.saveSelection(assistant, { add: [member], remove: [] })).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })
    it('requires effective management on the target workspace and excludes disabled recipients', async () => {
        actor(foreign, false, true)
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
        await db.getRepository(XpertWorkspace).update(workspace, {
            settings: { access: { visibility: 'organization-shared' } }
        })
        expect((await sharing.get(assistant)).capabilities).toMatchObject({
            canManageAccess: true,
            canUseGroups: false
        })
        await expect(sharing.candidates(assistant, { search: '', skip: 0 }, true)).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await db.getRepository(User).update(member, { isActive: false })
        const people = await sharing.candidates(assistant, { search: '', skip: 0 })
        expect(people.items.map((item) => item.id).sort()).toEqual([owner, editor].sort())
        await expect(sharing.saveSelection(assistant, { add: [member], remove: [] })).rejects.toBeInstanceOf(
            BadRequestException
        )
        jest.mocked(RequestContext.currentUser).mockReturnValue({
            id: foreign,
            tenantId: tenant,
            type: UserType.COMMUNICATION
        })
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('does not grant access to suspended managers, non-member editors or administrators from another scope', async () => {
        await db.getRepository(UserOrganization).update({ userId: owner, organizationId: org }, { isActive: false })
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
        await db.getRepository(UserOrganization).delete({ userId: editor, organizationId: org })
        actor(editor, true)
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
        await db.getRepository(XpertWorkspace).update(workspace, { ownerId: editor, organizationId: otherOrg })
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
        await db.getRepository(Xpert).update(assistant, { workspaceId: null, createdById: editor })
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('does not turn workspace editors or group administrators into sharing managers', async () => {
        actor(editor, true)
        expect((await sharing.get(assistant)).capabilities.canManageAccess).toBe(false)
        await expect(sharing.candidates(assistant, { search: '', skip: 0 })).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sharing.setGroups(assistant, [group])).rejects.toBeInstanceOf(ForbiddenException)
        actor(member, true)
        await expect(sharing.get(assistant)).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('enforces group capability at the server, validates the group scope and preserves personal shares', async () => {
        await expect(sharing.setGroups(assistant, [group])).rejects.toBeInstanceOf(ForbiddenException)
        await expect(sharing.candidates(assistant, { search: '', skip: 0 }, true)).rejects.toBeInstanceOf(
            ForbiddenException
        )
        await sharing.grantUsers(assistant, [editor])
        actor(owner, true)
        const initial = await sharing.get(assistant)
        await sharing.setGroups(assistant, [group], initial.groupRevision)
        await expect(sharing.setGroups(assistant, [], initial.groupRevision)).rejects.toThrow('AssistantSharingChanged')
        const foreignGroup = await db
            .getRepository(UserGroup)
            .save({ tenantId: tenant, organizationId: otherOrg, name: 'Foreign' })
        await expect(sharing.setGroups(assistant, [foreignGroup.id])).rejects.toBeInstanceOf(BadRequestException)
        const { groupId } = await sharing.grantUsers(assistant, [editor])
        await expect(sharing.setGroups(assistant, [groupId])).rejects.toBeInstanceOf(BadRequestException)
        expect(
            (await sharing.candidates(assistant, { search: '', skip: 0 }, true)).items.map((item) => item.id)
        ).toEqual([group])
        actor(member)
        expect(await count()).toBe(1)
        actor(owner, true)
        await sharing.setGroups(assistant, [])
        expect((await sharing.get(assistant)).users.map((user) => user.id)).toEqual([editor])
        actor(member)
        expect(await count()).toBe(0)
    })
    it.each(['personal', 'group'] as const)('revalidates active membership on every %s runtime grant', async (kind) => {
        if (kind === 'personal') await sharing.grantUsers(assistant, [member])
        else {
            actor(owner, true)
            await sharing.setGroups(assistant, [group])
        }
        actor(member)
        expect(await count()).toBe(1)
        await db.getRepository(UserOrganization).update({ userId: member, organizationId: org }, { isActive: false })
        expect(await count()).toBe(0)
        expect((await access.getAccess(workspace)).capabilities.canRun).toBe(false)
    })
    it('unifies approved access with personal shares and revokes historical approvals across versions', async () => {
        await sharing.grantUsers(oldVersion, [member], UserGroupManagedByEnum.XPERT_MARKETPLACE)
        expect((await sharing.get(assistant)).users.map((user) => user.id)).toEqual([member])
        await sharing.revokeUser(assistant, member)
        actor(member)
        expect(await count(oldVersion)).toBe(0)
    })
    it('preserves inherited workspace access when a personal share is removed', async () => {
        await sharing.grantUsers(assistant, [editor])
        await sharing.revokeUser(assistant, editor)
        actor(editor)
        expect(await count()).toBe(1)
    })
    it('rejects cross organization, tenant and credential audiences before writes', async () => {
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(otherOrg)
        await expect(sharing.grantUsers(assistant, [member])).rejects.toThrow('AssistantSharingNotFound')
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(org)
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(randomUUID())
        await expect(sharing.get(assistant)).rejects.toThrow('AssistantSharingNotFound')
        await db.query('TRUNCATE business_area_access_grant')
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(tenant)
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue({ principalType: 'api_key', id: owner })
        await expect(sharing.grantUsers(assistant, [member])).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('serializes concurrent personal grants without duplicate internal groups or lost members', async () => {
        await Promise.all([sharing.grantUsers(assistant, [member]), sharing.grantUsers(oldVersion, [editor])])
        expect((await sharing.get(assistant)).users.map((user) => user.id).sort()).toEqual([member, editor].sort())
        expect(await db.getRepository(UserGroup).countBy({ managedBy: UserGroupManagedByEnum.XPERT_SHARING })).toBe(1)
    })
    it('requires resource management for reverse group assignment and keeps the batch atomic', async () => {
        actor(editor, true)
        expect((await sharing.getGroupAuthorizations(group)).items).toEqual([])
        await expect(sharing.updateGroupAuthorizations(group, [assistant])).rejects.toBeInstanceOf(ForbiddenException)
        actor(owner, true)
        await expect(sharing.updateGroupAuthorizations(group, [assistant, randomUUID()])).rejects.toBeInstanceOf(
            ForbiddenException
        )
        actor(member)
        expect(await count()).toBe(0)
        actor(owner, true)
        await sharing.updateGroupAuthorizations(group, [assistant])
        actor(member)
        expect(await count()).toBe(1)
        expect(await count(oldVersion)).toBe(1)
        expect(await count(unrelated)).toBe(0)
    })
    it('rejects reverse assignment when the resource family changes before the write lock', async () => {
        actor(owner, true)
        const original = sharing.getGroupAuthorizations.bind(sharing)
        const read = jest.spyOn(sharing, 'getGroupAuthorizations').mockImplementationOnce(async (id) => {
            const result = await original(id)
            await db.getRepository(Xpert).update(assistant, { slug: 'changed-family' })
            return result
        })
        try {
            await expect(sharing.updateGroupAuthorizations(group, [assistant])).rejects.toBeInstanceOf(
                ConflictException
            )
            actor(member)
            expect(await count()).toBe(0)
            expect(await count(oldVersion)).toBe(0)
        } finally {
            read.mockRestore()
        }
    })
    it('does not let a copied private ACL group grant access to another Assistant family', async () => {
        const { groupId } = await sharing.grantUsers(assistant, [member])
        await db.createQueryBuilder().relation(Xpert, 'userGroups').of(unrelated).add(groupId)
        actor(member)
        expect(await count()).toBe(1)
        expect(await count(unrelated)).toBe(0)
    })
    it('does not reuse an unrelated managed group based on its name', async () => {
        await db.getRepository(UserGroup).save({
            tenantId: tenant,
            organizationId: org,
            name: 'Assistant access - Assistant',
            managedBy: UserGroupManagedByEnum.XPERT_SHARING,
            managedEntityType: UserGroupManagedEntityTypeEnum.XPERT,
            managedEntityId: unrelated
        })
        await sharing.grantUsers(assistant, [member])
        expect(await db.getRepository(UserGroup).countBy({ managedBy: UserGroupManagedByEnum.XPERT_SHARING })).toBe(2)
    })
    it('requires an assigned organization group on existing managed publications without an audience flag', async () => {
        const area = randomUUID()
        await db
            .getRepository(Xpert)
            .update(assistant, { businessAreaId: area, options: { dataXpert: { managedBy: 'data-xpert' } } })
        await db.createQueryBuilder().relation(Xpert, 'userGroups').of(assistant).add(group)
        await db.query(
            `INSERT INTO business_area_access_grant (id, "tenantId", "organizationId", "businessAreaId", "subjectType", "userId", role)
            VALUES ($1,$2,$3,$4,'user',$5,'consumer')`,
            [randomUUID(), tenant, org, area, editor]
        )
        actor(editor)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).rejects.toThrow(ForbiddenException)
        await db.createQueryBuilder().relation(UserGroup, 'members').of(group).add(editor)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).resolves.toMatchObject({ id: assistant })
    })

    it('requires both the published DataXpert audience and the area for discovery, direct links and existing user sessions', async () => {
        const area = randomUUID()
        await db.getRepository(Xpert).update(assistant, {
            businessAreaId: area,
            options: { dataXpert: { managedBy: 'data-xpert', requireUserGroup: true } }
        })
        await db.createQueryBuilder().relation(Xpert, 'userGroups').of(assistant).add(group)
        const grant = (userId: string) =>
            db.query(
                `INSERT INTO business_area_access_grant (id, "tenantId", "organizationId", "businessAreaId", "subjectType", "userId", role)
             VALUES ($1,$2,$3,$4,'user',$5,'consumer')`,
                [randomUUID(), tenant, org, area, userId]
            )
        await grant(editor)
        await db.query('INSERT INTO business_area VALUES ($1, $2, $3)', [area, tenant, org])
        actor(editor) // Workspace author with area access, outside the selected group.
        expect(await count()).toBe(0)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).rejects.toThrow(ForbiddenException)
        jest.mocked(RequestContext.hasPermission).mockImplementation(
            (permission) => permission === PermissionsEnum.BUSINESS_AREA_MANAGE
        )
        await expect(runtime.getAccessiblePublishedXpert(assistant)).rejects.toThrow(ForbiddenException)
        actor(member) // Procurement group alone.
        await expect(runtime.getAccessiblePublishedXpert(assistant)).rejects.toThrow(ForbiddenException)
        await grant(member)
        expect(await count()).toBe(1)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).resolves.toMatchObject({ id: assistant })
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: assistant },
            grantSource: { kind: 'assistant', xpertId: assistant }
        } as ReturnType<typeof RequestContext.currentApiPrincipal>)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).resolves.toMatchObject({ id: assistant })
        await db.createQueryBuilder().relation(UserGroup, 'members').of(group).remove(member)
        await expect(runtime.getAccessiblePublishedXpert(assistant)).rejects.toThrow(ForbiddenException)
        // Deleting the group must not turn a published restricted assistant into an open one.
        await db.getRepository(UserGroup).delete(group)
        expect(await count()).toBe(0)
    })

    it('grants domain consumers runtime access without workspace read/write and revokes it on leaving the group', async () => {
        const area = randomUUID()
        await db.getRepository(Xpert).update(unrelated, { businessAreaId: area })
        await db.query(
            `INSERT INTO business_area_access_grant (id, "tenantId", "organizationId", "businessAreaId", "subjectType", "userGroupId", role) VALUES ($1,$2,$3,$4,'user_group',$5,'consumer')`,
            [randomUUID(), tenant, org, area, group]
        )
        actor(member)
        expect(await count(unrelated)).toBe(1)
        expect((await access.getAccess(workspace)).capabilities).toEqual({
            canRead: false,
            canWrite: false,
            canManage: false,
            canRun: true
        })
        expect(await count(assistant)).toBe(0)
        await db.createQueryBuilder().relation(UserGroup, 'members').of(group).remove(member)
        expect(await count(unrelated)).toBe(0)
        expect((await access.getAccess(workspace)).capabilities.canRun).toBe(false)
    })
})
