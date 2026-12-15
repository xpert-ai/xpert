import { AuthorizeManagedModelQuery } from '../../model-access/queries/index'
import { assertEmbeddingConfiguration } from '../../copilot-model/utils/embedding-configuration'
import { knowledgebaseWriteInput } from '../management/knowledgebase-write-input'
import { AiModelTypeEnum, IKnowledgebase, KnowledgebasePermission, KnowledgebaseTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { BoundedEmbeddings } from '../../copilot-model/utils/embedding-batches'
import { createFixture } from '../../model-access/testing/model-access-service.test-fixture'
import { CopilotCheckLimitHandler } from '../../copilot-user/commands/handlers/check-limit.handler'
import { CopilotCheckLimitCommand } from '../../copilot-user/commands/check-limit.command'
import { managedQueryEmbedding } from './managed-query-embedding'
import { AuthorizeManagedModelHandler } from '../../model-access/queries/handlers/authorize-managed-model.handler'
import { ModelAccessTargetsService } from '../../model-access/catalog/model-access-targets.service'
import { configuredEmbeddingFingerprint } from './embedding-state'

function library(): IKnowledgebase {
    const kb: IKnowledgebase = {
        id: 'kb',
        name: 'library',
        tenantId: 'tenant-1',
        permission: KnowledgebasePermission.Public,
        type: KnowledgebaseTypeEnum.Standard,
        copilotModelId: 'embedding',
        copilotModel: {
            id: 'embedding',
            tenantId: 'tenant-1',
            copilotId: 'copilot-1',
            modelType: AiModelTypeEnum.TEXT_EMBEDDING,
            model: 'embed',
            copilot: {
                id: 'copilot-1',
                name: 'tenant connector',
                tenantId: 'tenant-1',
                visibility: 'tenant',
                enabled: true,
                modelProvider: {
                    id: 'provider-1',
                    copilotId: 'copilot-1',
                    tenantId: 'tenant-1',
                    providerName: 'openai'
                }
            }
        }
    }
    kb.embeddingDimensions = 1024
    kb.embeddingModelFingerprint = configuredEmbeddingFingerprint(kb.copilotModel, 1024)
    return kb
}
const target = {
    tenantId: 'tenant-1',
    organizationId: 'org-1',
    userId: 'reader',
    copilotId: 'copilot-1',
    copilotModelId: 'embed',
    modelType: AiModelTypeEnum.TEXT_EMBEDDING
}
function fixture() {
    const {
        service,
        membershipService,
        providersService,
        copilotRepository,
        queryBus,
        providerModelRepository,
        publicationRepository
    } = createFixture()
    const targets = new ModelAccessTargetsService(
        queryBus as never,
        copilotRepository as never,
        providerModelRepository as never,
        providersService as never,
        publicationRepository as never
    )
    const resolve = jest.fn()
    const handler = new AuthorizeManagedModelHandler(targets, membershipService as never, { execute: resolve } as never)
    const issue = (kb = library()) => {
        resolve.mockResolvedValueOnce(managedQueryEmbedding(kb))
        return handler.execute(new AuthorizeManagedModelQuery(kb.id))
    }

    const authorize = jest.fn().mockResolvedValue({
        membershipId: 'm',
        planId: 'plan',
        organizationId: null,
        multiplier: 2,
        allowPersonalPoints: false
    })
    Object.assign(membershipService, { resolveConsumptionEntitlement: authorize })
    providersService.getProvider.mockReturnValue({
        getProviderModels: () => [{ model: 'embed', model_type: AiModelTypeEnum.TEXT_EMBEDDING }],
        getProviderSchema: () => ({ provider: 'openai' })
    })
    copilotRepository.findOne.mockResolvedValue(library().copilotModel.copilot)
    return { service, authorize, copilotRepository, membershipService, issue, handler, resolve }
}
describe('resource-bound query embeddings', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant-1')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('reader')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org-1')
    })
    afterEach(() => jest.restoreAllMocks())
    it('uses the reader entitlement without conferring direct access', async () => {
        const { service, authorize, membershipService, issue } = fixture()
        const managed = { invocation: await issue(), providerId: 'provider-1' }
        await expect(service.assertCanUseModel({ ...target, managed })).resolves.toMatchObject({
            billableUserId: 'reader',
            multiplier: 2,
            planId: 'plan',
            entitlement: { membershipId: 'm', organizationId: null, allowPersonalPoints: false }
        })
        await expect(service.assertCanUseModel({ ...target, managed })).rejects.toThrow()
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({ organizationId: 'org-1', ownerOrganizationId: null, userId: 'reader' })
        )
        expect(membershipService.assertCanUse).not.toHaveBeenCalled()
        expect(membershipService.resolveBillableUserId).not.toHaveBeenCalled()
    })
    it('does not promote private, workspace, or externally hosted libraries', () => {
        for (const changes of [
            { permission: KnowledgebasePermission.Private },
            { workspaceId: 'private' },
            { type: KnowledgebaseTypeEnum.FAQ },
            { type: KnowledgebaseTypeEnum.External }
        ])
            expect(managedQueryEmbedding({ ...library(), ...changes })).toBeUndefined()
    })
    it('keeps separately licensed and private organization connections on ordinary access', () => {
        const kb = library()
        kb.organizationId = 'org-1'
        kb.permission = KnowledgebasePermission.Organization
        expect(managedQueryEmbedding(kb)).toBeUndefined()
        Object.assign(kb.copilotModel.copilot, { organizationId: 'org-1', visibility: 'private' })
        expect(managedQueryEmbedding(kb)).toBeUndefined()
    })
    it('uses the runtime organization only for its own shared connection', async () => {
        const { issue, authorize, copilotRepository } = fixture()
        const kb = library()
        kb.organizationId = 'org-1'
        kb.permission = KnowledgebasePermission.Organization
        kb.copilotModel.organizationId = 'org-1'
        const connection = kb.copilotModel.copilot
        connection.organizationId = 'org-1'
        connection.visibility = 'organization'
        connection.modelProvider.organizationId = 'org-1'
        copilotRepository.findOne.mockResolvedValue(connection)
        await issue(kb)
        expect(authorize).toHaveBeenCalledWith(
            expect.objectContaining({ ownerOrganizationId: 'org-1', organizationId: 'org-1' })
        )
        expect(() => managedQueryEmbedding({ ...kb, organizationId: 'other' })).toThrow()
    })
    it('does not issue a managed invocation without a billable reader', () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(undefined)
        expect(managedQueryEmbedding(library())).toBeUndefined()
    })
    it('checks tenant, owner, current model, connection and index fingerprint', async () => {
        const kb = library()
        kb.embeddingDimensions = 1024
        kb.embeddingModelFingerprint = configuredEmbeddingFingerprint(kb.copilotModel, 1024)
        expect(managedQueryEmbedding(kb)).toBeDefined()
        for (const changes of [{ tenantId: 'other' }, { copilotModelId: 'other' }])
            expect(() => managedQueryEmbedding({ ...kb, ...changes })).toThrow()
        const { issue } = fixture()
        kb.copilotModel.copilot.modelProvider.tenantId = 'other'
        await expect(issue(kb)).rejects.toThrow()
        kb.copilotModel.copilot.modelProvider.tenantId = 'tenant-1'
        kb.copilotModel.copilot.visibility = 'private'
        await expect(issue(kb)).rejects.toThrow()
    })
    it('strips index state at creation and update without mutating the input', () => {
        const input = {
            ...library(),
            embeddingCollectionName: 'test',
            embeddingRevision: 3,
            pendingEmbeddingDimensions: 20
        }
        const safe = knowledgebaseWriteInput(input)
        expect(safe.embeddingDimensions).toBeUndefined()
        expect(safe.embeddingModelFingerprint).toBeUndefined()
        expect(safe.embeddingCollectionName).toBeUndefined()
        expect(safe.embeddingRevision).toBeUndefined()
        expect(safe.pendingEmbeddingDimensions).toBeUndefined()
        expect(input.embeddingDimensions).toBe(1024)
    })
    it('requires the trusted resource resolver even for a matching connection', async () => {
        const { handler, resolve, authorize } = fixture()
        resolve.mockRejectedValueOnce(new Error('access denied'))
        await expect(handler.execute(new AuthorizeManagedModelQuery('kb'))).rejects.toThrow('access denied')
        resolve.mockResolvedValueOnce(managedQueryEmbedding(library()))
        await expect(handler.execute(new AuthorizeManagedModelQuery('other'))).rejects.toThrow()
        expect(authorize).not.toHaveBeenCalled()
    })
    it('accepts only the context window difference on legacy explicit-dimension indexes', () => {
        const kb = library()
        const resolved = { ...kb.copilotModel, options: { context_size: 512 } }
        const index = managedQueryEmbedding(kb).index
        expect(() => assertEmbeddingConfiguration(resolved, index)).not.toThrow()
        expect(() => assertEmbeddingConfiguration({ ...resolved, model: 'other' }, index)).toThrow()
        expect(() => assertEmbeddingConfiguration({ ...resolved, options: { dimensions: 768 } }, index)).toThrow()
        expect(() => assertEmbeddingConfiguration({ ...resolved, options: { encoding: 'different' } }, index)).toThrow()
        const probed = { ...index, fingerprint: configuredEmbeddingFingerprint(resolved, 1024) }
        expect(() => assertEmbeddingConfiguration(resolved, probed)).not.toThrow()
        expect(() => assertEmbeddingConfiguration({ ...resolved, options: { context_size: 2048 } }, probed)).toThrow()
    })
    it.each([
        { embeddingDimensions: null },
        { embeddingDimensions: 0 },
        { embeddingDimensions: -1 },
        { embeddingDimensions: 1.2 },
        { embeddingDimensions: null, embeddingModelFingerprint: 'a'.repeat(64) },
        { embeddingModelFingerprint: null },
        { embeddingModelFingerprint: 'invalid' }
    ])('requires usable index metadata %j', (changes) => {
        expect(() => managedQueryEmbedding({ ...library(), ...changes })).toThrow()
    })
    it('rejects copied objects, model substitution, provider changes and cross-scope delivery', async () => {
        const { service, issue } = fixture()
        const invocation = await issue()
        await expect(
            service.assertCanUseModel({
                ...target,
                managed: { invocation: JSON.parse(JSON.stringify(invocation)), providerId: 'provider-1' }
            })
        ).rejects.toThrow()
        await expect(
            service.assertCanUseModel({ ...target, managed: { invocation, providerId: 'replaced' } })
        ).rejects.toThrow()
        for (const changes of [
            { copilotModelId: 'other' },
            { modelType: AiModelTypeEnum.LLM },
            { userId: 'intruder' },
            { tenantId: 'other' },
            { organizationId: 'other' }
        ])
            await expect(
                service.assertCanUseModel({
                    ...target,
                    ...changes,
                    managed: { invocation: await issue(), providerId: 'provider-1' }
                })
            ).rejects.toThrow()
    })
    it('rejects revoked and replaced connections before billing', async () => {
        const { issue, authorize, copilotRepository } = fixture()
        const kb = library()
        const copilot = kb.copilotModel.copilot
        copilotRepository.findOne.mockResolvedValue({ ...copilot, enabled: false })
        await expect(issue(kb)).rejects.toThrow()
        copilotRepository.findOne.mockResolvedValue({
            ...copilot,
            modelProvider: { ...copilot.modelProvider, id: 'replaced' }
        })
        await expect(issue(kb)).rejects.toThrow()
        expect(authorize).not.toHaveBeenCalled()
    })
    it.each(['user', 'organization'])('enforces the runtime %s token ceiling', async (limit) => {
        const { service, issue } = fixture()
        const summary = (scope: string) => ({
            getUsageSummary: jest.fn().mockResolvedValue({ tokenLimit: 10, tokenUsed: scope === limit ? 10 : 0 })
        })
        const user = summary('user'),
            org = summary('organization')
        const handler = new CopilotCheckLimitHandler(user as never, org as never, service, {
            t: jest.fn().mockResolvedValue('exhausted')
        } as never)
        await expect(
            handler.execute(
                new CopilotCheckLimitCommand({
                    ...target,
                    model: 'embed',
                    copilot: library().copilotModel.copilot,
                    invocation: await issue()
                })
            )
        ).rejects.toThrow('exhausted')
        expect(user.getUsageSummary).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 'reader', organizationId: 'org-1', orgId: null })
        )
    })
    it('does not expose document indexing through a query model', async () => {
        const backend = { embedDocuments: jest.fn(), embedQuery: jest.fn().mockResolvedValue([1]) }
        const query = new BoundedEmbeddings(backend, 10, 1)
        await expect(new BoundedEmbeddings(backend, 10, 2).embedQuery('short')).rejects.toThrow()
        await expect(query.embedQuery('query')).resolves.toEqual([1])
        await expect(query.embedDocuments(['document'])).rejects.toThrow()
        expect(backend.embedDocuments).not.toHaveBeenCalled()
    })
})
