import { KnowledgebaseEmbeddingOperations } from './knowledgebase-embedding.operations'
import { RagCreateVStoreCommand } from '../../rag-vstore/commands/create.command'

import { VectorTypeEnum, KnowledgebaseTypeEnum } from '@xpert-ai/contracts'

import { AiModelTypeEnum } from '@xpert-ai/contracts'

import { Knowledgebase } from '../persistence/knowledgebase.entity'

import { CopilotModelGetEmbeddingsQuery, CopilotModelGetRerankQuery } from '../../copilot-model'

import {
    KnowledgebaseRepositoryMock,
    CommandBusMock,
    QueryBusMock,
    runInRequestContext,
    createService
} from '../testing/knowledgebase-service.fixture'

describe('Knowledgebase embedding', () => {
    beforeEach(() => jest.clearAllMocks())
    afterEach(() => jest.restoreAllMocks())
    it('skips only an authorized, confirmed empty search and propagates denied reads', async () => {
        const findOne = jest
            .fn()
            .mockRejectedValueOnce(new Error('denied'))
            .mockResolvedValue({ id: 'kb', documents: [] })
        const execute = jest.fn()
        const operations = new KnowledgebaseEmbeddingOperations({
            findOne: jest.fn(),
            findOneForSearch: findOne,
            queryBus: { execute } as never,
            commandBus: { execute } as never,
            i18nService: {} as never
        })
        const search = () => operations.getSearchVectorStore('kb')
        await expect(search()).rejects.toThrow('denied')
        await expect(search()).resolves.toBeNull()
        expect(execute).not.toHaveBeenCalled()
    })

    it('never mints managed access from a supplied object or the generic store options', async () => {
        const findOneForSearch = jest.fn().mockResolvedValue({ id: 'different' })
        const execute = jest.fn()
        const operations = new KnowledgebaseEmbeddingOperations({
            findOne: jest.fn(),
            findOneForSearch,
            queryBus: { execute } as never,
            commandBus: { execute } as never,
            i18nService: {} as never
        })
        const supplied = { id: 'kb', name: 'example', type: KnowledgebaseTypeEnum.Standard }
        await expect(operations.getSearchVectorStore(supplied as never)).rejects.toThrow()
        expect(findOneForSearch).not.toHaveBeenCalled()
        await expect(operations.getSearchVectorStore('kb')).rejects.toThrow()
        jest.spyOn(operations, 'ensureLegacyActiveEmbeddingState').mockResolvedValue(undefined)
        const create = jest.spyOn(operations, 'createVectorStoreForModel').mockResolvedValue(null)
        await operations.getActiveVectorStore(supplied, true, {}, { queryOnly: true } as never)
        expect(create.mock.calls[0][0].invocation).toBeUndefined()
        expect(execute).not.toHaveBeenCalled()
    })

    it('skips embedding only when mandatory document exclusions cover the authorized library', async () => {
        const findOne = jest.fn().mockResolvedValue({ id: 'kb', documents: [{ id: 'a' }, { id: 'b' }] })
        const operations = new KnowledgebaseEmbeddingOperations({
            findOne: jest.fn(),
            findOneForSearch: findOne,
            queryBus: { execute: jest.fn() } as never,
            commandBus: { execute: jest.fn() } as never,
            i18nService: {} as never
        })
        const prepare = jest.spyOn(operations, 'createVectorStoreForModel').mockRejectedValue(new Error('prepare'))
        const children = ['a', 'b'].map((id) => ({
            kind: 'condition' as const,
            field: 'document.id',
            operator: 'notIn' as const,
            value: { kind: 'literal' as const, value: [id] }
        }))
        const search = (operator: 'and' | 'or') =>
            operations.getSearchVectorStore('kb', {}, { kind: 'group', operator, children })
        await expect(search('and')).resolves.toBeNull()
        expect(prepare).not.toHaveBeenCalled()
        await expect(search('or')).rejects.toThrow('prepare')
        findOne.mockResolvedValue({ id: 'kb', documents: [{ id: 'a' }, { id: 'c' }] })
        await expect(search('and')).rejects.toThrow('prepare')
        findOne.mockResolvedValue({ id: 'kb', documents: [{ id: 'a' }], wikiConfig: { enabled: true } })
        await expect(search('and')).rejects.toThrow('prepare')
    })

    it('passes Xpert billing context to embedding and rerank models', async () => {
        const modelProvider = {
            id: 'provider-1',
            providerName: 'openai-compatible'
        }
        const embeddingCopilot = {
            id: 'embedding-copilot-1',
            enabled: true,
            modelProvider
        }
        const rerankCopilot = {
            id: 'rerank-copilot-1',
            enabled: true,
            modelProvider
        }
        const knowledgebase = {
            vectorStore: VectorTypeEnum.MILVUS,
            id: 'kb-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            embeddingCollectionName: 'kb-1',
            copilotModelId: 'embedding-model-1',
            copilotModel: {
                id: 'embedding-model-1',
                modelType: AiModelTypeEnum.TEXT_EMBEDDING,
                model: 'text-embedding-v4',
                copilotId: embeddingCopilot.id,
                copilot: embeddingCopilot
            },
            rerankModelId: 'rerank-model-1',
            rerankModel: {
                id: 'rerank-model-1',
                modelType: AiModelTypeEnum.RERANK,
                model: 'qwen3-rerank',
                copilotId: rerankCopilot.id,
                copilot: rerankCopilot
            }
        } as unknown as Knowledgebase
        const repository: jest.Mocked<KnowledgebaseRepositoryMock> = {
            findOne: jest.fn(),
            delete: jest.fn()
        }
        const commandBus: jest.Mocked<CommandBusMock> = {
            execute: jest.fn().mockResolvedValue({})
        }
        const queryBus: jest.Mocked<QueryBusMock> = {
            execute: jest.fn().mockResolvedValue({})
        }
        const service = createService({
            repository,
            commandBus,
            queryBus,
            xpertService: { updateXpert: jest.fn() }
        })

        await runInRequestContext(() =>
            service.getActiveVectorStore(knowledgebase, true, {
                xpertId: 'xpert-1',
                threadId: 'thread-1'
            })
        )
        await runInRequestContext(() =>
            service.getGraphEntityVectorStore(knowledgebase, true, {
                xpertId: 'xpert-1',
                threadId: 'thread-1'
            })
        )

        expect(
            commandBus.execute.mock.calls.every(
                ([command]) =>
                    command instanceof RagCreateVStoreCommand && command.config.vectorStore === VectorTypeEnum.MILVUS
            )
        ).toBe(true)

        const embeddingQueries = queryBus.execute.mock.calls
            .map(([query]) => query)
            .filter((query): query is CopilotModelGetEmbeddingsQuery => query instanceof CopilotModelGetEmbeddingsQuery)
        const rerankQuery = queryBus.execute.mock.calls
            .map(([query]) => query)
            .find((query): query is CopilotModelGetRerankQuery => query instanceof CopilotModelGetRerankQuery)
        expect(embeddingQueries).toHaveLength(2)
        expect(embeddingQueries.map(({ options }) => options)).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ xpertId: 'xpert-1', threadId: 'thread-1' }),
                expect.objectContaining({ xpertId: 'xpert-1', threadId: 'thread-1' })
            ])
        )
        expect(rerankQuery?.options).toEqual(expect.objectContaining({ xpertId: 'xpert-1', threadId: 'thread-1' }))
    })
})
