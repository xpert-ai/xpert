import {
    AiModelTypeEnum,
    LanguagesEnum,
    ModelAccessUnavailableReasonEnum,
    RolesEnum,
    SecretTokenBindingType,
    UserType
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { AssistantModelSelectionService } from './assistant-model-selection.service'

describe('AssistantModelSelectionService', () => {
    const primary = {
        copilotId: 'provider-a',
        modelType: AiModelTypeEnum.LLM,
        model: 'primary'
    }
    const fast = {
        copilotId: 'provider-b',
        modelType: AiModelTypeEnum.LLM,
        model: 'fast'
    }
    const xpert = {
        id: 'assistant-1',
        tenantId: 'tenant-1',
        organizationId: 'organization-1',
        agent: { key: 'primary-agent', copilotModel: primary },
        options: { modelSelection: { allowedModels: [fast] } }
    }

    let userPreferenceService: {
        getDomain: jest.Mock
        setDomain: jest.Mock
        clearDomain: jest.Mock
    }
    let modelAccessService: {
        canUseCatalogModels: jest.Mock
        getCatalogModelLabels: jest.Mock
        resolveModelAccess: jest.Mock
    }
    let configService: { get: jest.Mock }
    let service: AssistantModelSelectionService

    beforeEach(() => {
        jest.restoreAllMocks()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'user-1', type: UserType.USER })
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user-1')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization-1')
        userPreferenceService = {
            getDomain: jest.fn().mockResolvedValue(null),
            setDomain: jest.fn().mockResolvedValue(undefined),
            clearDomain: jest.fn().mockResolvedValue(true)
        }
        modelAccessService = {
            resolveModelAccess: jest.fn().mockResolvedValue({ allowed: true, unavailableReason: null }),
            canUseCatalogModels: jest.fn().mockResolvedValue([true, true]),
            getCatalogModelLabels: jest.fn().mockResolvedValue([null, null])
        }
        configService = { get: jest.fn().mockReturnValue('http://localhost:3000') }
        service = new AssistantModelSelectionService(
            userPreferenceService as never,
            modelAccessService as never,
            configService as never
        )
    })

    it('distinguishes display selection, explicit pin of the current role and clearing a preference', async () => {
        const queries = {
            execute: jest.fn().mockResolvedValue([
                {
                    id: primary.copilotId,
                    defaultModels: { primary },
                    providerWithModels: { models: [{ model: primary.model, model_type: AiModelTypeEnum.LLM }] }
                }
            ])
        }
        const follow = {
            ...xpert,
            agent: { key: 'main' },
            options: { modelSelection: { allowedModels: [fast], defaultModelRole: 'primary' as const } }
        }
        const scoped = new AssistantModelSelectionService(
            userPreferenceService as never,
            modelAccessService as never,
            configService as never,
            queries as never
        )
        const view = await scoped.getModels(follow)
        expect(view.preference_model_id).toBeNull()
        expect(view.selected_model_id).toBeTruthy()
        await scoped.setPreference(follow, view.selected_model_id)
        expect(userPreferenceService.setDomain).toHaveBeenCalledWith(xpert.id, 'modelSelection', {
            selectedModelId: view.selected_model_id
        })
        await scoped.setPreference(follow, null)
        expect(userPreferenceService.clearDomain).toHaveBeenCalled()
    })

    it.each([
        [ModelAccessUnavailableReasonEnum.MembershipRequired, 'application_trial_unavailable', 403],
        [ModelAccessUnavailableReasonEnum.QuotaExhausted, 'application_credit_limit', 402],
        [ModelAccessUnavailableReasonEnum.ModelDisabled, 'application_primary_model_unavailable', 403]
    ])(
        'returns an application business error for %s without exposing model configuration',
        async (reason, code, status) => {
            jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
            jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
                id: 'user-1',
                type: UserType.USER,
                role: { name: RolesEnum.APP_USER }
            } as ReturnType<typeof RequestContext.currentUser>)
            modelAccessService.resolveModelAccess.mockResolvedValue({ allowed: false, unavailableReason: reason })
            await expect(service.resolveSelection(xpert)).rejects.toMatchObject({ status, response: { code } })
        }
    )

    it.each([
        null,
        SecretTokenBindingType.USER_XPERT,
        SecretTokenBindingType.ENTERPRISE_XPERT,
        SecretTokenBindingType.PUBLIC,
        SecretTokenBindingType.PUBLIC_XPERT
    ])('uses only the member’s published, available choices and personal preference via %s', async (auth) => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
            id: 'user-1',
            type: UserType.USER,
            role: { name: RolesEnum.APP_USER }
        } as ReturnType<typeof RequestContext.currentUser>)
        if (auth) {
            ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
                principalType: 'client_secret',
                clientSecretBindingType: auth,
                resourceScope: { kind: 'assistant', xpertId: 'assistant-1' },
                requestedUserId: [SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT].includes(auth)
                    ? null
                    : 'user-1'
            })
        }
        const fastId = service.getModelId(fast)
        await service.setPreference(xpert, fastId)
        expect(userPreferenceService.setDomain).toHaveBeenCalledWith('assistant-1', 'modelSelection', {
            selectedModelId: fastId
        })
        userPreferenceService.getDomain.mockResolvedValue({ selectedModelId: fastId })
        await expect(service.getModels(xpert)).resolves.toMatchObject({
            selected_model_id: fastId,
            preference_persistable: true
        })
        await expect(service.resolveSelection(xpert)).resolves.toMatchObject({ id: fastId, source: 'preference' })
        await expect(service.resolveSelection(xpert, { explicitModelId: fastId })).resolves.toMatchObject({
            id: fastId,
            source: 'explicit'
        })
        modelAccessService.canUseCatalogModels.mockImplementation(async ({ models }) =>
            models.map((model) => model.copilotModelId === primary.model)
        )
        await expect(service.setPreference(xpert, fastId)).rejects.toMatchObject({
            response: { code: 'ASSISTANT_MODEL_UNAVAILABLE' }
        })
        await expect(service.resolveSelection(xpert, { explicitModelId: fastId })).rejects.toMatchObject({
            response: { code: 'ASSISTANT_MODEL_UNAVAILABLE' }
        })
        const catalog = await service.getModels(xpert)
        expect(catalog.models.map((model) => model.id)).toEqual([service.getModelId(primary)])
        expect(userPreferenceService.clearDomain).toHaveBeenCalledWith('assistant-1', 'modelSelection', {
            selectedModelId: fastId
        })
        await expect(
            service.resolveSelection(xpert, { continuationModelId: fastId, continuationModelSnapshot: fast })
        ).resolves.toMatchObject({ model: primary, source: 'fallback' })
        await expect(service.setPreference(xpert, 'unpublished')).rejects.toMatchObject({
            response: { code: 'ASSISTANT_MODEL_NOT_ALLOWED' }
        })
    })

    it('returns Primary first and a saved available preference', async () => {
        const fastId = service.getModelId(fast)
        userPreferenceService.getDomain.mockResolvedValue({ selectedModelId: fastId })

        const result = await service.getModels(xpert as never)

        expect(result.models.map((model) => model.label)).toEqual(['primary', 'fast'])
        expect(result.models[0]?.default).toBe(true)
        expect(result.selected_model_id).toBe(fastId)
        expect(result.preference_persistable).toBe(true)
        expect(modelAccessService.canUseCatalogModels).toHaveBeenCalledWith(
            expect.objectContaining({
                tenantId: 'tenant-1',
                organizationId: 'organization-1',
                userId: 'user-1',
                xpertId: 'assistant-1'
            })
        )
    })

    it('localizes catalog model labels using the request language', async () => {
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.SimplifiedChinese)
        modelAccessService.getCatalogModelLabels.mockResolvedValue([
            {
                provider: 'provider-a',
                providerIconSmall: { en_US: 'icon.svg' },
                providerBackground: '#f0f0f0',
                modelLabel: { en_US: 'Primary', zh_Hans: '主模型' },
                providerLabel: { en_US: 'Provider A' }
            },
            { modelLabel: { en_US: 'Fast', zh_Hans: '快速模型' }, providerLabel: { zh_Hans: '供应商 B' } }
        ])

        const result = await service.getModels(xpert as never)

        expect(result.models).toEqual([
            expect.objectContaining({
                label: '主模型',
                description: 'Provider A',
                avatar: {
                    url: 'http://localhost:3000/api/ai-model/provider/provider-a/icon_small/zh_Hans?organizationId=organization-1',
                    background: '#f0f0f0'
                }
            }),
            expect.objectContaining({ label: '快速模型', description: '供应商 B' })
        ])
    })

    it('atomically clears an unavailable preference and falls back to Primary', async () => {
        const fastId = service.getModelId(fast)
        const preference = { selectedModelId: fastId }
        userPreferenceService.getDomain.mockResolvedValue(preference)
        modelAccessService.canUseCatalogModels.mockResolvedValue([true, false])

        const result = await service.getModels(xpert as never)

        expect(userPreferenceService.clearDomain).toHaveBeenCalledWith('assistant-1', 'modelSelection', preference)
        expect(result.selected_model_id).toBe(service.getModelId(primary))
        expect(result.models.map((model) => model.id)).toEqual([service.getModelId(primary)])
    })

    it('uses explicit selection ahead of preference and rejects invalid ids', async () => {
        const fastId = service.getModelId(fast)
        userPreferenceService.getDomain.mockResolvedValue({ selectedModelId: service.getModelId(primary) })

        await expect(service.resolveSelection(xpert as never, { explicitModelId: fastId })).resolves.toMatchObject({
            id: fastId,
            source: 'explicit',
            model: fast
        })
        await expect(
            service.resolveSelection(xpert as never, { explicitModelId: 'mdl_not_allowed' })
        ).rejects.toBeInstanceOf(BadRequestException)
    })

    it('keeps continuation snapshots and falls back from an invalid retry model', async () => {
        const sourceId = service.getModelId(fast)

        await expect(
            service.resolveSelection(xpert as never, {
                continuationModelId: sourceId,
                continuationModelSnapshot: { ...fast, options: { temperature: 0.7 } },
                continuationSource: 'explicit'
            })
        ).resolves.toMatchObject({
            id: sourceId,
            source: 'explicit',
            model: { ...fast, options: { temperature: 0.7 } }
        })

        await expect(service.resolveSelection(xpert as never, { retryModelId: 'mdl_removed' })).resolves.toMatchObject({
            id: service.getModelId(primary),
            source: 'fallback'
        })
    })

    it.each(['missing', 'unavailable'] as const)(
        'returns a distinct typed %s model error without falling back',
        async (reason) => {
            const modelId = reason === 'missing' ? 'mdl_removed' : service.getModelId(fast)
            modelAccessService.canUseCatalogModels.mockResolvedValue([true, false])
            let failure: unknown
            try {
                await service.resolveSelection(xpert as never, { explicitModelId: modelId })
            } catch (error) {
                failure = error
            }
            expect(failure).toBeInstanceOf(BadRequestException)
            if (!(failure instanceof BadRequestException)) throw new Error('Expected model admission rejection')
            expect(failure.getResponse()).toMatchObject({
                statusCode: 400,
                code: reason === 'missing' ? 'ASSISTANT_MODEL_NOT_ALLOWED' : 'ASSISTANT_MODEL_UNAVAILABLE',
                modelId
            })
            expect(userPreferenceService.getDomain).not.toHaveBeenCalled()
            expect(userPreferenceService.setDomain).not.toHaveBeenCalled()
        }
    )

    it('writes and clears only the modelSelection preference domain', async () => {
        const fastId = service.getModelId(fast)

        await service.setPreference(xpert as never, fastId)
        expect(userPreferenceService.setDomain).toHaveBeenCalledWith('assistant-1', 'modelSelection', {
            selectedModelId: fastId
        })

        await service.setPreference(xpert as never, null)
        expect(userPreferenceService.clearDomain).toHaveBeenCalledWith('assistant-1', 'modelSelection')
    })

    it('does not persist preferences for API principals', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'api_key'
        } as never)

        expect((await service.getModels(xpert)).preference_persistable).toBe(false)
        await expect(service.setPreference(xpert as never, service.getModelId(fast))).rejects.toBeInstanceOf(
            ForbiddenException
        )
    })

    it('does not persist a user session preference without a matching acting member', async () => {
        ;(RequestContext.currentApiPrincipal as jest.Mock).mockReturnValue({
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT
        })

        expect((await service.getModels(xpert)).preference_persistable).toBe(false)
    })
})
