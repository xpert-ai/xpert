import { Test } from '@nestjs/testing'
import {
    AuthorizationModule,
    createExecutionIdentity,
    runWithExecutionIdentity,
    ViewHostDefinitionRegistry,
    ViewExtensionCacheService,
    ViewExtensionService,
    ViewExtensionPermissionService
} from '@xpert-ai/server-core'
import { AssistantPolicy } from '../../authorization/assistant.policy'
import {
    AIPermissionsEnum,
    PermissionsEnum,
    UserType,
    XpertTypeEnum,
    type IUser,
    SecretTokenBindingType,
    type IApiPrincipal,
    AGENT_WORKBENCH_SLOT
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { ForbiddenException } from '@nestjs/common'
import { AgentViewHostDefinition } from './agent-view-host.definition'

describe('Assistant View identity and permissions', () => {
    afterEach(() => jest.restoreAllMocks())

    function fixture(type = UserType.USER) {
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'human',
            tenantId: 'tenant',
            type,
            role: {
                rolePermissions: [
                    AIPermissionsEnum.XPERT_EDIT,
                    AIPermissionsEnum.XPERT_VIEW,
                    PermissionsEnum.ALL_ORG_EDIT
                ].map((permission) => ({ permission, enabled: true }))
            }
        } as IUser)
        const xpert = {
            id: 'assistant',
            tenantId: 'tenant',
            organizationId: 'org',
            workspaceId: 'workspace',
            type: XpertTypeEnum.Agent,
            userId: 'assistant-user',
            name: 'review',
            title: 'Review',
            workspace: { name: 'Workspace' },
            organization: { name: 'Organization' }
        }
        const service = {
            findOneByIdWithinTenant: jest.fn().mockResolvedValue(xpert),
            assertCanAuthorById: jest.fn().mockResolvedValue(undefined)
        }
        const published = { getAccessiblePublishedXpert: jest.fn().mockResolvedValue(xpert) }
        const definition = new AgentViewHostDefinition(
            service as never,
            published as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            {
                resolve: jest
                    .fn()
                    .mockResolvedValue({ instanceId: 'assistant', currentId: 'assistant', versionIds: ['assistant'] })
            } as never,
            { resolveInstallation: jest.fn().mockResolvedValue(null) } as never,
            { evaluateMany: jest.fn() }
        )
        return { definition, service, published }
    }

    it('checks the enterprise binding before member resolution and still enforces the published Assistant ACL', async () => {
        const { definition, service, published } = fixture()
        const module = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([AssistantPolicy])],
            providers: [
                ViewExtensionService,
                ViewExtensionPermissionService,
                { provide: ViewExtensionProviderRegistry, useValue: { listEntries: () => [] } },
                { provide: ViewHostDefinitionRegistry, useValue: { get: () => definition } },
                { provide: ViewExtensionCacheService, useValue: { getOrSetSlotViews: jest.fn().mockResolvedValue([]) } }
            ]
        }).compile()
        try {
            const actor: IApiPrincipal = {
                ...RequestContext.currentUser(),
                principalType: 'client_secret',
                clientSecretBindingType: SecretTokenBindingType.ENTERPRISE_XPERT,
                clientSecretId: 'employee-session',
                requestedOrganizationId: 'org',
                resourceScope: { kind: 'assistant', xpertId: 'assistant' }
            }
            jest.mocked(RequestContext.currentUser).mockRestore()
            const identity = createExecutionIdentity(actor, {
                userId: actor.id,
                tenantId: actor.tenantId,
                organizationId: 'org',
                kind: 'user'
            })
            const principal = jest.spyOn(RequestContext, 'currentApiPrincipal')
            const views = module.get(ViewExtensionService)
            const list = (type = 'agent', id = 'assistant') =>
                runWithExecutionIdentity(identity, () => views.listSlotViews(type, id, AGENT_WORKBENCH_SLOT))
            await expect(list('project')).rejects.toThrow(ForbiddenException)
            await expect(list('agent', 'other')).rejects.toThrow(ForbiddenException)
            for (const invalid of [
                { resourceScope: undefined },
                { resourceScope: { kind: 'project', projectId: 'assistant' } },
                { requestedOrganizationId: 'another' },
                { tenantId: 'another' },
                { id: 'another' },
                { principalType: 'api_key' },
                { clientSecretExpiresAt: new Date(0) },
                { isActive: false }
            ] satisfies Partial<IApiPrincipal>[]) {
                principal.mockReturnValueOnce({ ...actor, ...invalid })
                await expect(list()).rejects.toThrow(ForbiddenException)
            }
            expect(service.findOneByIdWithinTenant).not.toHaveBeenCalled()
            await expect(list()).resolves.toEqual([])
            expect(published.getAccessiblePublishedXpert).toHaveBeenCalledWith('assistant')
            published.getAccessiblePublishedXpert.mockRejectedValueOnce(new ForbiddenException())
            await expect(list()).rejects.toThrow(ForbiddenException)
        } finally {
            await module.close()
        }
    })

    it('keeps only identity references in assistant and reuses the display snapshot', async () => {
        const { definition, service } = fixture()
        const result = await definition.resolve('assistant')
        expect(result.context.assistant).toEqual({
            instanceId: 'assistant',
            currentId: 'assistant',
            versionIds: ['assistant'],
            organizationId: 'org',
            principalUserId: 'assistant-user'
        })
        expect(result.hostSnapshot).toMatchObject({
            name: 'review',
            title: 'Review',
            workspace: { name: 'Workspace' },
            organization: { name: 'Organization' }
        })
        expect(result.context.permissions).toEqual([
            AIPermissionsEnum.XPERT_EDIT,
            AIPermissionsEnum.XPERT_VIEW,
            PermissionsEnum.ALL_ORG_EDIT
        ])
        expect(service.assertCanAuthorById).toHaveBeenCalledWith('assistant', 'workspace')
    })

    it('removes authoring permission from a runtime-only viewer and rechecks revocation', async () => {
        const { definition, service } = fixture()
        expect((await definition.resolve('assistant')).context.permissions).toContain(AIPermissionsEnum.XPERT_EDIT)
        service.assertCanAuthorById.mockRejectedValue(new ForbiddenException())
        const result = await definition.resolve('assistant')
        expect(result.context.permissions).not.toContain(AIPermissionsEnum.XPERT_EDIT)
        expect(result.context.permissions).toContain(AIPermissionsEnum.XPERT_VIEW)
    })

    it('does not give technical accounts authoring or organization management authority', async () => {
        const { definition, service } = fixture(UserType.COMMUNICATION)
        const result = await definition.resolve('assistant')
        expect(result.context.permissions).toEqual([AIPermissionsEnum.XPERT_VIEW])
        expect(service.assertCanAuthorById).not.toHaveBeenCalled()
    })

    it('propagates unexpected authorization failures instead of disguising them as read-only access', async () => {
        const { definition, service } = fixture()
        service.assertCanAuthorById.mockRejectedValue(new Error('database unavailable'))
        await expect(definition.resolve('assistant')).rejects.toThrow('database unavailable')
    })
})
