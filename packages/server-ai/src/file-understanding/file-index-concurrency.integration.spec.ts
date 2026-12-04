import { AiProviderRole } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { DataSource, EntitySchema } from 'typeorm'
import { ResolveDefaultModelQuery } from '../copilot'
import { CopilotModelGetEmbeddingsQuery } from '../copilot-model'
import { RagCreateVStoreCommand } from '../rag-vstore'
import { CreateFileArtifactsHandler } from './commands/handlers/create-file-artifacts.handler'
import { IndexFileChunksHandler } from './commands/handlers/index-file-chunks.handler'
import { ParseFileAssetHandler } from './commands/handlers/parse-file-asset.handler'
import { CreateFileArtifactsCommand } from './commands/create-file-artifacts.command'
import { IndexFileChunksCommand } from './commands/index-file-chunks.command'
import { ParseFileAssetCommand } from './commands/parse-file-asset.command'
import { FileAsset, FileChunk, FileEmbedding } from './entities'
import { FileAssetDeletionService } from './file-asset-deletion.service'
import { FileAssetMutationLocks, FileAssetMutationUnavailableError } from './file-asset-mutation-locks'
import { FileUnderstandingVectorService } from './file-understanding-vector.service'

// Opt in with a disposable PostgreSQL database; never use a production connection.
const connectionString = process.env.FILE_INDEX_PG_TEST_URL
const describePostgres = connectionString ? describe : describe.skip

function deferred<T>() {
    let resolve!: (value: T) => void
    const promise = new Promise<T>((done) => {
        resolve = done
    })
    return { promise, resolve }
}

describePostgres('file index concurrency across PostgreSQL sessions', () => {
    const applicationName = `file-index-test-${randomUUID()}`
    const tableName = `file_index_test_${randomUUID().replaceAll('-', '')}`
    const schema = new EntitySchema<FileEmbedding>({
        name: 'TestFileEmbedding',
        tableName,
        columns: {
            id: { type: 'uuid', primary: true },
            tenantId: { type: 'uuid' },
            organizationId: { type: 'uuid', nullable: true },
            fileAssetId: { type: 'uuid' },
            chunkId: { type: 'uuid' },
            vectorId: { type: String },
            provider: { type: String },
            model: { type: String },
            metadata: { type: 'json' }
        }
    })
    const database = new DataSource({
        type: 'postgres',
        url: connectionString,
        applicationName,
        poolSize: 1,
        entities: [schema],
        synchronize: false
    })
    let locks: FileAssetMutationLocks
    let otherWorker: FileAssetMutationLocks

    beforeAll(async () => {
        await database.initialize()
        await database.synchronize()
        locks = new FileAssetMutationLocks(database)
        otherWorker = new FileAssetMutationLocks(database)
    })
    afterAll(async () => {
        if (database.isInitialized) {
            await database.query(`DROP TABLE IF EXISTS "${tableName}"`)
            await database.destroy()
        }
    })
    afterEach(async () => {
        await database.getRepository(schema).clear()
    })

    function fixture() {
        const source = Object.assign(new FileAsset(), { id: randomUUID(), tenantId: randomUUID(), parseMode: 'deep' })
        const chunk = Object.assign(new FileChunk(), {
            id: randomUUID(),
            fileAssetId: source.id,
            tenantId: source.tenantId,
            content: 'original',
            orderNo: 0
        })
        const embeddingRepository = database.getRepository(schema)
        const embeddings = {
            embedDocuments: jest.fn(async (documents: string[]) => documents.map(() => [0.1, 0.2, 0.3])),
            embedQuery: jest.fn(async () => [0.1, 0.2, 0.3])
        }
        const physicalVectors = new Map<string, number[]>()
        const copilot = {
            role: AiProviderRole.Embedding,
            enabled: true,
            modelProvider: { id: 'test', providerName: 'test', providerType: 'test' },
            copilotModel: { model: 'test-embedding', options: { dimensions: 3 } }
        }
        const queryBus = {
            execute: jest.fn(async (query) => {
                if (query instanceof ResolveDefaultModelQuery) return copilot
                if (query instanceof CopilotModelGetEmbeddingsQuery) return embeddings
                throw new Error('unexpected query')
            })
        }
        const commandBus = {
            execute: jest.fn(async (command: RagCreateVStoreCommand) => ({
                addDocuments: async (documents: { pageContent: string }[], options: { ids: string[] }) => {
                    const values = await command.embeddings.embedDocuments(documents.map((d) => d.pageContent))
                    options.ids.forEach((id, i) => physicalVectors.set(id, values[i]))
                }
            }))
        }
        const vectors = Reflect.construct(FileUnderstandingVectorService, [
            embeddingRepository,
            commandBus,
            queryBus
        ]) as FileUnderstandingVectorService
        const untouched = { delete: jest.fn(), save: jest.fn(), find: jest.fn() }
        const assetRepository = {
            findOneByOrFail: jest.fn().mockResolvedValue(source),
            findOne: jest.fn().mockResolvedValue(source),
            save: jest.fn(),
            delete: jest.fn()
        }
        const chunkRepository = { ...untouched, find: jest.fn().mockResolvedValue([chunk]) }
        const handler = (owner: FileAssetMutationLocks) =>
            Reflect.construct(IndexFileChunksHandler, [
                assetRepository,
                untouched,
                chunkRepository,
                untouched,
                embeddingRepository,
                vectors,
                owner
            ]) as IndexFileChunksHandler
        return {
            source,
            chunk,
            embeddings,
            physicalVectors,
            embeddingRepository,
            vectors,
            untouched,
            assetRepository,
            handler
        }
    }

    it('blocks duplicate model calls for one file but permits another file with an ORM pool of one', async () => {
        const f = fixture()
        const entered = deferred<void>(),
            release = deferred<number[][]>()
        f.embeddings.embedDocuments.mockImplementationOnce(() => {
            entered.resolve()
            return release.promise
        })
        const first = f.handler(locks).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only'))
        await entered.promise
        try {
            await expect(
                f.handler(otherWorker).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only'))
            ).rejects.toMatchObject({ response: { code: 'file_understanding_mutation_busy' } })
            expect(f.embeddings.embedDocuments).toHaveBeenCalledTimes(1)
            const independent = fixture()
            await independent
                .handler(otherWorker)
                .execute(new IndexFileChunksCommand(independent.source.id, 'vectors-only'))
            expect(independent.embeddings.embedDocuments).toHaveBeenCalledTimes(1)
        } finally {
            release.resolve([[0.1, 0.2, 0.3]])
            await first
        }
        const initial = await f.embeddingRepository.findBy({ fileAssetId: f.source.id })
        await f.handler(otherWorker).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only'))
        const repeated = await f.embeddingRepository.findBy({ fileAssetId: f.source.id })
        expect(initial).toHaveLength(1)
        expect(repeated).toHaveLength(1)
        expect(repeated[0].id).toBe(initial[0].id)
        expect(repeated[0].chunkId).toBe(f.chunk.id)
        expect(f.untouched.delete).not.toHaveBeenCalled()
    })

    it('reuses the parse owner lease for nested indexing', async () => {
        const f = fixture()
        await locks.run(f.source.id, (lease) =>
            f.handler(locks).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only', lease))
        )
        expect(await f.embeddingRepository.count()).toBe(1)
    })

    it.each(['parse', 'replace', 'delete'] as const)('protects indexing from simultaneous %s', async (operation) => {
        const f = fixture()
        const access = { resolve: jest.fn().mockResolvedValue({ asset: f.source }) }
        const mutate = async () => {
            if (operation === 'parse') {
                const handler = Reflect.construct(ParseFileAssetHandler, [
                    f.assetRepository,
                    f.untouched,
                    {},
                    {},
                    {},
                    access,
                    {},
                    otherWorker
                ]) as ParseFileAssetHandler
                return handler.execute(new ParseFileAssetCommand(f.source.id))
            }
            if (operation === 'replace') {
                const handler = Reflect.construct(CreateFileArtifactsHandler, [
                    f.assetRepository,
                    f.untouched,
                    f.untouched,
                    f.untouched,
                    f.embeddingRepository,
                    f.vectors,
                    otherWorker
                ]) as CreateFileArtifactsHandler
                return handler.execute(new CreateFileArtifactsCommand(f.source.id, []))
            }
            const service = Reflect.construct(FileAssetDeletionService, [
                f.assetRepository,
                f.untouched,
                f.untouched,
                f.untouched,
                f.embeddingRepository,
                f.untouched,
                {},
                f.vectors,
                access,
                {},
                otherWorker
            ]) as FileAssetDeletionService
            return service.delete(f.source.id)
        }
        await locks.run(f.source.id, async () => {
            await expect(mutate()).rejects.toMatchObject({ response: { code: 'file_understanding_mutation_busy' } })
        })
        expect(f.untouched.delete).not.toHaveBeenCalled()
        expect(f.assetRepository.save).not.toHaveBeenCalled()
        expect(f.assetRepository.delete).not.toHaveBeenCalled()
        expect(f.embeddings.embedDocuments).not.toHaveBeenCalled()
    })

    it('does not publish delayed model output after its lock session is terminated', async () => {
        const f = fixture()
        const entered = deferred<void>(),
            release = deferred<number[][]>()
        f.embeddings.embedDocuments.mockImplementationOnce(() => {
            entered.resolve()
            return release.promise
        })
        const first = f.handler(locks).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only'))
        const rejected = expect(first).rejects.toBeInstanceOf(FileAssetMutationUnavailableError)
        await entered.promise
        try {
            const killed: { terminated: boolean }[] = await database.query(
                `SELECT pg_terminate_backend(a.pid) AS terminated FROM pg_stat_activity a
                 WHERE a.application_name = $1 AND EXISTS
                 (SELECT 1 FROM pg_locks l WHERE l.pid = a.pid AND l.locktype = 'advisory')`,
                [applicationName]
            )
            expect(killed).toEqual([{ terminated: true }])
        } finally {
            release.resolve([[0.1, 0.2, 0.3]])
            await rejected
        }
        expect(f.physicalVectors.size).toBe(0)
        expect(await f.embeddingRepository.count()).toBe(0)
        await f.handler(otherWorker).execute(new IndexFileChunksCommand(f.source.id, 'vectors-only'))
        expect(await f.embeddingRepository.count()).toBe(1)
    })
})
