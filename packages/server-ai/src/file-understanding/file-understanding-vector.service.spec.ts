import { AiProviderRole } from '@xpert-ai/contracts'
import { ResolveDefaultModelQuery } from '../copilot'
import { CopilotModelGetEmbeddingsQuery } from '../copilot-model'
import { createEmbeddingFingerprint } from '../knowledgebase/embedding/embedding-state'
import { RagCreateVStoreCommand } from '../rag-vstore'
import { platformFailure } from '../plugin-resource/app-platform/platform-error'
import { FileAsset, FileChunk } from './entities'
import { FileUnderstandingVectorService } from './file-understanding-vector.service'

function createService(options?: { addDocuments?: jest.Mock }) {
    const vectorStore = {
        addDocuments: options?.addDocuments ?? jest.fn().mockResolvedValue(undefined),
        similaritySearchWithScore: jest.fn(),
        delete: jest.fn()
    }
    const fileEmbeddingRepository = {
        find: jest.fn().mockResolvedValue([]),
        create: jest.fn((entity) => entity),
        upsert: jest.fn().mockResolvedValue({})
    }
    const commandBus = {
        execute: jest.fn(async (command) => {
            if (command instanceof RagCreateVStoreCommand) {
                return vectorStore
            }
            return null
        })
    }
    const embeddings = {
        embedQuery: jest.fn().mockResolvedValue([0.1, 0.2, 0.3]),
        embedDocuments: jest.fn(async (documents: string[]) => documents.map(() => [0.1, 0.2, 0.3]))
    }
    const copilot = {
        id: 'copilot-1',
        role: AiProviderRole.Embedding,
        enabled: true,
        modelProvider: {
            id: 'provider-1',
            providerName: 'openai',
            providerType: 'openai',
            options: { endpoint: 'https://api.example' }
        },
        copilotModel: {
            id: 'model-1',
            model: 'text-embedding-v4',
            options: { dimensions: 3 }
        }
    }
    const queryBus = {
        execute: jest.fn(async (query) => {
            if (query instanceof ResolveDefaultModelQuery) {
                return copilot
            }
            if (query instanceof CopilotModelGetEmbeddingsQuery) {
                return embeddings
            }
            return null
        })
    }
    const service = Reflect.construct(FileUnderstandingVectorService, [
        fileEmbeddingRepository,
        commandBus,
        queryBus
    ]) as FileUnderstandingVectorService
    return {
        service,
        fileEmbeddingRepository,
        commandBus,
        queryBus,
        vectorStore,
        copilot,
        embeddings
    }
}

function asset(overrides: Partial<FileAsset>): FileAsset {
    return {
        id: 'file-1',
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        ...overrides
    } as FileAsset
}

function chunk(id: string): FileChunk {
    return {
        id,
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        fileAssetId: 'file-1',
        artifactId: 'artifact-1',
        orderNo: id === 'chunk-1' ? 0 : 1,
        content: `content for ${id}`,
        tokenCount: 4,
        anchor: { chunk: id === 'chunk-1' ? 0 : 1 }
    } as FileChunk
}

function expectedFingerprint() {
    return createEmbeddingFingerprint({
        provider: 'openai',
        model: 'text-embedding-v4',
        dimensions: 3,
        options: { dimensions: 3 },
        providerConfig: {
            providerId: 'provider-1',
            providerName: 'openai',
            providerType: 'openai',
            options: { endpoint: 'https://api.example' }
        }
    })
}

describe('FileUnderstandingVectorService', () => {
    it('does not attribute host model-resolution failures to the provider', async () => {
        const f = createService()
        f.queryBus.execute.mockRejectedValueOnce(Object.assign(new Error('permission denied'), { status: 401 }))
        await expect(f.service.searchChunkIds(asset({ parseMode: 'deep' }), 'query', 3)).rejects.toMatchObject({
            code: 'file_understanding_vector_index_failed'
        })
        f.queryBus.execute.mockResolvedValueOnce(null)
        await expect(f.service.searchChunkIds(asset({ parseMode: 'deep' }), 'query', 3)).rejects.toMatchObject({
            code: 'file_understanding_embedding_unavailable'
        })
    })
    it('classifies authentication only when an actual embedding call rejects', async () => {
        const f = createService()
        f.embeddings.embedDocuments.mockRejectedValueOnce(Object.assign(new Error('secret'), { status: 401 }))
        f.vectorStore.addDocuments.mockImplementation(async (documents) => {
            const call = f.commandBus.execute.mock.calls.at(-1)[0] as RagCreateVStoreCommand
            await call.embeddings.embedDocuments(
                documents.map((document: { pageContent: string }) => document.pageContent)
            )
        })
        await expect(f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])).rejects.toMatchObject({
            code: 'file_understanding_embedding_provider_failed',
            message: expect.stringContaining('FILE_EMBEDDING_PROVIDER:credentials:')
        })
        expect(f.fileEmbeddingRepository.upsert).not.toHaveBeenCalled()
    })

    it('classifies the dimension probe at its provider invocation boundary', async () => {
        const f = createService()
        f.copilot.copilotModel.options.dimensions = 0
        f.embeddings.embedQuery.mockRejectedValueOnce(Object.assign(new Error('secret'), { status: 429 }))
        await expect(f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])).rejects.toMatchObject({
            code: 'file_understanding_embedding_provider_failed',
            message: expect.stringContaining('FILE_EMBEDDING_PROVIDER:rate_limit:')
        })
        expect(f.fileEmbeddingRepository.upsert).not.toHaveBeenCalled()
    })

    it.each(['create-store', 'read-metadata', 'write-metadata', 'write-vectors'] as const)(
        'does not classify %s failures as provider authentication failures',
        async (stage) => {
            const f = createService()
            const failure = Object.assign(new Error('permission denied for table file_embedding'), { status: 403 })
            if (stage === 'create-store') f.commandBus.execute.mockRejectedValueOnce(failure)
            if (stage === 'read-metadata') f.fileEmbeddingRepository.find.mockRejectedValueOnce(failure)
            if (stage === 'write-metadata') f.fileEmbeddingRepository.upsert.mockRejectedValueOnce(failure)
            if (stage === 'write-vectors') f.vectorStore.addDocuments.mockRejectedValueOnce(failure)
            await expect(f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])).rejects.toMatchObject(
                {
                    code: 'file_understanding_vector_index_failed'
                }
            )
        }
    )

    it.each(['model', 'store'] as const)('separates search failures from the %s boundary', async (source) => {
        const f = createService()
        const indexed = await f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
        f.fileEmbeddingRepository.find.mockResolvedValue(indexed)
        const failure = Object.assign(new Error('private endpoint'), { status: 403 })
        if (source === 'store') f.vectorStore.similaritySearchWithScore.mockRejectedValueOnce(failure)
        else {
            f.embeddings.embedQuery.mockRejectedValueOnce(failure)
            f.vectorStore.similaritySearchWithScore.mockImplementation(async (query) => {
                const call = f.commandBus.execute.mock.calls.at(-1)[0] as RagCreateVStoreCommand
                await call.embeddings.embedQuery(query)
                return []
            })
        }
        await expect(f.service.searchChunkIds(asset({ parseMode: 'deep' }), 'query', 3)).rejects.toMatchObject({
            code:
                source === 'model'
                    ? 'file_understanding_embedding_provider_failed'
                    : 'file_understanding_vector_index_failed'
        })
    })

    it('preserves an explicit platform quota error from model execution', async () => {
        const f = createService()
        const failure = platformFailure('application_credit_limit', 429)
        f.embeddings.embedDocuments.mockRejectedValueOnce(failure)
        f.vectorStore.addDocuments.mockImplementation(async () => {
            const call = f.commandBus.execute.mock.calls.at(-1)[0] as RagCreateVStoreCommand
            await call.embeddings.embedDocuments(['content'])
        })
        await expect(f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])).rejects.toBe(failure)
    })

    it('uses xpert and embedding fingerprint for the collection when xpertId exists', async () => {
        const { service, commandBus, queryBus, fileEmbeddingRepository, embeddings } = createService()

        await service.indexChunks(asset({ xpertId: 'xpert-1', threadId: 'thread-1', projectId: 'project-1' }), [
            chunk('chunk-1')
        ])

        const collectionName = (commandBus.execute.mock.calls[0][0] as RagCreateVStoreCommand).config.collectionName
        expect(collectionName).toBe(`file-understanding:xpert:xpert-1:${expectedFingerprint()}`)
        expect(fileEmbeddingRepository.upsert.mock.calls[0][0][0].metadata).toMatchObject({
            collectionName,
            collectionScope: { type: 'xpert', id: 'xpert-1' },
            fingerprint: expectedFingerprint(),
            dimensions: 3
        })
        const embeddingQuery = queryBus.execute.mock.calls
            .map(([query]) => query)
            .find((query): query is CopilotModelGetEmbeddingsQuery => query instanceof CopilotModelGetEmbeddingsQuery)
        expect(embeddingQuery?.options).toEqual(expect.objectContaining({ xpertId: 'xpert-1', threadId: 'thread-1' }))
        expect((embeddings as typeof embeddings & { dimensions?: number }).dimensions).toBe(3)
    })

    it('falls back to project scope and then tenant scope for collection names', async () => {
        const projectCase = createService()
        await projectCase.service.indexChunks(asset({ projectId: 'project-1' }), [chunk('chunk-1')])
        expect((projectCase.commandBus.execute.mock.calls[0][0] as RagCreateVStoreCommand).config.collectionName).toBe(
            `file-understanding:project:project-1:${expectedFingerprint()}`
        )

        const tenantCase = createService()
        await tenantCase.service.indexChunks(asset({}), [chunk('chunk-1')])
        expect((tenantCase.commandBus.execute.mock.calls[0][0] as RagCreateVStoreCommand).config.collectionName).toBe(
            `file-understanding:tenant:tenant-1:${expectedFingerprint()}`
        )
    })

    it('does not throw or save embedding rows when vector writes fail', async () => {
        const { service, fileEmbeddingRepository } = createService({
            addDocuments: jest.fn().mockRejectedValue(new Error('vector down'))
        })

        await expect(service.indexChunks(asset({ xpertId: 'xpert-1' }), [chunk('chunk-1')])).resolves.toEqual([])
        expect(fileEmbeddingRepository.upsert).not.toHaveBeenCalled()
    })

    it('bounds embedding requests by aggregate document size and validates the vectors', async () => {
        const { service, commandBus, embeddings } = createService()

        await service.indexChunks(asset({ xpertId: 'xpert-1', parseMode: 'deep' }), [chunk('chunk-1')])

        const configuredEmbeddings = (commandBus.execute.mock.calls[0][0] as RagCreateVStoreCommand).embeddings
        const documents = ['a'.repeat(6_000), 'b'.repeat(6_000), 'c'.repeat(6_000)]
        await expect(configuredEmbeddings.embedDocuments(documents)).resolves.toHaveLength(3)
        expect(embeddings.embedDocuments).toHaveBeenCalledTimes(2)
        expect(embeddings.embedDocuments.mock.calls.map(([batch]) => batch.length)).toEqual([2, 1])
    })

    it('rejects invalid vectors before they can be written or searched', async () => {
        const { service, commandBus, embeddings } = createService()
        embeddings.embedDocuments.mockResolvedValue([[0, 0, 0]])

        await service.indexChunks(asset({ xpertId: 'xpert-1', parseMode: 'deep' }), [chunk('chunk-1')])

        const configuredEmbeddings = (commandBus.execute.mock.calls[0][0] as RagCreateVStoreCommand).embeddings
        await expect(configuredEmbeddings.embedDocuments(['content'])).rejects.toThrow(
            'Embedding model returned a zero vector'
        )
    })
})

it('reuses only the current collection metadata identity when rebuilding vectors', async () => {
    const { service, fileEmbeddingRepository } = createService()
    const result = await service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
    fileEmbeddingRepository.find.mockResolvedValue([
        { ...result[0], id: 'current-index' },
        { ...result[0], id: 'old-model-index', metadata: { collectionName: 'previous-model' } }
    ])
    const repeated = await service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
    expect(repeated[0]).toMatchObject({ id: 'current-index', chunkId: 'chunk-1' })
})

it('keeps logical citations stable but isolates physical vector ids across models and repeated migrations', async () => {
    const f = createService()
    const physical = new Map<string, string>()
    f.vectorStore.addDocuments.mockImplementation(async (_documents, { ids }) => {
        const name = (f.commandBus.execute.mock.calls.at(-1)[0] as RagCreateVStoreCommand).config.collectionName
        for (const id of ids) {
            if (physical.has(id) && physical.get(id) !== name) throw Error('cross-collection collision')
            physical.set(id, name)
        }
    })
    const original = await f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
    f.fileEmbeddingRepository.find.mockResolvedValue(original)
    f.copilot.copilotModel.model = 'replacement-model'
    const migrated = await f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
    expect(migrated[0].chunkId).toBe(original[0].chunkId)
    expect(migrated[0].vectorId).not.toBe(original[0].vectorId)
    f.fileEmbeddingRepository.find.mockResolvedValue([...original, ...migrated])
    const repeated = await f.service.indexChunks(asset({ parseMode: 'deep' }), [chunk('chunk-1')])
    expect(repeated[0].vectorId).toBe(migrated[0].vectorId)
    expect(physical.size).toBe(2)
})
