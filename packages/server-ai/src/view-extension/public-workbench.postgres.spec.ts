jest.mock('../chat-conversation/conversation.entity', () => ({ ChatConversation: class ChatConversation {} }))
jest.mock('../xpert/xpert.entity', () => ({ Xpert: class Xpert {} }))

import { randomUUID } from 'node:crypto'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { DataSource, EntitySchema } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SecretTokenBindingType, UserType, XpertTypeEnum, type IApiPrincipal } from '@xpert-ai/contracts'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { Xpert } from '../xpert/xpert.entity'
import { AgentViewHostDefinition } from './hosts/agent-view-host.definition'

const url = process.env.XPERT_PUBLIC_CHAT_TEST_DATABASE_URL
const integration = url ? describe : describe.skip
const schema = `public_workbench_${randomUUID().replace(/-/g, '')}`

integration('public Workbench conversation ownership / PostgreSQL', () => {
    let database: DataSource, host: AgentViewHostDefinition, principal: IApiPrincipal
    const assistant = {
        id: 'assistant',
        tenantId: 'tenant',
        organizationId: 'org',
        workspaceId: 'workspace',
        type: XpertTypeEnum.Agent,
        workspaceDataScope: 'user'
    } as Xpert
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
                    columns: { id: { type: 'text', primary: true } }
                }),
                new EntitySchema<ChatConversation>({
                    name: 'ChatConversation',
                    target: ChatConversation,
                    tableName: 'conversation',
                    columns: {
                        id: { type: 'text', primary: true },
                        tenantId: { type: 'text' },
                        organizationId: { type: 'text', nullable: true },
                        createdById: { type: 'text' },
                        projectId: { type: 'text', nullable: true },
                        purpose: { type: 'text', nullable: true },
                        xpertId: { type: 'text' }
                    },
                    relations: { xpert: { type: 'many-to-one', target: 'Xpert', joinColumn: { name: 'xpertId' } } }
                })
            ]
        })
        await database.initialize()
        await database.query(`CREATE SCHEMA "${schema}"`)
        await database.synchronize()
        await database.getRepository(Xpert).save([{ id: 'assistant' }, { id: 'other-assistant' }])
        await database.getRepository(ChatConversation).save(
            [
                { id: 'own' },
                { id: 'other', createdById: 'visitor-b' },
                { id: 'administrator', createdById: 'admin' },
                { id: 'project', projectId: 'private-project' },
                { id: 'foreign-tenant', tenantId: 'other' },
                { id: 'foreign-org', organizationId: 'other' },
                { id: 'group', purpose: 'group' as const },
                { id: 'other-assistant', xpertId: 'other-assistant' }
            ].map((row) => ({
                tenantId: 'tenant',
                organizationId: 'org',
                createdById: 'visitor-a',
                xpertId: 'assistant',
                ...row
            }))
        )
        host = new AgentViewHostDefinition(
            {} as never,
            { getAccessiblePublishedXpert: async () => assistant } as never,
            {} as never,
            database.getRepository(ChatConversation),
            {} as never,
            { isSameXpert: (a: Xpert, b: Xpert) => a.id === b.id } as never,
            {} as never,
            {
                resolve: async () => ({ instanceId: 'assistant', currentId: 'assistant', versionIds: ['assistant'] })
            } as never,
            { resolveInstallation: async () => null } as never,
            { evaluateMany: jest.fn() },
            { execute: jest.fn().mockResolvedValue([]) }
        )
    })
    beforeEach(() => {
        principal = {
            id: 'visitor-a',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretId: 'session',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            requestedOrganizationId: 'org'
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(principal.id)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(principal.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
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
    const read = (conversationId: string) => host.resolve('assistant', { runtimeScope: { conversationId } })
    it('accepts the current visitor conversation with a visitor-owned file volume', async () => {
        expect((await read('own')).context).toMatchObject({
            runtimeScope: {
                conversationId: 'own',
                workspaceFiles: {
                    catalog: 'user-xperts',
                    userId: 'visitor-a'
                }
            }
        })
    })
    it.each(['other', 'administrator', 'project', 'foreign-tenant', 'foreign-org'])(
        'cannot resolve private conversation %s',
        async (id) => {
            await expect(read(id)).rejects.toThrow(NotFoundException)
        }
    )
    it.each(['group', 'other-assistant'])('rejects conversations outside the standalone audience: %s', async (id) => {
        await expect(read(id)).rejects.toThrow(ForbiddenException)
    })
})
