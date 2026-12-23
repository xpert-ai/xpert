import { ForbiddenException } from '@nestjs/common'
import type { CollaborationApi, CollaborationScope } from '@xpert-ai/plugin-sdk'
import type { ResourceScope } from '../shared/runtime/capability-binding-registry'

/** Identity and scope inherited by a runtime-scoped Collaboration API instance. */
export type CollaborationRuntimeDefaults = CollaborationScope & {
    conversationId?: string | null
    agentKey?: string | null
    xpertName?: string | null
    executionId?: string | null
}

const sessionOperations = ['ensureDocument', 'createSession'] as const

/** Sessions can only use the document resolved by this callback for the authorized resource. */
export function resourceCollaboration(
    api: CollaborationApi,
    scope: ResourceScope,
    operations: readonly string[]
): Partial<CollaborationApi> | undefined {
    if (scope.operation === 'write' && api.notifyRevision) {
        return {
            notifyRevision({ resourceId, providerKey }) {
                if (resourceId !== scope.resourceId) throw new ForbiddenException()
                return api.notifyRevision!({ resourceId, providerKey })
            }
        }
    }
    if (
        scope.operation !== 'session' ||
        !sessionOperations.every((name) => operations.includes(name) && typeof api[name] === 'function')
    )
        return
    let documentId: string | undefined
    return {
        async ensureDocument({ resourceId, providerKey }) {
            if (resourceId !== scope.resourceId) throw new ForbiddenException()
            const document = await api.ensureDocument({ resourceId, providerKey })
            documentId = document.id
            return document
        },
        createSession(input) {
            if (!documentId || input.documentId !== documentId || input.access !== 'read')
                throw new ForbiddenException()
            return api.createSession({ documentId, access: 'read' })
        }
    }
}
