import { createCollectionScopedVectorId } from '../knowledgebase/embedding/vector-store'
import { embeddingProviderMessage, embeddingProviderReason } from './embedding-provider-error'
import { t } from 'i18next'
import { Document } from '@langchain/core/documents'
import { EmbeddingsInterface } from '@langchain/core/embeddings'
import { VectorStore } from '@langchain/core/vectorstores'
import { DefaultModelRole, ICopilot, TCopilotModel } from '@xpert-ai/contracts'
import { Injectable, Logger } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { ResolveDefaultModelQuery } from '../copilot'
import { CopilotModelGetEmbeddingsQuery } from '../copilot-model'
import { createEmbeddingFingerprint } from '../knowledgebase/embedding/embedding-state'
import { RagCreateVStoreCommand } from '../rag-vstore'
import { publicAppPlatformRuntimeError } from '../plugin-resource/app-platform/platform-error'
import { FileAsset, FileChunk, FileEmbedding } from './entities'
import { FileAssetMutationUnavailableError, type FileAssetMutationLease } from './file-asset-mutation-locks'

type FileVectorCollectionScope = {
    type: 'xpert' | 'project' | 'tenant'
    id: string
}

type FileVectorTarget = {
    collectionName: string
    collectionScope: FileVectorCollectionScope
    fingerprint: string
    dimensions: number | null
    provider: string | null
    model: string | null
    embeddings: EmbeddingsInterface
}

type StoredFileEmbeddingMetadata = {
    collectionName?: string
    collectionScope?: FileVectorCollectionScope
}

const MAX_EMBEDDING_BATCH_CHARACTERS = 12_000

export class FileUnderstandingVectorUnavailableError extends Error {
    readonly code = 'file_understanding_embedding_unavailable'

    constructor() {
        super(t('server-ai:Error.file_understanding_embedding_unavailable'))
        this.name = 'FileUnderstandingVectorUnavailableError'
    }
}

export class FileUnderstandingVectorIndexError extends Error {
    readonly code: string = 'file_understanding_vector_index_failed'

    constructor(message: string) {
        super(message)
        this.name = 'FileUnderstandingVectorIndexError'
    }
}

export class FileUnderstandingEmbeddingProviderError extends FileUnderstandingVectorIndexError {
    override readonly code = 'file_understanding_embedding_provider_failed'
    constructor(error: unknown) {
        super(embeddingProviderMessage(embeddingProviderReason(error)))
        this.name = 'FileUnderstandingEmbeddingProviderError'
    }
}

@Injectable()
export class FileUnderstandingVectorService {
    readonly #logger = new Logger(FileUnderstandingVectorService.name)

    constructor(
        @InjectRepository(FileEmbedding)
        private readonly fileEmbeddingRepository: Repository<FileEmbedding>,
        private readonly commandBus: CommandBus,
        private readonly queryBus: QueryBus
    ) {}

    async indexChunks(asset: FileAsset, chunks: FileChunk[], lease?: FileAssetMutationLease) {
        this.#logger.debug(
            `[FILE_VECTOR_DEBUG][index:called] fileAssetId=${asset.id} chunks=${chunks.length} tenantId=${asset.tenantId ?? 'unknown'} organizationId=${asset.organizationId ?? 'unknown'} xpertId=${asset.xpertId ?? 'none'} projectId=${asset.projectId ?? 'none'}`
        )
        if (!chunks.length) {
            this.#logger.debug(`[FILE_VECTOR_DEBUG][index:skip] fileAssetId=${asset.id} reason=no-chunks`)
            return []
        }

        const target = await this.resolveVectorTarget(asset, lease).catch((error) => {
            this.#logger.warn(
                `[FILE_VECTOR_DEBUG][index:skip] fileAssetId=${asset.id} reason=resolve-vector-target-error error=${getErrorMessage(error)}`
            )
            if (asset.parseMode === 'deep') throwVectorFailure(error)
            return null
        })
        if (!target) {
            this.#logger.debug(`[FILE_VECTOR_DEBUG][index:skip] fileAssetId=${asset.id} reason=no-vector-target`)
            if (asset.parseMode === 'deep') {
                throw new FileUnderstandingVectorUnavailableError()
            }
            return []
        }

        try {
            await lease?.assertActive()
            const vectorStore = await this.createVectorStore(target.collectionName, target.embeddings)
            const previous = await this.fileEmbeddingRepository.find({ where: { fileAssetId: asset.id } })
            const current = new Map(
                previous
                    .filter((row) => readCollectionName(row.metadata) === target.collectionName)
                    .map((row) => [row.chunkId, row])
            )
            const ids = chunks.map(
                (chunk) =>
                    current.get(chunk.id)?.vectorId ?? createCollectionScopedVectorId(target.collectionName, chunk.id)
            )
            this.#logger.debug(
                `[FILE_VECTOR_DEBUG][index:start] fileAssetId=${asset.id} collectionName=${target.collectionName} scope=${target.collectionScope.type}:${target.collectionScope.id} chunks=${chunks.length} vectorIds=${ids.join(',')} provider=${target.provider ?? 'unknown'} model=${target.model ?? 'unknown'} fingerprint=${target.fingerprint} dimensions=${target.dimensions ?? 'unknown'}`
            )
            await vectorStore.addDocuments(
                chunks.map(
                    (chunk) =>
                        new Document({
                            pageContent: chunk.content,
                            metadata: compactRecord({
                                tenantId: chunk.tenantId,
                                organizationId: chunk.organizationId,
                                fileAssetId: asset.id,
                                xpertId: asset.xpertId,
                                projectId: asset.projectId,
                                artifactId: chunk.artifactId,
                                chunkId: chunk.id,
                                orderNo: chunk.orderNo,
                                anchor: chunk.anchor,
                                enabled: true
                            })
                        })
                ),
                { ids }
            )
            this.#logger.debug(
                `[FILE_VECTOR_DEBUG][index:done] fileAssetId=${asset.id} collectionName=${target.collectionName} chunks=${chunks.length}`
            )

            const embeddedAt = new Date().toISOString()
            await lease?.assertActive()
            const records = chunks.map((chunk, index) =>
                this.fileEmbeddingRepository.create({
                    id: current.get(chunk.id)?.id ?? ids[index],
                    tenantId: chunk.tenantId,
                    organizationId: chunk.organizationId,
                    fileAssetId: asset.id,
                    chunkId: chunk.id,
                    provider: target.provider,
                    model: target.model,
                    vectorId: ids[index],
                    metadata: {
                        collectionName: target.collectionName,
                        collectionScope: target.collectionScope,
                        fingerprint: target.fingerprint,
                        dimensions: target.dimensions,
                        fileAssetId: asset.id,
                        orderNo: chunk.orderNo,
                        anchor: chunk.anchor,
                        embeddedAt
                    }
                })
            )
            await this.fileEmbeddingRepository.upsert(records, ['id'])
            return records
        } catch (error) {
            this.#logger.warn(`Failed to index file vectors for ${asset.id}: ${getErrorMessage(error)}`)
            if (asset.parseMode === 'deep') {
                throwVectorFailure(error)
            }
            return []
        }
    }

    async searchChunkIds(asset: FileAsset, query: string, limit: number) {
        this.#logger.debug(
            `[FILE_VECTOR_DEBUG][search:called] fileAssetId=${asset.id} tenantId=${asset.tenantId ?? 'unknown'} organizationId=${asset.organizationId ?? 'unknown'} xpertId=${asset.xpertId ?? 'none'} projectId=${asset.projectId ?? 'none'} query="${query}" limit=${limit}`
        )
        const target = await this.resolveVectorTarget(asset).catch((error) => {
            this.#logger.warn(
                `[FILE_VECTOR_DEBUG][search:skip] fileAssetId=${asset.id} reason=resolve-vector-target-error error=${getErrorMessage(error)}`
            )
            if (asset.parseMode === 'deep') throwVectorFailure(error)
            return null
        })
        if (!target) {
            this.#logger.debug(`[FILE_VECTOR_DEBUG][search:skip] fileAssetId=${asset.id} reason=no-vector-target`)
            if (asset.parseMode === 'deep') {
                throw new FileUnderstandingVectorUnavailableError()
            }
            return []
        }

        const embeddings = await this.fileEmbeddingRepository.find({
            where: { fileAssetId: asset.id },
            select: {
                chunkId: true,
                vectorId: true,
                metadata: true
            }
        })
        const indexedChunkIds = new Set(
            embeddings
                .filter((embedding) => readCollectionName(embedding.metadata) === target.collectionName)
                .map((embedding) => embedding.chunkId)
                .filter(Boolean)
        )
        this.#logger.debug(
            `[FILE_VECTOR_DEBUG][search:prepared] fileAssetId=${asset.id} collectionName=${target.collectionName} indexedChunks=${indexedChunkIds.size} query="${query}" limit=${limit}`
        )
        if (!indexedChunkIds.size) {
            this.#logger.debug(
                `[FILE_VECTOR_DEBUG][search:skip] fileAssetId=${asset.id} collectionName=${target.collectionName} reason=no-indexed-chunks-for-collection`
            )
            if (asset.parseMode === 'deep') {
                throw new FileUnderstandingVectorIndexError(
                    'The deep-understanding file does not have a usable semantic index'
                )
            }
            return []
        }

        try {
            const vectorStore = await this.createVectorStore(target.collectionName, target.embeddings)
            const filter = compactRecord({
                tenantId: asset.tenantId,
                organizationId: asset.organizationId,
                fileAssetId: asset.id,
                enabled: true
            })
            this.#logger.debug(
                `[FILE_VECTOR_DEBUG][search:vector:start] fileAssetId=${asset.id} collectionName=${target.collectionName} filter=${JSON.stringify(filter)}`
            )
            const results = await vectorStore.similaritySearchWithScore(query, limit, filter)
            const chunkIds = uniqueStrings(
                results
                    .map(([doc]) => readString(doc.metadata?.chunkId))
                    .filter((chunkId): chunkId is string => !!chunkId && indexedChunkIds.has(chunkId))
            )
            this.#logger.debug(
                `[FILE_VECTOR_DEBUG][search:vector:done] fileAssetId=${asset.id} collectionName=${target.collectionName} rawResults=${results.length} matchedChunkIds=${chunkIds.length} chunkIds=${chunkIds.join(',')}`
            )
            return chunkIds
        } catch (error) {
            this.#logger.warn(`Failed to search file vectors for ${asset.id}: ${getErrorMessage(error)}`)
            if (asset.parseMode === 'deep') {
                throwVectorFailure(error)
            }
            return []
        }
    }

    async deleteFileVectors(fileAssetId: string, asset?: FileAsset | null, onFailure: 'warn' | 'throw' = 'warn') {
        const embeddings = await this.fileEmbeddingRepository.find({
            where: { fileAssetId },
            select: {
                vectorId: true,
                metadata: true
            }
        })
        if (!embeddings.length) {
            return
        }

        const vectorIdsByCollection = new Map<string, string[]>()
        for (const embedding of embeddings) {
            const collectionName = readCollectionName(embedding.metadata)
            if (!collectionName || !embedding.vectorId) {
                continue
            }
            const ids = vectorIdsByCollection.get(collectionName) ?? []
            ids.push(embedding.vectorId)
            vectorIdsByCollection.set(collectionName, ids)
        }

        await Promise.all(
            Array.from(vectorIdsByCollection.entries()).map(async ([collectionName, ids]) => {
                try {
                    const embeddingsModel = asset ? await this.resolveEmbeddings(asset).catch(() => null) : null
                    const vectorStore = await this.createVectorStore(
                        collectionName,
                        embeddingsModel?.embeddings ?? null
                    )
                    await vectorStore.delete({ ids: uniqueStrings(ids) })
                } catch (error) {
                    if (onFailure === 'throw') throw error
                    this.#logger.warn(
                        `Failed to delete file vectors for ${fileAssetId} in ${collectionName}: ${getErrorMessage(error)}`
                    )
                }
            })
        )
    }

    private async resolveVectorTarget(
        asset: FileAsset,
        lease?: FileAssetMutationLease
    ): Promise<FileVectorTarget | null> {
        const embeddings = await this.resolveEmbeddings(asset)
        if (!embeddings?.copilotModel || !embeddings.embeddings) {
            return null
        }

        const dimensions = await this.resolveEmbeddingDimensions(embeddings.embeddings, embeddings.copilotModel, lease)
        applyEmbeddingDimensions(embeddings.embeddings, dimensions)
        const validatedEmbeddings = createValidatedFileEmbeddings(embeddings.embeddings, dimensions, lease)
        const provider = getEmbeddingProviderName(embeddings.copilotModel)
        const model = getEmbeddingModelName(embeddings.copilotModel)
        const fingerprint = createEmbeddingFingerprint({
            provider,
            model,
            dimensions,
            options: embeddings.copilotModel.options ?? null,
            providerConfig: {
                providerId: embeddings.copilot?.modelProvider?.id ?? null,
                providerName: embeddings.copilot?.modelProvider?.providerName ?? null,
                providerType: embeddings.copilot?.modelProvider?.providerType ?? null,
                options: embeddings.copilot?.modelProvider?.options ?? null
            }
        })
        const collectionScope = resolveCollectionScope(asset)
        return {
            collectionName: createFileVectorCollectionName(collectionScope, fingerprint),
            collectionScope,
            fingerprint,
            dimensions,
            provider,
            model,
            embeddings: validatedEmbeddings
        }
    }

    private async resolveEmbeddings(asset: FileAsset) {
        if (!asset.tenantId) {
            return null
        }
        const copilot = await this.queryBus.execute<ResolveDefaultModelQuery, ICopilot | null>(
            new ResolveDefaultModelQuery(asset.tenantId, asset.organizationId, DefaultModelRole.Embedding, [
                'copilotModel',
                'modelProvider'
            ])
        )
        if (!copilot?.enabled || !copilot.copilotModel || !copilot.modelProvider) {
            return null
        }

        const embeddings = await this.queryBus.execute<CopilotModelGetEmbeddingsQuery, EmbeddingsInterface>(
            new CopilotModelGetEmbeddingsQuery(copilot, copilot.copilotModel, {
                xpertId: asset.xpertId,
                threadId: asset.threadId,
                tokenCallback: () => {
                    //
                }
            })
        )
        const copilotModel = {
            ...copilot.copilotModel,
            copilot
        } as TCopilotModel
        return {
            copilot,
            copilotModel,
            embeddings
        }
    }

    private async resolveEmbeddingDimensions(
        embeddings: EmbeddingsInterface,
        copilotModel: TCopilotModel,
        lease?: FileAssetMutationLease
    ) {
        const configuredDimensions = readConfiguredDimensions(copilotModel)
        if (configuredDimensions) {
            return configuredDimensions
        }
        const probe = await callEmbeddingProvider(
            () => embeddings.embedQuery('xpert file understanding dimension probe'),
            lease
        )
        return probe.length
    }

    private async createVectorStore(collectionName: string, embeddings: EmbeddingsInterface | null) {
        return await this.commandBus.execute<RagCreateVStoreCommand, VectorStore>(
            new RagCreateVStoreCommand(embeddings as EmbeddingsInterface, { collectionName })
        )
    }
}

function resolveCollectionScope(asset: FileAsset): FileVectorCollectionScope {
    if (asset.xpertId) {
        return { type: 'xpert', id: asset.xpertId }
    }
    if (asset.projectId) {
        return { type: 'project', id: asset.projectId }
    }
    return { type: 'tenant', id: asset.tenantId ?? 'unknown' }
}

function createFileVectorCollectionName(scope: FileVectorCollectionScope, fingerprint: string) {
    return `file-understanding:${scope.type}:${scope.id}:${fingerprint}`
}

function getEmbeddingModelName(copilotModel: TCopilotModel | null | undefined) {
    return copilotModel?.model || copilotModel?.copilot?.copilotModel?.model || null
}

function getEmbeddingProviderName(copilotModel: TCopilotModel | null | undefined) {
    return (
        copilotModel?.copilot?.modelProvider?.providerName ?? copilotModel?.copilot?.modelProvider?.providerType ?? null
    )
}

function readConfiguredDimensions(copilotModel: TCopilotModel) {
    const dimensions = copilotModel.options?.dimensions
    if (typeof dimensions === 'number') {
        return dimensions
    }
    const dimension = copilotModel.options?.dimension
    return typeof dimension === 'number' ? dimension : null
}

function applyEmbeddingDimensions(embeddings: EmbeddingsInterface, dimensions: number | null) {
    if (!dimensions) {
        return
    }

    const configurable = embeddings as EmbeddingsInterface & { dimensions?: number }
    configurable.dimensions = dimensions
}

function createValidatedFileEmbeddings(
    embeddings: EmbeddingsInterface,
    expectedDimensions: number | null,
    lease?: FileAssetMutationLease
): EmbeddingsInterface {
    return {
        async embedQuery(document: string) {
            return validateEmbeddingVector(
                await callEmbeddingProvider(() => embeddings.embedQuery(document), lease),
                expectedDimensions
            )
        },
        async embedDocuments(documents: string[]) {
            const vectors: number[][] = []
            for (const batch of createEmbeddingBatches(documents)) {
                const batchVectors = await callEmbeddingProvider(() => embeddings.embedDocuments(batch), lease)
                if (batchVectors.length !== batch.length) {
                    throw new Error(
                        `Embedding model returned ${batchVectors.length} vectors for ${batch.length} documents`
                    )
                }
                vectors.push(...batchVectors.map((vector) => validateEmbeddingVector(vector, expectedDimensions)))
            }
            return vectors
        }
    }
}

async function callEmbeddingProvider<T>(operation: () => Promise<T>, lease?: FileAssetMutationLease): Promise<T> {
    await lease?.assertActive()
    let result: T
    try {
        result = await operation()
    } catch (error) {
        if (publicAppPlatformRuntimeError(error) !== null) throw error
        throw new FileUnderstandingEmbeddingProviderError(error)
    }
    await lease?.assertActive()
    return result
}

function throwVectorFailure(error: unknown): never {
    if (
        error instanceof FileUnderstandingVectorUnavailableError ||
        error instanceof FileUnderstandingVectorIndexError ||
        error instanceof FileAssetMutationUnavailableError ||
        publicAppPlatformRuntimeError(error) !== null
    )
        throw error
    throw new FileUnderstandingVectorIndexError(getErrorMessage(error))
}

function createEmbeddingBatches(documents: string[]) {
    const batches: string[][] = []
    let batch: string[] = []
    let batchCharacters = 0
    for (const document of documents) {
        if (batch.length && batchCharacters + document.length > MAX_EMBEDDING_BATCH_CHARACTERS) {
            batches.push(batch)
            batch = []
            batchCharacters = 0
        }
        batch.push(document)
        batchCharacters += document.length
    }
    if (batch.length) {
        batches.push(batch)
    }
    return batches
}

function validateEmbeddingVector(vector: number[], expectedDimensions: number | null) {
    if (!Array.isArray(vector) || !vector.length) {
        throw new Error('Embedding model returned an empty vector')
    }
    if (expectedDimensions && vector.length !== expectedDimensions) {
        throw new Error(`Embedding model returned ${vector.length} dimensions; expected ${expectedDimensions}`)
    }
    let squaredNorm = 0
    for (const value of vector) {
        if (!Number.isFinite(value)) {
            throw new Error('Embedding model returned a non-finite vector value')
        }
        squaredNorm += value * value
    }
    if (squaredNorm === 0) {
        throw new Error('Embedding model returned a zero vector')
    }
    return vector
}

function readCollectionName(metadata?: Record<string, unknown>) {
    return readString((metadata as StoredFileEmbeddingMetadata | undefined)?.collectionName)
}

function readString(value: unknown) {
    return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function uniqueStrings(values: string[]) {
    return Array.from(new Set(values))
}

function compactRecord(input: Record<string, unknown>) {
    return Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined && value !== null))
}

function getErrorMessage(error: unknown) {
    return error instanceof Error ? error.message : String(error)
}
