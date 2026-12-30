import { CqrsModule, QueryBus, QueryHandler } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { ResolveClientSecretPrincipalQuery, UserService } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
import { verifiedCredentialBinding } from '../../../../../server/src/secret-token/verified-credential-binding'
import { ResolvePublicProjectQuery } from '../../../xpert-project/queries/index'
import * as published from '../../../xpert/published-access/chat-app-access'
import { ResolveClientSecretPrincipalHandler } from './resolve-client-secret-principal.handler'

const scope = { tenantId: 'tenant', organizationId: 'org', projectId: 'project' }
const visitor = { id: 'visitor', tenantId: 'tenant', type: UserType.COMMUNICATION }
const lookup = jest.fn()
const users = { findOneByIdWithinTenant: jest.fn() }

@QueryHandler(ResolvePublicProjectQuery)
class TestProjectHandler {
    execute(query: ResolvePublicProjectQuery) {
        return lookup(query)
    }
}

describe('client secret principal resolution through CQRS', () => {
    let app: TestingModule
    let bus: QueryBus
    beforeAll(async () => {
        app = await Test.createTestingModule({
            imports: [CqrsModule.forRoot()],
            providers: [
                TestProjectHandler,
                ResolveClientSecretPrincipalHandler,
                { provide: UserService, useValue: users },
                { provide: DataSource, useValue: {} }
            ]
        }).compile()
        await app.init()
        bus = app.get(QueryBus)
    })
    afterAll(async () => app?.close())
    afterEach(() => jest.restoreAllMocks())
    beforeEach(() => {
        lookup.mockReset().mockResolvedValue(scope)
        users.findOneByIdWithinTenant.mockReset().mockResolvedValue({
            ...visitor,
            role: { id: 'not-inherited' },
            employee: { id: 'not-inherited' }
        })
    })

    function resolve(organizationId: string | null = scope.organizationId, workbench = false) {
        const binding = verifiedCredentialBinding({
            id: 'test-credential',
            type: workbench ? SecretTokenBindingType.PUBLIC_WORKBENCH : SecretTokenBindingType.PUBLIC,
            token: 'not-forwarded',
            tenantId: scope.tenantId,
            organizationId,
            createdById: visitor.id,
            entityId: workbench ? 'assistant' : scope.projectId,
            ...(workbench && { grantSource: { kind: 'project' as const, projectId: scope.projectId } }),
            validUntil: new Date(Date.now() + 60_000)
        })
        return bus.execute(new ResolveClientSecretPrincipalQuery(binding))
    }

    it('rechecks visibility on every use without inheriting member or assistant details', async () => {
        const result = await resolve()
        expect(result).toMatchObject({
            ...visitor,
            requestedOrganizationId: scope.organizationId,
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            resourceScope: { kind: 'project', projectId: scope.projectId }
        })
        for (const key of ['role', 'employee', 'apiKey', 'token']) expect(result).not.toHaveProperty(key)
        expect(lookup).toHaveBeenCalledWith(
            new ResolvePublicProjectQuery(scope.projectId, scope.tenantId, scope.organizationId)
        )
        lookup.mockResolvedValueOnce(null)
        await expect(resolve()).resolves.toBeNull()
        expect(users.findOneByIdWithinTenant).toHaveBeenCalledTimes(1)
    })

    it.each([
        { tenantId: 'other' },
        { organizationId: 'other' },
        { projectId: 'other' },
        { projectId: '' },
        { target: { kind: 'assistant', xpertId: scope.projectId } },
        { views: [] }
    ])('rejects changed or malformed project scope %#', async (change) => {
        lookup.mockResolvedValueOnce({ ...scope, ...change })
        await expect(resolve()).resolves.toBeNull()
        expect(users.findOneByIdWithinTenant).not.toHaveBeenCalled()
    })

    it('keeps only the visitor identity, bound Assistant and project grant for a workbench', async () => {
        jest.spyOn(published, 'hasPublicChatApp').mockResolvedValue(true)
        const result = await resolve(scope.organizationId, true)
        expect(result).toMatchObject({
            ...visitor,
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_WORKBENCH,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            grantSource: { kind: 'project', projectId: scope.projectId }
        })
        for (const key of ['role', 'employee', 'apiKey', 'token', 'ownerUserId', 'requestedUserId'])
            expect(result).not.toHaveProperty(key)
        users.findOneByIdWithinTenant.mockResolvedValueOnce({ ...visitor, type: UserType.USER })
        await expect(resolve(scope.organizationId, true)).resolves.toBeNull()
    })

    it('requires an organization and a visitor account', async () => {
        await expect(resolve(null)).resolves.toBeNull()
        expect(lookup).not.toHaveBeenCalled()
        users.findOneByIdWithinTenant.mockResolvedValueOnce({ ...visitor, type: UserType.USER })
        await expect(resolve()).resolves.toBeNull()
    })
})
