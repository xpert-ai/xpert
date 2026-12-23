import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { AssistantSettingsViewProvider } from './settings.provider'
import { AssistantSettingsManagementService } from './management.service'
import { UserType, AIPermissionsEnum, PermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyService } from '@xpert-ai/server-core'
import { DataSource, EntitySchema } from 'typeorm'
import { ApiKey } from '../../../../server/src/api-key/api-key.entity'
import { ExecutionUserLoader } from '../../../../server/src/user/execution-identity/execution-user-loader'
import { AssistantApiKeyController } from '../assistant-principal/assistant-api-key.controller'
import { XpertPrincipalService } from '../assistant-principal/xpert-principal.service'
import { XpertService } from '../xpert.service'

const postgres = process.env.XPERT_SHARING_TEST_DATABASE_URL ? describe : describe.skip
postgres('assistant settings scoped service keys', () => {
    const schema = 'settings_' + randomUUID().replaceAll('-', '')
    const id = randomUUID(),
        other = randomUUID(),
        tenantId = randomUUID(),
        organizationId = randomUUID(),
        userId = randomUUID(),
        editor = randomUUID()
    const workspaceId = randomUUID()
    let provider: AssistantSettingsViewProvider
    const actor = { id: userId, tenantId, type: UserType.COMMUNICATION }
    let db: DataSource
    let controller: AssistantApiKeyController
    beforeAll(async () => {
        db = await new DataSource({
            type: 'postgres',
            url: process.env.XPERT_SHARING_TEST_DATABASE_URL,
            schema,
            entities: [
                new EntitySchema<ApiKey>({
                    name: 'ApiKey',
                    target: ApiKey,
                    tableName: 'api_key',
                    columns: {
                        id: { type: 'uuid', primary: true, generated: 'uuid' },
                        tenantId: { type: 'uuid' },
                        organizationId: { type: 'uuid' },
                        userId: { type: 'uuid' },
                        createdById: { type: 'uuid' },
                        token: { type: String },
                        name: { type: String, nullable: true },
                        resourceScope: { type: 'jsonb' },
                        prefix: { type: String, nullable: true },
                        createdAt: { type: 'timestamptz', createDate: true },
                        revokedAt: { type: 'timestamptz', nullable: true },
                        validUntil: { type: 'timestamptz', nullable: true }
                    }
                })
            ]
        }).initialize()
        await db.query('CREATE SCHEMA "' + schema + '"')
        await db.synchronize()
        const module = await Test.createTestingModule({
            controllers: [AssistantApiKeyController],
            providers: [
                AssistantSettingsAccessPolicy,
                AssistantSettingsViewProvider,
                AssistantSettingsManagementService,
                {
                    provide: XpertService,
                    useValue: {
                        assertCanAuthorById: jest.fn(),
                        findOneByIdWithinTenant: async (assistantId: string) => ({
                            id: assistantId,
                            tenantId,
                            organizationId,
                            userId,
                            workspaceId,
                            active: true
                        }),
                        repository: {
                            findOne: async ({ where }: { where: { id: string } }) => ({
                                id: where.id,
                                tenantId,
                                organizationId,
                                userId
                            })
                        }
                    }
                },
                { provide: XpertPrincipalService, useValue: { principalForApiKey: async () => actor } },
                { provide: ExecutionUserLoader, useValue: { load: async () => actor } },
                { provide: getRepositoryToken(ApiKey), useValue: db.getRepository(ApiKey) },
                ApiKeyService
            ]
        })
            .useMocker(() => ({}))
            .compile()
        provider = module.get(AssistantSettingsViewProvider)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: editor, tenantId, type: UserType.USER })
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (p) => p === AIPermissionsEnum.XPERT_EDIT || p === PermissionsEnum.CHANGE_ROLES_PERMISSIONS
        )
        controller = module.get(AssistantApiKeyController)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(editor)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
    })
    afterAll(async () => {
        jest.restoreAllMocks()
        if (db?.isInitialized) {
            await db.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE')
            await db.destroy()
        }
    })
    it('keeps issuance and listing masked and enforces the bound assistant on provider actions', async () => {
        const invoke = (hostId: string, input: Record<string, unknown>) => {
            const ctx: XpertResolvedViewHostContext = {
                hostType: 'agent',
                hostId,
                userId: editor,
                tenantId,
                organizationId,
                workspaceId,
                permissions: [AIPermissionsEnum.XPERT_EDIT],
                assistant: { instanceId: hostId, currentId: hostId, versionIds: [hostId], organizationId },
                capabilities: { features: [] },
                slots: []
            }
            return provider.executeViewAction(ctx, 'settings', 'hostAction', { input })
        }
        const issue = await invoke(id, { op: 'issue' })
        expect(issue).toEqual({ success: true, data: { effect: 'result', value: { saved: true } } })
        const [key] = await controller.list(id)
        const list = await invoke(id, { op: 'keys' })
        expect(list).toMatchObject({
            data: { effect: 'result', value: { keys: [{ id: key.id, suffix: key.token.slice(-4) }] } }
        })
        expect(JSON.stringify(list).includes(key.token)).toBe(false)
        expect(await invoke(other, { op: 'keys' })).toMatchObject({ data: { value: { keys: [] } } })
        expect(await invoke(other, { op: 'copyKey', id: key.id })).toMatchObject({ success: false })
        await expect(invoke(other, { op: 'revoke', id: key.id })).rejects.toMatchObject({ status: 404 })
        expect(await controller.list(id)).toHaveLength(1)
        expect(await invoke(id, { op: 'revoke', id: key.id })).toMatchObject({ success: true })
        expect(await controller.list(id)).toHaveLength(0)
        expect(await invoke(id, { op: 'copyKey', id: key.id })).toMatchObject({ success: false })
    })
    it('creates, lists and revokes only on the bound assistant even when the service account is shared', async () => {
        const key = await controller.create(id, {})
        expect((await controller.list(id)).map((item) => item.id)).toEqual([key.id])
        expect(await controller.list(other)).toHaveLength(0)
        await expect(controller.revoke(other, key.id)).rejects.toMatchObject({ status: 404 })
        expect(await controller.list(id)).toHaveLength(1)
        await controller.revoke(id, key.id)
        expect(await controller.list(id)).toHaveLength(0)
        expect((await db.getRepository(ApiKey).findOneBy({ id: key.id })).revokedAt).toBeInstanceOf(Date)
    })
})
