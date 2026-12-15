jest.mock('../../xpert/xpert.entity', () => ({ Xpert: class Xpert {} }))
jest.mock('../persistence/knowledgebase.entity', () => ({ Knowledgebase: class Knowledgebase {} }))
jest.mock('../runtime/knowledge-resource-access.service', () => ({
    KnowledgeResourceAccessService: class KnowledgeResourceAccessService {}
}))
jest.mock('../runtime/app-platform-knowledge-access', () => ({ appPlatformKnowledgeIds: jest.fn() }))

import { randomUUID } from 'node:crypto'
import { ForbiddenException } from '@nestjs/common'
import { IApiPrincipal, KnowledgebasePermission, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource, EntitySchema } from 'typeorm'
import { Xpert } from '../../xpert/xpert.entity'
import { runWithPublishedAgent } from '../../xpert/published-agent/with-published-agent'
import { Knowledgebase } from '../persistence/knowledgebase.entity'
import { appPlatformKnowledgeIds } from '../runtime/app-platform-knowledge-access'
import { AssistantKnowledgeRetrievalService } from './assistant-knowledge-retrieval.service'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const schema = `public_knowledge_${randomUUID().replace(/-/g, '')}`
const tenantId = randomUUID(),
    organizationId = randomUUID(),
    workspaceId = randomUUID()
const assistantId = randomUUID(),
    knowledgebaseId = randomUUID(),
    unboundId = randomUUID()

integration('public Assistant knowledge dependencies / PostgreSQL', () => {
    let database: DataSource, service: AssistantKnowledgeRetrievalService, visitor: IApiPrincipal
    const authorizeReference = jest.fn()
    beforeAll(async () => {
        database = new DataSource({
            type: 'postgres',
            url,
            schema,
            extra: { options: `-c search_path=${schema},public` },
            entities: [
                new EntitySchema<Xpert>({
                    name: 'Xpert',
                    target: Xpert,
                    tableName: 'xpert',
                    columns: {
                        id: { type: 'uuid', primary: true },
                        tenantId: { type: 'uuid' },
                        organizationId: { type: 'uuid', nullable: true },
                        workspaceId: { type: 'uuid' },
                        latest: { type: 'boolean' },
                        active: { type: 'boolean', nullable: true },
                        publishAt: { type: 'timestamptz', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true },
                        app: { type: 'jsonb' }
                    },
                    relations: {
                        knowledgebases: {
                            type: 'many-to-many',
                            target: 'Knowledgebase',
                            joinTable: { name: 'xpert_to_knowledgebase' }
                        }
                    }
                }),
                new EntitySchema<Knowledgebase>({
                    name: 'Knowledgebase',
                    target: Knowledgebase,
                    tableName: 'knowledgebase',
                    columns: {
                        id: { type: 'uuid', primary: true },
                        tenantId: { type: 'uuid' },
                        organizationId: { type: 'uuid', nullable: true },
                        workspaceId: { type: 'uuid' },
                        name: { type: 'text' },
                        description: { type: 'text', nullable: true },
                        permission: { type: 'varchar', default: KnowledgebasePermission.Private },
                        resourceRef: { type: 'jsonb', nullable: true },
                        deletedAt: { type: 'timestamptz', nullable: true, deleteDate: true }
                    }
                })
            ]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await database.query(`CREATE TABLE xpert_workspace (
            id uuid PRIMARY KEY, "tenantId" uuid, "organizationId" uuid, status text
        )`)
        service = new AssistantKnowledgeRetrievalService(
            database.getRepository(Knowledgebase),
            { authorizeReference } as never,
            {} as never
        )
    })
    beforeEach(async () => {
        jest.clearAllMocks()
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue(null)
        authorizeReference.mockResolvedValue(undefined)
        visitor = {
            id: randomUUID(),
            tenantId,
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretId: randomUUID(),
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: assistantId },
            requestedOrganizationId: organizationId
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => visitor)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        await database.query('TRUNCATE xpert, knowledgebase, xpert_to_knowledgebase, xpert_workspace')
        await database.query('INSERT INTO xpert_workspace (id,"tenantId","organizationId") VALUES ($1,$2,$3)', [
            workspaceId,
            tenantId,
            organizationId
        ])
        await database.getRepository(Knowledgebase).save(
            [knowledgebaseId, unboundId].map((id) => ({
                id,
                tenantId,
                organizationId,
                workspaceId,
                name: 'Bound documents',
                description: 'Published retrieval'
            }))
        )
        await database.getRepository(Xpert).save({
            id: assistantId,
            tenantId,
            organizationId,
            workspaceId,
            latest: true,
            active: true,
            publishAt: new Date(),
            app: { enabled: true, public: true },
            knowledgebases: [{ id: knowledgebaseId }]
        })
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => {
        if (database?.isInitialized) {
            try {
                await database.query(`DROP SCHEMA "${schema}" CASCADE`)
            } finally {
                await database.destroy()
            }
        }
    })
    const read = (ids = [knowledgebaseId], scope = {}) => service.findPublicBound(ids, scope)

    it('loads only bound metadata and retrieval configuration without owner impersonation', async () => {
        await expect(
            service.findPublicBound([knowledgebaseId], {}, { select: { id: true, name: true } })
        ).resolves.toEqual([{ id: knowledgebaseId, name: 'Bound documents', resourceRef: null }])
        expect(visitor.type).toBe(UserType.COMMUNICATION)
        expect(visitor.role).toBeUndefined()
        expect((await read([knowledgebaseId, knowledgebaseId])).map((kb) => kb.id)).toEqual([knowledgebaseId])
        await expect(read([unboundId])).rejects.toBeInstanceOf(ForbiddenException)
        await expect(read([knowledgebaseId, unboundId])).rejects.toBeInstanceOf(ForbiddenException)
        await expect(read([])).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('denies a removed binding immediately', async () => {
        await database.createQueryBuilder().relation(Xpert, 'knowledgebases').of(assistantId).remove(knowledgebaseId)
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it.each([
        `app = '{"enabled":true,"public":false}'`,
        `app = '{"enabled":false,"public":true}'`,
        'latest = false',
        'active = false',
        '"publishAt" = NULL',
        '"deletedAt" = now()',
        '"tenantId" = gen_random_uuid()',
        '"organizationId" = gen_random_uuid()',
        '"workspaceId" = gen_random_uuid()'
    ])('denies unavailable or changed publications: %s', async (update) => {
        await database.query(`UPDATE xpert SET ${update}`)
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it.each([
        '"tenantId" = gen_random_uuid()',
        '"organizationId" = gen_random_uuid()',
        '"workspaceId" = gen_random_uuid()',
        '"deletedAt" = now()'
    ])('denies unrelated or deleted libraries: %s', async (update) => {
        await database.query(`UPDATE knowledgebase SET ${update}`)
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it.each(["status = 'archived'", '"tenantId" = gen_random_uuid()', '"organizationId" = gen_random_uuid()'])(
        'denies unavailable authoring workspace: %s',
        async (update) => {
            await database.query(`UPDATE xpert_workspace SET ${update}`)
            await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        }
    )
    it('checks live sharing permission for a bound library in a sibling workspace', async () => {
        await database.getRepository(Knowledgebase).update(knowledgebaseId, {
            workspaceId: randomUUID(),
            permission: KnowledgebasePermission.Organization
        })
        await expect(read()).resolves.toHaveLength(1)
        await database
            .getRepository(Knowledgebase)
            .update(knowledgebaseId, { permission: KnowledgebasePermission.Private })
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('retains resource authorization and application delivery restrictions', async () => {
        jest.mocked(appPlatformKnowledgeIds).mockResolvedValue([])
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        const resourceRef = { providerKey: 'fixture', resourceId: knowledgebaseId }
        await database.getRepository(Knowledgebase).update(knowledgebaseId, { resourceRef })
        authorizeReference.mockRejectedValue(new ForbiddenException())
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        expect(authorizeReference).toHaveBeenCalledWith(resourceRef, 'read')
    })
    it('rejects forged scope and another Assistant audience', async () => {
        for (const scope of [{ tenantId: randomUUID() }, { organizationId: randomUUID() }, { xpertId: randomUUID() }])
            await expect(read(undefined, scope)).rejects.toBeInstanceOf(ForbiddenException)
        visitor.resourceScope = { kind: 'assistant', xpertId: randomUUID() }
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('does not broaden the public audience through delegated graph compilation', async () => {
        await runWithPublishedAgent(assistantId, { xpertId: randomUUID() }, () =>
            expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        )
    })
    it.each([
        (actor: IApiPrincipal) => {
            actor.type = UserType.USER
        },
        (actor: IApiPrincipal) => {
            actor.isActive = false
        },
        (actor: IApiPrincipal) => {
            actor.clientSecretId = ''
        },
        (actor: IApiPrincipal) => {
            actor.clientSecretBindingType = SecretTokenBindingType.API_KEY
        },
        (actor: IApiPrincipal) => {
            actor.tenantId = randomUUID()
        }
    ])('denies invalid public visitor identity %#', async (mutate) => {
        mutate(visitor)
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
    })
    it('uses null-safe tenant-scoped organization binding', async () => {
        await database.query('UPDATE xpert SET "organizationId"=NULL')
        await database.query('UPDATE knowledgebase SET "organizationId"=NULL')
        await database.query('UPDATE xpert_workspace SET "organizationId"=NULL')
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        visitor.requestedOrganizationId = null
        await expect(read()).resolves.toHaveLength(1)
    })
})
