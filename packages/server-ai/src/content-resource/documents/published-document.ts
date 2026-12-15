import { ForbiddenException } from '@nestjs/common'
import {
    SYSTEM_GLOBAL_SCOPE,
    type ContentDocumentInput,
    type ContentResourceProviderRegistry
} from '@xpert-ai/plugin-sdk'
import { assertPublicWorkspacePath } from '../../shared/volume/workspace-managed-path'
import { redactSensitiveText } from '../../shared/redact-sensitive-text'
import { projectDocumentRead } from '../../xpert-project/services/project-view-read-access'
import { documentHash, type ContentDocumentStore } from './document-store.service'

/** Never hydrate a collaboration room or run recovery for a restricted read. */
export async function publishedDocument(
    store: {
        documents: Pick<ContentDocumentStore['documents'], 'findOneBy' | 'existsBy'>
        revisions: Pick<ContentDocumentStore['revisions'], 'findOneBy'>
        bytes: ContentDocumentStore['bytes']
    },
    providers: Pick<ContentResourceProviderRegistry, 'findByName' | 'getSource'>,
    input: ContentDocumentInput
) {
    const { actor, projectId, resourceId } = input
    const grant = projectDocumentRead(projectId, resourceId)
    if (!grant) return null
    if (
        input.assistantId !== undefined ||
        !grant.organizationId ||
        grant.tenantId !== actor.tenantId ||
        grant.organizationId !== actor.organizationId ||
        grant.userId !== actor.userId
    )
        throw new ForbiddenException()

    // A provider key can resolve to a different installation in the active organization.
    const provider = providers.findByName(grant.sourceProvider, grant.organizationId)
    const source = provider && providers.getSource(provider)
    if (
        source?.kind !== 'plugin' ||
        source.scopeKey !== SYSTEM_GLOBAL_SCOPE ||
        !grant.systemPlugin ||
        source.pluginName !== grant.systemPlugin
    )
        throw new ForbiddenException()

    const scope = { tenantId: grant.tenantId, organizationId: grant.organizationId }
    // Publication commits the head and hash atomically. Derived indexes may still be catching up.
    const where = {
        ...scope,
        projectId,
        id: resourceId,
        status: 'ready' as const,
        sourceProvider: grant.sourceProvider,
        sourceId: resourceId,
        modelKey: grant.modelKey
    }
    const document = await store.documents.findOneBy(where)
    if (!document?.headRevisionId) throw new ForbiddenException()
    assertPublicWorkspacePath(document.path)
    const revision = await store.revisions.findOneBy({
        ...scope,
        resourceId,
        id: document.headRevisionId,
        status: 'committed',
        hash: document.fileHash
    })
    if (!revision) throw new ForbiddenException()
    const bytes = await store.bytes(document, revision)
    if (
        documentHash(bytes) !== revision.hash ||
        !(await store.documents.existsBy({ ...where, headRevisionId: revision.id, fileHash: revision.hash }))
    )
        throw new ForbiddenException()
    return { document, markdown: redactSensitiveText(bytes.toString('utf8')) }
}
