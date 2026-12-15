import { BadRequestException } from '@nestjs/common'
import {
    getKnowledgebaseEmbeddingModelName,
    KnowledgebaseStatusEnum,
    requiresKnowledgebaseEmbeddingMigration,
    TCopilotModel
} from '@xpert-ai/contracts'
import { t } from 'i18next'

export {
    createEmbeddingFingerprint,
    configuredEmbeddingFingerprint,
    type TEmbeddingFingerprintInput
} from '../../copilot-model/utils/embedding-configuration'

export type TEmbeddingModelState = {
    id?: string
    status?: KnowledgebaseStatusEnum | string | null
    copilotModel?: Partial<TCopilotModel> | null
    copilotModelId?: string | null
    embeddingCollectionName?: string | null
    embeddingModelFingerprint?: string | null
    embeddingDimensions?: number | null
    embeddingRevision?: number | null
    pendingCopilotModel?: Partial<TCopilotModel> | null
    pendingCopilotModelId?: string | null
    pendingEmbeddingCollectionName?: string | null
    pendingEmbeddingModelFingerprint?: string | null
    pendingEmbeddingDimensions?: number | null
    pendingEmbeddingRevision?: number | null
}

export type TResolvedEmbeddingModelTarget = {
    copilotModel: Partial<TCopilotModel> | null
    copilotModelId?: string | null
    collectionName: string
    fingerprint: string
    dimensions: number
}

export type TEmbeddingModelUpdatePatch = {
    status: KnowledgebaseStatusEnum
    copilotModel?: Partial<TCopilotModel> | null
    copilotModelId?: string | null
    embeddingCollectionName?: string | null
    embeddingModelFingerprint?: string | null
    embeddingDimensions?: number | null
    embeddingRevision?: number | null
    pendingCopilotModel: Partial<TCopilotModel> | null
    pendingCopilotModelId: string | null
    pendingEmbeddingCollectionName: string | null
    pendingEmbeddingModelFingerprint: string | null
    pendingEmbeddingDimensions: number | null
    pendingEmbeddingRevision: number | null
    rebuildTaskId: string | null
    embeddingRebuildError: string | null
}

export function createEmbeddingCollectionName(knowledgebaseId: string, fingerprint: string) {
    const safeKnowledgebaseId = knowledgebaseId.replace(/[^a-zA-Z0-9]/g, '') || 'unknown'
    return `Kb_${safeKnowledgebaseId}_${fingerprint.slice(0, 12)}`
}

function clearedPendingFields() {
    return {
        pendingCopilotModel: null,
        pendingCopilotModelId: null,
        pendingEmbeddingCollectionName: null,
        pendingEmbeddingModelFingerprint: null,
        pendingEmbeddingDimensions: null,
        pendingEmbeddingRevision: null,
        rebuildTaskId: null,
        embeddingRebuildError: null
    }
}

export function resolveEmbeddingModelUpdateState(
    current: TEmbeddingModelState,
    target: TResolvedEmbeddingModelTarget
): TEmbeddingModelUpdatePatch {
    if (current.status === KnowledgebaseStatusEnum.REBUILDING) {
        throw new BadRequestException('Embedding rebuild is running')
    }

    const activeName = getKnowledgebaseEmbeddingModelName(current.copilotModel)
    // Historical knowledgebases use their ID as the collection name before index metadata is initialized.
    const activeCollectionName = current.embeddingCollectionName ?? (current.copilotModel ? current.id : null)
    const sameModelName = !!activeName && activeName === getKnowledgebaseEmbeddingModelName(target.copilotModel)
    const migrationRequired = requiresKnowledgebaseEmbeddingMigration(current.copilotModel, target.copilotModel)
    if (
        activeCollectionName &&
        (sameModelName || (!migrationRequired && current.embeddingModelFingerprint === target.fingerprint))
    ) {
        if (current.embeddingDimensions && current.embeddingDimensions !== target.dimensions) {
            throw new BadRequestException({
                code: 'embedding_dimensions_incompatible',
                message: t('server-ai:Error.EmbeddingDimensionsIncompatible', {
                    defaultValue:
                        'The selected connection returns a different vector dimension. Keep the existing dimension to reuse this model’s index.'
                })
            })
        }
        // Keep the index provenance and revision; only replace the model connection.
        return {
            status: KnowledgebaseStatusEnum.READY,
            copilotModel: target.copilotModel,
            copilotModelId: target.copilotModelId ?? null,
            embeddingCollectionName: activeCollectionName,
            embeddingModelFingerprint: current.embeddingModelFingerprint ?? target.fingerprint,
            embeddingDimensions: current.embeddingDimensions ?? target.dimensions,
            embeddingRevision: current.embeddingRevision ?? 1,
            ...clearedPendingFields()
        }
    }

    const nextRevision = (current.embeddingRevision ?? 0) + 1

    if (!activeCollectionName) {
        return {
            status: KnowledgebaseStatusEnum.READY,
            copilotModel: target.copilotModel,
            copilotModelId: target.copilotModelId ?? null,
            embeddingCollectionName: target.collectionName,
            embeddingModelFingerprint: target.fingerprint,
            embeddingDimensions: target.dimensions,
            embeddingRevision: nextRevision,
            ...clearedPendingFields()
        }
    }

    return {
        status: KnowledgebaseStatusEnum.REBUILD_REQUIRED,
        copilotModel: current.copilotModel,
        copilotModelId: current.copilotModelId ?? null,
        embeddingCollectionName: activeCollectionName,
        embeddingModelFingerprint: current.embeddingModelFingerprint ?? null,
        embeddingDimensions: current.embeddingDimensions ?? null,
        embeddingRevision: current.embeddingRevision ?? null,
        pendingCopilotModel: target.copilotModel,
        pendingCopilotModelId: target.copilotModelId ?? null,
        pendingEmbeddingCollectionName: target.collectionName,
        pendingEmbeddingModelFingerprint: target.fingerprint,
        pendingEmbeddingDimensions: target.dimensions,
        pendingEmbeddingRevision: nextRevision,
        rebuildTaskId: null,
        embeddingRebuildError: null
    }
}
