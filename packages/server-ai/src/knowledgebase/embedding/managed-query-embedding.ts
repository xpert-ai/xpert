import { ForbiddenException } from '@nestjs/common'
import { IKnowledgebase, KnowledgebasePermission, isDocumentKnowledgebaseType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { invalidEmbeddingIndex } from '../../copilot-model/utils/embedding-configuration'
import { providerActorId } from '../../copilot/provider-access'
import type { ManagedModelResource } from '../../model-access/queries/index'

/** The search loader has already authorized this library. Only its active, shared index is eligible. */
export function managedQueryEmbedding(kb: IKnowledgebase): ManagedModelResource | undefined {
    if (!providerActorId() || !isDocumentKnowledgebaseType(kb.type)) return
    const organizationId = kb.organizationId ?? null
    if (
        organizationId
            ? kb.permission !== KnowledgebasePermission.Organization && kb.permission !== KnowledgebasePermission.Public
            : kb.permission !== KnowledgebasePermission.Public || kb.workspaceId
    )
        return

    const model = kb.copilotModel
    const connection = model?.copilot
    // Separately licensed or private organization connections use ordinary model access.
    if (organizationId && (connection?.visibility === 'private' || connection?.organizationId == null)) return
    if (
        !kb.id ||
        !kb.tenantId ||
        kb.tenantId !== RequestContext.currentTenantId() ||
        (organizationId && organizationId !== RequestContext.getOrganizationId()) ||
        !kb.copilotModelId ||
        kb.copilotModelId !== model?.id ||
        model.tenantId !== kb.tenantId
    )
        throw new ForbiddenException()

    const { embeddingDimensions: dimensions, embeddingModelFingerprint: fingerprint } = kb
    if (
        !dimensions ||
        !Number.isSafeInteger(dimensions) ||
        dimensions < 1 ||
        !fingerprint ||
        !/^[a-f0-9]{64}$/.test(fingerprint)
    )
        throw invalidEmbeddingIndex()
    return {
        originId: kb.id,
        ownerOrganizationId: organizationId,
        operation: 'embed_query',
        model,
        index: { dimensions, fingerprint, modelId: model.id, collectionName: kb.embeddingCollectionName ?? kb.id }
    }
}
