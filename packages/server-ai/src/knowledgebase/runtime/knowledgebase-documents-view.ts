import { ForbiddenException } from '@nestjs/common'
import { ViewOperations } from '@xpert-ai/server-core'
import { z } from 'zod/v3'
import type { ViewBinding } from '../../shared/runtime/view-domain-bindings'
import { projectViewRead } from '../../xpert-project/services/project-view-read-access'

const previewStatusInput = z
    .object({
        knowledgebaseId: z.string().min(1),
        documentIds: z.array(z.string().min(1)).min(1)
    })
    .strip()

// The published provider resolves document IDs from project links. Recheck the active view before every lookup.
export const knowledgebaseDocumentsView: ViewBinding = {
    restrictedRead: {
        method: 'getDocumentStatus',
        allows(scope) {
            const { view } = scope.chain[0]
            const projectId = view?.context.hostState?.publicProjectId
            return (
                !!view?.previewViewKey &&
                !view.isDraft &&
                !view.actionKey &&
                !scope.middleware &&
                !scope.resource &&
                (view.operation === 'file' || view.operation === ViewOperations.ReadData) &&
                view.context.hostType === 'agent' &&
                view.context.hostState?.publicWorkbenchOnly === true &&
                typeof projectId === 'string' &&
                !!projectId &&
                scope.permission?.operations.includes(this.method) === true &&
                projectViewRead(projectId, view.previewViewKey)?.assistantId === view.context.hostId
            )
        },
        invoke(_scope, _method, [request], call) {
            const input = previewStatusInput.safeParse(request)
            if (!input.success) throw new ForbiddenException()
            return call(input.data)
        }
    }
}
