import { AIModelGetProviderQuery } from '../../ai-model/queries/get-provider.query'
import { GetCopilotProviderModelQuery } from '../../copilot-provider/queries/get-model.query'
import { ForbiddenException } from '@nestjs/common'
import {
    IApiPrincipal,
    UserType,
    AiModelTypeEnum,
    KnowledgebaseTypeEnum,
    LanguagesEnum,
    RolesEnum,
    VectorTypeEnum
} from '@xpert-ai/contracts'
import { runWithRequestContext as runWithApiPrincipal } from '@xpert-ai/plugin-sdk'
import { environment } from '@xpert-ai/server-config'
import { IntegrationService, runWithRequestContext } from '@xpert-ai/server-core'
import type { Queue } from 'bull'
import { DataSource, Repository } from 'typeorm'
import { CopilotModelGetEmbeddingsQuery, CopilotModelGetRerankQuery } from '../../copilot-model'
import { CopilotGetOneQuery } from '../../copilot/queries'
import { KnowledgeDocumentChunkService } from '../../knowledge-document/chunk/chunk.service'
import { XpertWorkspaceAccessService } from '../../xpert-workspace'
import { prepareKnowledgeFilter } from '../filter'
import { Knowledgebase } from '../persistence/knowledgebase.entity'
import { KnowledgebaseService } from '../management/knowledgebase.service'
import { VectorKnowledgeCandidateRetriever } from '../retrieval'
import { KnowledgebaseTaskService } from '../task'
import type { TKnowledgebaseRebuildEmbeddingJob } from '../shared/types'

function inRequestContext<T>(callback: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
        runWithRequestContext(
            {
                headers: { 'organization-id': 'org-1' },
                user: {
                    id: 'user-1',
                    tenantId: 'tenant-1',
                    preferredLanguage: LanguagesEnum.English,
                    role: { name: RolesEnum.ADMIN }
                }
            },
            () => {
                callback().then(resolve).catch(reject)
            }
        )
    })
}

function setup(options: { embeddingsAvailable?: boolean; rerankAvailable?: boolean } = {}) {
    const copilot = { id: 'copilot-1', modelProvider: { id: 'provider-1', providerName: 'test-provider' } }
    const knowledgebase = Object.assign(new Knowledgebase(), {
        id: 'kb-1',
        name: 'Knowledgebase',
        type: KnowledgebaseTypeEnum.Standard,
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        workspaceId: 'workspace-1',
        createdById: 'user-1',
        embeddingCollectionName: 'kb-1',
        metadataSchema: [],
        copilotModel: {
            id: 'embedding-1',
            model: 'embedding-model',
            modelType: AiModelTypeEnum.TEXT_EMBEDDING,
            copilot
        },
        rerankModelId: 'rerank-1',
        rerankModel: { id: 'rerank-1', model: 'rerank-model', modelType: AiModelTypeEnum.RERANK, copilot }
    })
    const rerankModel = { rerank: jest.fn(async () => []) }
    const query = jest.fn(async (input: unknown) => {
        if (input instanceof GetCopilotProviderModelQuery) return []
        if (input instanceof AIModelGetProviderQuery)
            return { getProviderModels: () => [], getModelManager: () => ({ getParameterRules: () => [] }) }
        if (input instanceof CopilotGetOneQuery) return copilot
        if (input instanceof CopilotModelGetRerankQuery) {
            if (options.rerankAvailable === false) throw new Error('rerank provider unavailable')
            return rerankModel
        }
        if (input instanceof CopilotModelGetEmbeddingsQuery) {
            if (!options.embeddingsAvailable) throw new Error('embedding provider unavailable')
            return {}
        }
        throw new Error('Unexpected model query')
    })
    const repository = {
        findOne: jest.fn(async (): Promise<Knowledgebase> => knowledgebase),
        update: jest.fn(),
        manager: { query: jest.fn(async () => [{ enrolled: false }]) }
    }
    const workspaceAccess = { assertCan: jest.fn() }
    const search = jest.fn(async () => ({ items: [] }))
    const command = jest.fn(async () => ({
        _vectorstoreType: () => VectorTypeEnum.PGVECTOR,
        structuredSimilaritySearchWithScore: search
    }))
    const service = new KnowledgebaseService(
        repository as unknown as Repository<Knowledgebase>,
        workspaceAccess as unknown as XpertWorkspaceAccessService,
        Object.create(IntegrationService.prototype) as IntegrationService,
        Object.create(KnowledgebaseTaskService.prototype) as KnowledgebaseTaskService,
        Object.create(DataSource.prototype) as DataSource,
        {} as Queue<TKnowledgebaseRebuildEmbeddingJob>
    )
    Object.defineProperty(service, 'queryBus', { value: { execute: query } })
    Object.defineProperty(service, 'commandBus', { value: { execute: command } })
    return { service, knowledgebase, repository, workspaceAccess, query, command, rerankModel, search }
}

describe('Knowledgebase rerank model access', () => {
    it('loads only the rerank model through the scoped read boundary and preserves model context', async () => {
        const { service, repository, workspaceAccess, query, command, rerankModel } = setup()
        const result = await inRequestContext(() =>
            service.getRerankModel('kb-1', { xpertId: 'xpert-1', threadId: 'thread-1' })
        )
        expect(result).toBe(rerankModel)
        expect(workspaceAccess.assertCan).toHaveBeenCalledWith('workspace-1', 'read')
        expect(repository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                relations: ['rerankModel', 'rerankModel.copilot', 'rerankModel.copilot.modelProvider']
            })
        )
        expect(query).toHaveBeenCalledTimes(1)
        expect(query).toHaveBeenCalledWith(
            expect.objectContaining({ options: expect.objectContaining({ xpertId: 'xpert-1', threadId: 'thread-1' }) })
        )
        expect(command).not.toHaveBeenCalled()
    })

    it('resolves an unsaved test model using a server-loaded provider without modifying the saved model', async () => {
        const { service, query, knowledgebase } = setup()
        await inRequestContext(() =>
            service.getRerankModel('kb-1', undefined, {
                copilotId: 'copilot-1',
                model: 'temporary-rerank',
                modelType: AiModelTypeEnum.RERANK,
                copilot: {
                    id: 'untrusted-copilot',
                    modelProvider: { credentials: { api_key: 'client-value' } }
                } as never
            })
        )
        expect(query).toHaveBeenCalledWith(expect.any(CopilotGetOneQuery))
        expect(query).toHaveBeenCalledWith(
            expect.objectContaining({
                copilot: expect.objectContaining({ id: 'copilot-1' }),
                copilotModel: expect.objectContaining({ model: 'temporary-rerank' })
            })
        )
        expect(knowledgebase.rerankModel.model).toBe('rerank-model')
    })

    it('enforces knowledgebase read access before resolving the rerank model', async () => {
        const { service, workspaceAccess, query } = setup()
        workspaceAccess.assertCan.mockRejectedValue(new ForbiddenException())
        await expect(inRequestContext(() => service.getRerankModel('kb-1'))).rejects.toBeInstanceOf(ForbiddenException)
        expect(query).not.toHaveBeenCalled()
    })

    it('uses the runtime binding both to select a knowledgebase and to open its vector store', async () => {
        const { service, knowledgebase, workspaceAccess, search } = setup({ embeddingsAvailable: true })
        knowledgebase.vectorStore = VectorTypeEnum.PGVECTOR
        workspaceAccess.assertCan.mockRejectedValue(new ForbiddenException())
        const findBound = jest.fn(async () => [knowledgebase])
        Object.assign(service, { assistantRetrieval: { findBound } })
        const retriever = new VectorKnowledgeCandidateRetriever(service, {} as KnowledgeDocumentChunkService)
        const scope = { tenantId: 'tenant-1', organizationId: 'org-1', xpertId: 'xpert-1' }
        const user: IApiPrincipal = {
            id: 'bot',
            tenantId: scope.tenantId,
            type: UserType.COMMUNICATION,
            principalType: 'api_key',
            apiKeyUserId: 'bot',
            ownerUserId: 'owner',
            resourceScope: { kind: 'assistant', xpertId: scope.xpertId },
            apiKey: { token: 'fixture', tenantId: scope.tenantId, userId: 'bot' }
        }
        await new Promise<void>((resolve, reject) =>
            runWithApiPrincipal({ headers: { 'organization-id': scope.organizationId }, user }, {}, () =>
                exercise().then(resolve, reject)
            )
        )
        async function exercise() {
            const {
                items: [library]
            } = await service.findAllForSearch([knowledgebase.id], scope)
            await retriever.retrieve({
                knowledgebase: library,
                query: 'test',
                scope,
                modelContext: { xpertId: scope.xpertId },
                preparedFilter: prepareKnowledgeFilter({
                    knowledgebase: library,
                    vectorBackend: VectorTypeEnum.PGVECTOR
                })
            })
            expect(findBound).toHaveBeenCalledWith(
                expect.objectContaining({ assistantId: scope.xpertId }),
                [library.id],
                { xpertId: scope.xpertId },
                expect.objectContaining({ relations: expect.arrayContaining(['copilotModel']) })
            )
            expect(search).toHaveBeenCalledTimes(1)
            expect(workspaceAccess.assertCan).not.toHaveBeenCalled()
            await expect(service.findOne(library.id)).rejects.toBeInstanceOf(ForbiddenException)
        }
    })

    it.each([
        ['getSearchVectorStore', ''],
        ['getGraphSearchVectorStore', ':graph-entities']
    ] as const)('%s reads a legacy collection without overwriting a concurrent rebuild', async (method, suffix) => {
        const { service, knowledgebase, repository, command } = setup({ embeddingsAvailable: true })
        knowledgebase.vectorStore = VectorTypeEnum.PGVECTOR
        Object.assign(knowledgebase.copilotModel, { options: { dimensions: 3 } })
        repository.findOne.mockImplementationOnce(async () => {
            const snapshot = Object.assign(new Knowledgebase(), knowledgebase, { embeddingCollectionName: null })
            // The rebuild promotes a collection after the search takes its initial snapshot.
            Object.assign(knowledgebase, { embeddingCollectionName: 'rebuilt', embeddingRevision: 2 })
            return snapshot
        })
        await inRequestContext(() => service[method](knowledgebase.id))
        await inRequestContext(() => service[method](knowledgebase.id))
        expect(command).toHaveBeenNthCalledWith(
            1,
            expect.objectContaining({
                config: expect.objectContaining({ collectionName: knowledgebase.id + suffix })
            })
        )
        expect(command).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                config: expect.objectContaining({ collectionName: 'rebuilt' + suffix })
            })
        )
        expect(repository.update).not.toHaveBeenCalled()
    })

    it('still initializes legacy metadata for indexing callers', async () => {
        const { service, knowledgebase, repository } = setup({ embeddingsAvailable: true })
        const legacy = Object.assign(new Knowledgebase(), knowledgebase, {
            embeddingCollectionName: null,
            vectorStore: VectorTypeEnum.PGVECTOR
        })
        Object.assign(legacy.copilotModel, { options: { dimensions: 3 } })
        await inRequestContext(() => service.getActiveVectorStore(legacy, true, undefined, { rerankEnabled: false }))
        expect(repository.update).toHaveBeenCalledWith(
            legacy.id,
            expect.objectContaining({
                embeddingCollectionName: legacy.id,
                embeddingRevision: 1,
                embeddingDimensions: 3
            })
        )
    })

    it('does not initialize the final rerank model during vector candidate retrieval', async () => {
        const previousVectorStore = environment.vectorStore
        environment.vectorStore = VectorTypeEnum.PGVECTOR
        try {
            const { service, knowledgebase, query } = setup({ embeddingsAvailable: true, rerankAvailable: false })
            const retriever = new VectorKnowledgeCandidateRetriever(service, {} as KnowledgeDocumentChunkService)
            const result = await inRequestContext(() =>
                retriever.retrieve({
                    knowledgebase,
                    query: 'quality requirements',
                    scope: { tenantId: 'tenant-1', organizationId: 'org-1' },
                    modelContext: { xpertId: 'xpert-1', threadId: 'thread-1' },
                    preparedFilter: prepareKnowledgeFilter({ knowledgebase, vectorBackend: VectorTypeEnum.PGVECTOR })
                })
            )
            expect(result.candidates).toEqual([])
            expect(query.mock.calls.some(([input]) => input instanceof CopilotModelGetRerankQuery)).toBe(false)
        } finally {
            environment.vectorStore = previousVectorStore
        }
    })
})
