import { randomUUID } from 'node:crypto'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { readProjectConversations } from '../../chat-conversation/queries/handlers/project-conversations.handler'
import { ReadProjectConversationsQuery } from '../../chat-conversation/queries/index'
import type { IUser } from '@xpert-ai/contracts'
import { DataSource, EntitySchema } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { findAvailableProjects, findAvailableProjectTypes, findPublicAssistantProjects } from './project-list-query'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectMembership } from '../entities/project-membership.entity'
import { XpertTypeEnum, type IXpert, type TXpertProjectMemberRole, type TXpertProjectStatus } from '@xpert-ai/contracts'

jest.mock('./project-access.service', () => ({ XpertProjectAccessService: class {} }))
jest.mock('@xpert-ai/server-core', () => ({ applyWhereToQueryBuilder: jest.fn() }))
jest.mock('../entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('../entities/project-membership.entity', () => ({ XpertProjectMembership: class XpertProjectMembership {} }))
jest.mock('../../chat-conversation/conversation.entity', () => ({ ChatConversation: class ChatConversation {} }))

const url = process.env.XPERT_EXECUTION_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const uuid = { type: 'uuid' as const }
const text = { type: 'varchar' as const }
const base = { id: { ...uuid, primary: true }, tenantId: uuid, organizationId: uuid }
const entities = [
    new EntitySchema<IUser>({
        name: 'DirectoryUser',
        columns: {
            id: { ...uuid, primary: true },
            tenantId: uuid,
            firstName: text,
            lastName: text,
            username: text,
            imageUrl: { ...text, nullable: true },
            email: text,
            hash: text
        }
    }),
    new EntitySchema<ChatConversation>({
        name: 'ChatConversation',
        target: ChatConversation,
        columns: {
            ...base,
            createdById: { ...uuid, nullable: true },
            projectId: uuid,
            xpertId: uuid,
            title: text,
            threadId: text,
            status: text,
            purpose: text,
            updatedAt: { type: 'timestamptz' }
        },
        relations: {
            createdBy: { type: 'many-to-one', target: 'DirectoryUser', joinColumn: { name: 'createdById' } },
            xpert: { type: 'many-to-one', target: 'DirectoryAssistant', joinColumn: { name: 'xpertId' } }
        }
    }),
    new EntitySchema<XpertProject>({
        name: 'XpertProject',
        target: XpertProject,
        columns: {
            ...base,
            ownerId: uuid,
            isPublic: { type: Boolean, default: false },
            settings: { type: 'jsonb', nullable: true },
            avatar: { ...text, nullable: true },
            createdById: { ...uuid, nullable: true },
            name: text,
            description: text,
            updatedAt: { type: 'timestamptz' },
            status: { ...text, nullable: true },
            applicationKey: text,
            projectTypeKey: text,
            projectTypeSnapshot: { type: 'json', nullable: true }
        },
        relations: {
            createdBy: { type: 'many-to-one', target: 'DirectoryUser', joinColumn: { name: 'createdById' } },
            xperts: { type: 'many-to-many', target: 'DirectoryAssistant', joinTable: true },
            memberships: { type: 'one-to-many', target: 'XpertProjectMembership', inverseSide: 'project' }
        }
    }),
    new EntitySchema<XpertProjectMembership>({
        name: 'XpertProjectMembership',
        target: XpertProjectMembership,
        columns: {
            ...base,
            projectId: uuid,
            userId: uuid,
            role: text,
            deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
            removedAt: { type: 'timestamptz', nullable: true }
        },
        relations: { project: { type: 'many-to-one', target: 'XpertProject', joinColumn: { name: 'projectId' } } }
    }),
    new EntitySchema<IXpert>({
        name: 'DirectoryAssistant',
        columns: {
            ...base,
            slug: text,
            workspaceId: uuid,
            type: text,
            name: { ...text, nullable: true },
            title: { ...text, nullable: true }
        }
    })
]

integration('Assistant project directory (PostgreSQL)', () => {
    const schema = 'project_directory_' + randomUUID().replace(/-/g, '')
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        workspaceId = randomUUID(),
        userId = randomUUID()
    let db: DataSource
    let assistant: IXpert
    let creatorId: string
    let conversationProjectId: string
    beforeAll(async () => {
        if (!new URL(url).pathname.startsWith('/xpert_execution_test_')) throw Error('Dedicated test database required')
        db = await new DataSource({ type: 'postgres', url, schema, entities }).initialize()
        await db.query(`CREATE SCHEMA ${schema}`)
        await db.synchronize()
        creatorId = randomUUID()
        await db.getRepository<IUser>('DirectoryUser').save({
            id: creatorId,
            tenantId,
            firstName: 'Ada',
            lastName: 'Lovelace',
            username: 'ada',
            email: 'private@example.com',
            hash: 'secret'
        })
        const experts = db.getRepository<IXpert>('DirectoryAssistant')
        assistant = await experts.save({
            id: randomUUID(),
            tenantId,
            organizationId,
            workspaceId,
            type: XpertTypeEnum.Agent,
            slug: 'delivery'
        })
        const previous = await experts.save({ ...assistant, id: randomUUID() })
        const other = await experts.save({ ...assistant, id: randomUUID(), slug: 'other' })
        let time = 0
        async function add(
            name: string,
            role?: TXpertProjectMemberRole | 'owner',
            options: {
                status?: TXpertProjectStatus
                isPublic?: boolean
                binding?: IXpert
                removed?: boolean
                deleted?: boolean
                org?: string
                type?: string
            } = {}
        ) {
            const id = randomUUID(),
                org = options.org ?? organizationId
            const project = db.getRepository(XpertProject)
            await project.save({
                id,
                name,
                description: name,
                tenantId,
                organizationId: org,
                createdById: creatorId,
                ownerId: role === 'owner' ? userId : randomUUID(),
                status: options.status ?? 'active',
                isPublic: options.isPublic,
                updatedAt: new Date(++time * 1000),
                applicationKey: 'platform',
                projectTypeKey: options.type ?? 'general',
                xperts: [options.binding ?? assistant]
            })
            if (role && role !== 'owner')
                await db.getRepository(XpertProjectMembership).save({
                    id: randomUUID(),
                    tenantId,
                    organizationId: org,
                    projectId: id,
                    userId,
                    role,
                    ...(options.removed ? { removedAt: new Date() } : {}),
                    ...(options.deleted ? { deletedAt: new Date() } : {})
                })
        }
        await add('Owned', 'owner', { binding: previous, isPublic: true })
        await add('Managed', 'manager', { isPublic: true })
        await add('Edited', 'editor')
        await add('Joined', 'member', { type: 'space' })
        await add('Archived', 'manager', { status: 'archived', isPublic: true })
        await add('Removed', 'manager', { removed: true })
        await add('Deleted', 'manager', { deleted: true })
        await add('Non-member')
        await add('Other assistant', 'owner', { binding: other, isPublic: true })
        await add('Other organization', 'owner', { org: randomUUID(), isPublic: true })
        conversationProjectId = randomUUID()
        const conversations = db.getRepository(ChatConversation)
        for (const [title, purpose, org, tenant] of [
            ['Visible A', 'private', organizationId, tenantId],
            ['Visible B', 'private', organizationId, tenantId],
            ['Internal', 'group_assistant_runtime', organizationId, tenantId],
            ['Group', 'group', organizationId, tenantId],
            ['Cross organization', 'private', randomUUID(), tenantId],
            ['Cross tenant', 'private', organizationId, randomUUID()]
        ] as const)
            await conversations.save({
                id: randomUUID(),
                projectId: conversationProjectId,
                xpertId: assistant.id,
                createdById: creatorId,
                tenantId: tenant,
                organizationId: org,
                title,
                purpose,
                threadId: randomUUID(),
                status: 'busy',
                updatedAt: new Date(1000)
            })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(userId)
    })

    afterAll(async () => {
        jest.restoreAllMocks()
        if (db?.isInitialized) {
            await db.query(`DROP SCHEMA ${schema} CASCADE`)
            await db.destroy()
        }
    })

    it('limits public reads to active links in the same organization and exact Assistant version', async () => {
        const result = await findPublicAssistantProjects(db.getRepository(XpertProject), assistant, {})
        expect(result.total).toBe(1)
        expect(result.items.map((item) => item.name)).toEqual(['Managed'])
    })

    it('filters and counts manageable projects before pagination, including earlier Assistant versions', async () => {
        const repository = db.getRepository(XpertProject)
        const input = { xpertId: assistant.id, manageableOnly: true, status: 'all' as const, take: 1 }
        const first = await findAvailableProjects(repository, assistant, input)
        const second = await findAvailableProjects(repository, assistant, { ...input, skip: 1 })
        expect(first.total).toBe(2)
        expect(first.items[0].createdBy).toMatchObject({ id: creatorId, firstName: 'Ada' })
        expect(first.items[0].createdBy).not.toHaveProperty('email')
        expect(first.items[0].createdBy).not.toHaveProperty('hash')
        expect(first.items).toMatchObject([{ name: 'Managed', myRole: 'manager', canManage: true }])
        expect(second.items).toMatchObject([{ name: 'Owned', myRole: 'owner', canManage: true }])
        expect(await findAvailableProjectTypes(repository, assistant, true)).toMatchObject([
            { projectTypeKey: 'general' }
        ])
    })

    it('returns edit rights and exact membership without disclosing revoked, unrelated or cross-organization projects', async () => {
        const result = await findAvailableProjects(db.getRepository(XpertProject), assistant, { xpertId: assistant.id })
        expect(result.total).toBe(4)
        expect(result.items.map(({ name, myRole, canEdit, canManage }) => [name, myRole, canEdit, canManage])).toEqual([
            ['Joined', 'member', false, false],
            ['Edited', 'editor', true, false],
            ['Managed', 'manager', true, true],
            ['Owned', 'owner', true, true]
        ])
        const archived = await findAvailableProjects(db.getRepository(XpertProject), assistant, {
            xpertId: assistant.id,
            status: 'archived'
        })
        expect(archived.items).toMatchObject([{ name: 'Archived', canEdit: false, canManage: false }])
    })
    it('pages other members’ conversations with exact totals and stable ties, excluding internal and cross-scope rows', async () => {
        const repository = db.getRepository(ChatConversation)
        const first = await readProjectConversations(
            repository,
            new ReadProjectConversationsQuery(conversationProjectId, assistant.id, 0, 1)
        )
        const second = await readProjectConversations(
            repository,
            new ReadProjectConversationsQuery(conversationProjectId, assistant.id, 1, 1)
        )
        expect(first.total).toBe(2)
        expect(second.total).toBe(2)
        expect(new Set([...first.items, ...second.items].map((row) => row.title))).toEqual(
            new Set(['Visible A', 'Visible B'])
        )
        expect(first.items[0].id > second.items[0].id).toBe(true)
        expect(first.items[0]).toMatchObject({ status: 'busy', creator: { id: creatorId, name: 'Ada Lovelace' } })
        expect(creatorId).not.toBe(userId)
        expect(JSON.stringify(first)).not.toMatch(/private@example|secret|tenantId|organizationId/)
        expect(
            (
                await readProjectConversations(
                    repository,
                    new ReadProjectConversationsQuery(randomUUID(), assistant.id, 0, 20)
                )
            ).total
        ).toBe(0)
    })

    it('lists a workspace-management Project when it is bound to the current Assistant', async () => {
        const projectId = randomUUID()
        await db.getRepository(XpertProject).save({
            id: projectId,
            name: 'Workspace management',
            description: 'Workspace management',
            tenantId,
            organizationId,
            createdById: creatorId,
            ownerId: userId,
            status: 'active',
            applicationKey: 'platform',
            projectTypeKey: 'workspace-management',
            updatedAt: new Date(2000),
            xperts: [assistant]
        })

        const result = await findAvailableProjects(db.getRepository(XpertProject), assistant, {
            xpertId: assistant.id,
            filter: { applicationKey: 'platform', projectTypeKey: 'workspace-management' }
        })

        expect(result.items).toMatchObject([{ id: projectId, name: 'Workspace management', myRole: 'owner' }])
    })
})
