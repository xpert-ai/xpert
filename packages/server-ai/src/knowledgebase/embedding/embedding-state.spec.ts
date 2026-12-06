import { BadRequestException } from '@nestjs/common'
import { AiModelTypeEnum, ICopilotModel, KnowledgebaseStatusEnum } from '@xpert-ai/contracts'
import {
    createEmbeddingCollectionName,
    createEmbeddingFingerprint,
    resolveEmbeddingModelUpdateState
} from './embedding-state'

const activeModel = {
    id: 'active-model-id',
    model: 'embedding-a'
} satisfies Partial<ICopilotModel>

const pendingModel = {
    id: 'pending-model-id',
    model: 'embedding-b'
} satisfies Partial<ICopilotModel>

describe('embedding-state', () => {
    describe('createEmbeddingFingerprint', () => {
        it('creates a deterministic fingerprint from model, dimensions, options, and provider config', () => {
            const fingerprint = createEmbeddingFingerprint({
                provider: 'openai',
                model: 'text-embedding-3-large',
                dimensions: 3072,
                options: {
                    encoding_format: 'float',
                    projection: {
                        name: 'default',
                        enabled: true
                    }
                },
                providerConfig: {
                    baseUrl: 'https://api.openai.com/v1'
                }
            })
            const sameFingerprint = createEmbeddingFingerprint({
                provider: 'openai',
                model: 'text-embedding-3-large',
                dimensions: 3072,
                options: {
                    projection: {
                        enabled: true,
                        name: 'default'
                    },
                    encoding_format: 'float'
                },
                providerConfig: {
                    baseUrl: 'https://api.openai.com/v1'
                }
            })
            const differentDimensions = createEmbeddingFingerprint({
                provider: 'openai',
                model: 'text-embedding-3-large',
                dimensions: 1536,
                options: {
                    encoding_format: 'float',
                    projection: {
                        name: 'default',
                        enabled: true
                    }
                },
                providerConfig: {
                    baseUrl: 'https://api.openai.com/v1'
                }
            })

            expect(fingerprint).toMatch(/^[a-f0-9]{64}$/)
            expect(fingerprint).toBe(sameFingerprint)
            expect(fingerprint).not.toBe(differentDimensions)
        })
    })

    describe('createEmbeddingCollectionName', () => {
        it('uses a safe knowledgebase id and fingerprint hash instead of raw provider or model names', () => {
            const name = createEmbeddingCollectionName(
                '827bddba-23d6-4d3f-8243-9048567f3288',
                'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890'
            )

            expect(name).toBe('Kb_827bddba23d64d3f82439048567f3288_abcdef123456')
            expect(name).not.toContain('-')
            expect(name).not.toContain('text-embedding')
        })
    })

    describe('resolveEmbeddingModelUpdateState', () => {
        it('writes the target embedding model directly to active when no active collection exists', () => {
            const result = resolveEmbeddingModelUpdateState(
                {
                    status: KnowledgebaseStatusEnum.READY,
                    copilotModel: activeModel,
                    copilotModelId: 'active-model-id',
                    embeddingCollectionName: null,
                    embeddingModelFingerprint: null,
                    embeddingDimensions: null,
                    embeddingRevision: null
                },
                {
                    copilotModel: pendingModel,
                    copilotModelId: 'pending-model-id',
                    collectionName: 'Kb_827_pending',
                    fingerprint: 'fingerprint-b',
                    dimensions: 3072
                }
            )

            expect(result).toMatchObject({
                status: KnowledgebaseStatusEnum.READY,
                copilotModel: pendingModel,
                copilotModelId: 'pending-model-id',
                embeddingCollectionName: 'Kb_827_pending',
                embeddingModelFingerprint: 'fingerprint-b',
                embeddingDimensions: 3072,
                embeddingRevision: 1,
                pendingCopilotModel: null,
                pendingCopilotModelId: null,
                pendingEmbeddingCollectionName: null,
                pendingEmbeddingModelFingerprint: null,
                pendingEmbeddingDimensions: null,
                pendingEmbeddingRevision: null,
                embeddingRebuildError: null
            })
        })

        it('stages a pending embedding model when the model name changes', () => {
            const result = resolveEmbeddingModelUpdateState(
                {
                    status: KnowledgebaseStatusEnum.READY,
                    copilotModel: activeModel,
                    copilotModelId: 'active-model-id',
                    embeddingCollectionName: 'Kb_827_active',
                    embeddingModelFingerprint: 'fingerprint-a',
                    embeddingDimensions: 1536,
                    embeddingRevision: 3
                },
                {
                    copilotModel: pendingModel,
                    copilotModelId: 'pending-model-id',
                    collectionName: 'Kb_827_pending',
                    fingerprint: 'fingerprint-b',
                    dimensions: 3072
                }
            )

            expect(result).toMatchObject({
                status: KnowledgebaseStatusEnum.REBUILD_REQUIRED,
                copilotModel: activeModel,
                copilotModelId: 'active-model-id',
                pendingCopilotModel: pendingModel,
                pendingCopilotModelId: 'pending-model-id',
                pendingEmbeddingCollectionName: 'Kb_827_pending',
                pendingEmbeddingModelFingerprint: 'fingerprint-b',
                pendingEmbeddingDimensions: 3072,
                pendingEmbeddingRevision: 4,
                embeddingRebuildError: null
            })
        })

        it('clears pending fields and restores ready when target fingerprint matches active', () => {
            const result = resolveEmbeddingModelUpdateState(
                {
                    status: KnowledgebaseStatusEnum.REBUILD_REQUIRED,
                    copilotModel: activeModel,
                    copilotModelId: 'active-model-id',
                    embeddingCollectionName: 'Kb_827_active',
                    embeddingModelFingerprint: 'fingerprint-a',
                    embeddingDimensions: 1536,
                    embeddingRevision: 3,
                    pendingCopilotModel: pendingModel,
                    pendingCopilotModelId: 'pending-model-id',
                    pendingEmbeddingCollectionName: 'Kb_827_pending',
                    pendingEmbeddingModelFingerprint: 'fingerprint-b',
                    pendingEmbeddingDimensions: 3072,
                    pendingEmbeddingRevision: 4
                },
                {
                    copilotModel: activeModel,
                    copilotModelId: 'active-model-id',
                    collectionName: 'Kb_827_active',
                    fingerprint: 'fingerprint-a',
                    dimensions: 1536
                }
            )

            expect(result).toMatchObject({
                status: KnowledgebaseStatusEnum.READY,
                pendingCopilotModel: null,
                pendingCopilotModelId: null,
                pendingEmbeddingCollectionName: null,
                pendingEmbeddingModelFingerprint: null,
                pendingEmbeddingDimensions: null,
                pendingEmbeddingRevision: null,
                embeddingRebuildError: null
            })
        })

        it.each([null, 'selected-binding'])(
            'keeps the selected binding %s when the index fingerprint is unchanged',
            (id) => {
                const selectedModel = {
                    copilotId: 'selected-connection',
                    model: 'embedding-a',
                    modelType: AiModelTypeEnum.TEXT_EMBEDDING
                }
                const result = resolveEmbeddingModelUpdateState(
                    {
                        copilotModel: { ...activeModel, copilotId: null },
                        copilotModelId: activeModel.id,
                        embeddingCollectionName: 'existing-index',
                        embeddingModelFingerprint: 'same-fingerprint',
                        embeddingDimensions: 1024,
                        embeddingRevision: 3
                    },
                    {
                        copilotModel: selectedModel,
                        copilotModelId: id,
                        collectionName: 'derived-index-name',
                        fingerprint: 'same-fingerprint',
                        dimensions: 1024
                    }
                )

                expect(result).toMatchObject({
                    status: KnowledgebaseStatusEnum.READY,
                    copilotModel: selectedModel,
                    copilotModelId: id,
                    embeddingCollectionName: 'existing-index',
                    embeddingModelFingerprint: 'same-fingerprint',
                    embeddingDimensions: 1024,
                    embeddingRevision: 3,
                    pendingCopilotModel: null,
                    rebuildTaskId: null
                })
            }
        )

        it('reuses the index when a provider change alters the fingerprint but not the model name', () => {
            const selectedModel = { ...activeModel, copilotId: 'different-provider-connection' }
            const result = resolveEmbeddingModelUpdateState(
                {
                    copilotModel: activeModel,
                    embeddingCollectionName: 'existing-index',
                    embeddingModelFingerprint: 'original-provider-fingerprint',
                    embeddingDimensions: 1024,
                    embeddingRevision: 3,
                    pendingCopilotModel: pendingModel,
                    pendingCopilotModelId: pendingModel.id
                },
                {
                    copilotModel: selectedModel,
                    collectionName: 'other-provider-index',
                    fingerprint: 'other-provider-fingerprint',
                    dimensions: 1024
                }
            )
            expect(result).toMatchObject({
                status: KnowledgebaseStatusEnum.READY,
                copilotModel: selectedModel,
                embeddingCollectionName: 'existing-index',
                embeddingModelFingerprint: 'original-provider-fingerprint',
                embeddingDimensions: 1024,
                embeddingRevision: 3,
                pendingCopilotModel: null,
                pendingCopilotModelId: null
            })
        })

        it('rejects incompatible dimensions on a same-name connection without scheduling a migration', () => {
            const current = {
                copilotModel: activeModel,
                embeddingCollectionName: 'existing-index',
                embeddingDimensions: 1024
            }
            const target = {
                copilotModel: { ...activeModel, copilotId: 'different-connection' },
                collectionName: 'other-index',
                fingerprint: 'other-fingerprint',
                dimensions: 1536
            }
            expect(() => resolveEmbeddingModelUpdateState(current, target)).toThrow(BadRequestException)
            try {
                resolveEmbeddingModelUpdateState(current, target)
            } catch (error) {
                expect(error).toBeInstanceOf(BadRequestException)
                if (!(error instanceof BadRequestException)) throw error
                expect(error.getResponse()).toMatchObject({ code: 'embedding_dimensions_incompatible' })
            }
            expect(current.copilotModel).toBe(activeModel)
        })

        it('compares resolved legacy model names rather than provider identity', () => {
            const result = resolveEmbeddingModelUpdateState(
                {
                    copilotModel: { copilot: { copilotModel: activeModel } },
                    embeddingCollectionName: 'legacy-index',
                    embeddingDimensions: 1024
                },
                {
                    copilotModel: { ...activeModel, copilotId: 'different-connection' },
                    collectionName: 'other-index',
                    fingerprint: 'other-fingerprint',
                    dimensions: 1024
                }
            )
            expect(result.status).toBe(KnowledgebaseStatusEnum.READY)
            expect(result.embeddingCollectionName).toBe('legacy-index')
        })

        it.each([
            ['embedding-a', KnowledgebaseStatusEnum.READY],
            ['embedding-b', KnowledgebaseStatusEnum.REBUILD_REQUIRED]
        ])('preserves the legacy collection when selecting %s before index metadata exists', (model, status) => {
            const result = resolveEmbeddingModelUpdateState(
                { id: 'legacy-library', copilotModel: activeModel },
                {
                    copilotModel: { model, copilotId: 'new-connection' },
                    collectionName: 'new-index',
                    fingerprint: 'new-fingerprint',
                    dimensions: 1024
                }
            )
            expect(result.status).toBe(status)
            expect(result.embeddingCollectionName).toBe('legacy-library')
            expect(result.pendingEmbeddingCollectionName).toBe(
                status === KnowledgebaseStatusEnum.READY ? null : 'new-index'
            )
        })

        it('rejects embedding model changes while rebuild is running', () => {
            expect(() =>
                resolveEmbeddingModelUpdateState(
                    {
                        status: KnowledgebaseStatusEnum.REBUILDING,
                        copilotModel: activeModel,
                        copilotModelId: 'active-model-id',
                        embeddingCollectionName: 'Kb_827_active',
                        embeddingModelFingerprint: 'fingerprint-a',
                        embeddingDimensions: 1536,
                        embeddingRevision: 3
                    },
                    {
                        copilotModel: pendingModel,
                        copilotModelId: 'pending-model-id',
                        collectionName: 'Kb_827_pending',
                        fingerprint: 'fingerprint-b',
                        dimensions: 3072
                    }
                )
            ).toThrow(BadRequestException)
        })
    })
})
