import {
    AI_MODEL_TYPE_VARIABLE,
    AiModelTypeEnum,
    AIPermissionsEnum,
    CredentialFormTypeEnum,
    FormShowOnObject,
    ModelAccessSourceEnum,
    UserType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { createModelAccessFixture } from '../testing/model-access.test-fixture'

function createFixture(showOn?: FormShowOnObject[]) {
    const provider = {
        id: 'provider-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        providerName: 'openai-compatible',
        credentials: null,
        isValid: null
    }
    const copilot = {
        id: 'copilot-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        enabled: true,
        modelProvider: provider
    }
    const model = {
        providerId: provider.id,
        modelName: 'custom-model',
        modelType: AiModelTypeEnum.LLM,
        isValid: null,
        modelProperties: { api_key: 'test-key', endpoint_url: 'https://example.com/v1' }
    }
    const input = {
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        userId: 'user-1',
        copilotId: copilot.id,
        copilotModelId: model.modelName,
        modelType: model.modelType
    }
    const membershipService = {
        assertCanUse: jest.fn(),
        resolveBillableUserId: jest.fn().mockResolvedValue(input.userId),
        isMembershipPlanEnabled: jest.fn().mockResolvedValue(true),
        hasActiveMembershipPlan: jest.fn().mockResolvedValue(false),
        findModelAccess: jest.fn().mockResolvedValue({
            organizationId: null,
            membership: { planId: 'tenant-plan', plan: {} }
        }),
        isModelAllowed: jest.fn().mockReturnValue(true),
        hasConsumableBalance: jest.fn().mockResolvedValue(true),
        resolveModelMultiplierForPlan: jest.fn().mockReturnValue(2)
    }
    const copilotRepository = {
        findOne: jest.fn().mockResolvedValue(copilot),
        find: jest.fn().mockResolvedValue([copilot])
    }
    const providerModelRepository = {
        findOne: jest.fn().mockResolvedValue(model),
        find: jest.fn().mockResolvedValue([model])
    }
    const queryBuilder = {
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        getOne: jest.fn().mockResolvedValue(null),
        getMany: jest.fn().mockResolvedValue([])
    }
    const user = { id: input.userId, type: UserType.USER, role: { rolePermissions: [] } }
    const userRepository = { findOne: jest.fn().mockResolvedValue(user) }
    const schema = {
        provider: provider.providerName,
        model_credential_schema: {
            credential_form_schemas: [
                { variable: 'api_key', type: CredentialFormTypeEnum.SECRET_INPUT, show_on: showOn }
            ]
        }
    }
    const providersService = {
        getProvider: jest.fn().mockReturnValue({
            getProviderModels: () => [],
            getProviderSchema: () => schema
        })
    }
    const { service, lifecycle, automationCommands } = createModelAccessFixture(
        {} as never,
        {} as never,
        { createQueryBuilder: () => queryBuilder } as never,
        {} as never,
        {} as never,
        copilotRepository as never,
        providerModelRepository as never,
        userRepository as never,
        {} as never,
        { createQueryBuilder: () => queryBuilder } as never,
        {} as never,
        providersService as never,
        membershipService as never
    )
    jest.spyOn(lifecycle, 'processDueGrants').mockResolvedValue(0)

    return {
        automationCommands,
        service,
        input,
        model,
        provider,
        copilot,
        membershipService,
        providerModelRepository,
        userRepository,
        user
    }
}

describe('ModelAccessService model credentials', () => {
    afterEach(() => jest.restoreAllMocks())

    function privateModel() {
        const f = createFixture()
        Object.assign(f.copilot, { visibility: 'private', createdById: f.input.userId })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(f.input.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(f.input.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(f.input.userId)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        f.automationCommands.execute.mockResolvedValue({ id: f.input.userId })
        return f
    }

    it('checks live membership on invocation without substituting the payer for the owner', async () => {
        const f = privateModel()
        f.membershipService.resolveBillableUserId.mockResolvedValue('payer')
        await expect(f.service.assertCanUseModel(f.input)).resolves.toMatchObject({
            allowed: true,
            accessSource: ModelAccessSourceEnum.Direct,
            billableUserId: 'payer'
        })
        expect(f.automationCommands.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                input: { tenantId: f.input.tenantId, organizationId: f.input.organizationId, userId: f.input.userId }
            })
        )
        f.automationCommands.execute.mockResolvedValue(null)
        await expect(f.service.assertCanUseModel(f.input)).rejects.toThrow()
    })

    it('denies a private model to another actor or organization even if the binding and payer match', async () => {
        const f = privateModel()
        jest.mocked(RequestContext.currentUserId).mockReturnValue('other')
        await expect(f.service.resolveModelAccess(f.input)).resolves.toMatchObject({ allowed: false })
        jest.mocked(RequestContext.currentUserId).mockReturnValue(f.input.userId)
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue('other-org')
        await expect(f.service.resolveModelAccess(f.input)).resolves.toMatchObject({ allowed: false })
    })

    it('uses exact organization automation model authority without a personal plan', async () => {
        const f = createFixture()
        f.membershipService.hasActiveMembershipPlan.mockResolvedValue(true)
        f.membershipService.findModelAccess.mockResolvedValue(null)
        f.automationCommands.execute.mockResolvedValue(true)
        await expect(f.service.resolveModelAccess({ ...f.input, xpertId: 'assistant' })).resolves.toMatchObject({
            allowed: true,
            accessSource: ModelAccessSourceEnum.Direct,
            billableUserId: f.input.userId,
            organizationId: f.input.organizationId
        })
        expect(f.membershipService.findModelAccess).not.toHaveBeenCalled()
        expect(f.automationCommands.execute).toHaveBeenCalledWith(
            expect.objectContaining({
                assistantId: 'assistant',
                actor: { tenantId: f.input.tenantId, organizationId: f.input.organizationId, userId: f.input.userId }
            })
        )
    })

    it('does not use automation authority for a model without organization-owned credentials', async () => {
        const f = createFixture()
        f.model.modelProperties.api_key = ''
        f.membershipService.hasActiveMembershipPlan.mockResolvedValue(true)
        f.membershipService.findModelAccess.mockResolvedValue(null)
        f.membershipService.isModelAllowed.mockReturnValue(false)
        f.automationCommands.execute.mockResolvedValue(true)
        await expect(f.service.resolveModelAccess({ ...f.input, xpertId: 'assistant' })).resolves.toMatchObject({
            allowed: false
        })
        expect(f.automationCommands.execute).not.toHaveBeenCalled()
    })

    it('uses a saved model key directly when only a tenant membership exists', async () => {
        const { service, input, membershipService } = createFixture()

        await expect(service.resolveModelAccess(input)).resolves.toMatchObject({
            allowed: true,
            accessSource: ModelAccessSourceEnum.Direct,
            organizationId: input.organizationId,
            multiplier: 1
        })
        expect(membershipService.findModelAccess).not.toHaveBeenCalled()
        expect(membershipService.hasConsumableBalance).not.toHaveBeenCalled()
    })

    it.each([
        [AiModelTypeEnum.LLM, true],
        [AiModelTypeEnum.RERANK, false]
    ])(
        'honors the secret model type condition %s across runtime, catalog and default lookup',
        async (requiredType, active) => {
            const { service, input, membershipService } = createFixture([
                { variable: AI_MODEL_TYPE_VARIABLE, value: requiredType }
            ])

            await expect(service.resolveModelAccess(input)).resolves.toMatchObject({
                allowed: active,
                accessSource: active ? ModelAccessSourceEnum.Direct : null
            })
            await expect(service.canUseCatalogModels({ ...input, models: [input] })).resolves.toEqual([active])
            await expect(service.hasOrganizationModelCredentials(input)).resolves.toBe(active)
            if (active) {
                expect(membershipService.findModelAccess).not.toHaveBeenCalled()
            } else {
                expect(membershipService.findModelAccess).toHaveBeenCalled()
            }
        }
    )

    it('makes only the model with its own key available in the catalog', async () => {
        const { service, input, model, providerModelRepository } = createFixture()
        providerModelRepository.find.mockResolvedValue([
            model,
            { ...model, modelName: 'no-key-model', modelProperties: { endpoint_url: 'https://example.com/v1' } }
        ])

        await expect(
            service.canUseCatalogModels({
                ...input,
                models: [input, { ...input, copilotModelId: 'no-key-model' }]
            })
        ).resolves.toEqual([true, false])
    })

    it('keeps model keys direct for provider managers with an organization plan', async () => {
        const { service, input, membershipService, userRepository, user } = createFixture()
        membershipService.hasActiveMembershipPlan.mockResolvedValue(true)
        userRepository.findOne.mockResolvedValue({
            ...user,
            role: { rolePermissions: [{ permission: AIPermissionsEnum.COPILOT_EDIT, enabled: true }] }
        })

        await expect(service.resolveModelAccess(input)).resolves.toMatchObject({
            allowed: true,
            accessSource: ModelAccessSourceEnum.Direct
        })
        expect(membershipService.findModelAccess).not.toHaveBeenCalled()
    })

    it('checks the exact default model without resolving membership access', async () => {
        const { service, input, model, providerModelRepository, membershipService } = createFixture()
        await expect(service.hasOrganizationModelCredentials(input)).resolves.toBe(true)
        expect(providerModelRepository.findOne).toHaveBeenCalledWith({
            where: {
                tenantId: input.tenantId,
                providerId: model.providerId,
                modelName: input.copilotModelId,
                modelType: input.modelType
            }
        })

        providerModelRepository.findOne.mockResolvedValue(null)
        await expect(service.hasOrganizationModelCredentials({ ...input, copilotModelId: 'missing' })).resolves.toBe(
            false
        )
        expect(membershipService.findModelAccess).not.toHaveBeenCalled()
    })

    it.each([true, false])("preserves ordinary members' organization plan decision: %s", async (included) => {
        const { service, input, membershipService } = createFixture()
        membershipService.hasActiveMembershipPlan.mockResolvedValue(true)
        const plan = { id: 'organization-plan' }
        membershipService.findModelAccess.mockResolvedValue({
            organizationId: input.organizationId,
            membership: { planId: plan.id, plan }
        })
        membershipService.isModelAllowed.mockReturnValue(included)

        await expect(service.resolveModelAccess(input)).resolves.toMatchObject({
            allowed: included,
            accessSource: included ? ModelAccessSourceEnum.Plan : null,
            ...(included ? { planId: plan.id, multiplier: 2 } : {})
        })
        expect(membershipService.isModelAllowed).toHaveBeenCalledWith(
            plan,
            'openai-compatible',
            input.copilotModelId,
            input.copilotId,
            input.modelType
        )
    })

    it('preserves tenant plan access even when a tenant model has its own key', async () => {
        const { service, input, provider, copilot } = createFixture()
        provider.organizationId = null
        copilot.organizationId = null

        await expect(service.resolveModelAccess({ ...input, organizationId: null })).resolves.toMatchObject({
            allowed: true,
            accessSource: ModelAccessSourceEnum.Plan,
            planId: 'tenant-plan',
            multiplier: 2
        })
    })

    it.each(['provider', 'model', 'copilot'])('keeps an invalid or disabled %s unavailable', async (disabled) => {
        const { service, input, provider, model, copilot } = createFixture()
        if (disabled === 'provider') provider.isValid = false
        if (disabled === 'model') model.isValid = false
        if (disabled === 'copilot') copilot.enabled = false

        await expect(service.resolveModelAccess(input)).resolves.toMatchObject({
            allowed: false
        })
    })
})
