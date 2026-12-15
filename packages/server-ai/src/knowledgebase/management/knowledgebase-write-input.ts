import type { IKnowledgebase } from '@xpert-ai/contracts'

export function knowledgebaseWriteInput<T extends Partial<IKnowledgebase>>(entity: T) {
    const input = { ...entity }
    // Readback state is not writable configuration. Only the rebuild lifecycle
    // may claim tasks, promote indices or clear a saved target.
    for (const field of [
        'status',
        'embeddingCollectionName',
        'embeddingModelFingerprint',
        'embeddingDimensions',
        'embeddingRevision',
        'pendingCopilotModel',
        'pendingCopilotModelId',
        'pendingEmbeddingCollectionName',
        'pendingEmbeddingModelFingerprint',
        'pendingEmbeddingDimensions',
        'pendingEmbeddingRevision',
        'rebuildTaskId',
        'embeddingRebuildError'
    ] as const) {
        delete input[field]
    }
    return input
}
