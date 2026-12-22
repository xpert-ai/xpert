import { Injectable } from '@nestjs/common'
import { UserType } from '@xpert-ai/contracts'
import { type AuthorizationInput, type ResourceAccessPolicy, ResourcePolicy } from '@xpert-ai/server-core'

/** Workspace membership and operation checks are performed by the workspace and publication services. */
@Injectable()
@ResourcePolicy('workspace')
export class WorkspaceKeyPolicy implements ResourceAccessPolicy {
    resolve({ subject, resource, action, context }: AuthorizationInput) {
        if (
            action !== 'credential.access' ||
            !context.http ||
            resource.kind !== 'workspace' ||
            !('workspaceId' in resource) ||
            subject.type !== UserType.USER
        )
            return
        return { resourceId: resource.workspaceId, role: 'member', permission: context.http.endpointPermission }
    }
}

@Injectable()
@ResourcePolicy('knowledgebase')
export class KnowledgebaseKeyPolicy implements ResourceAccessPolicy {
    resolve({ subject, resource, action, context }: AuthorizationInput) {
        if (
            action !== 'credential.access' ||
            !context.http ||
            resource.kind !== 'knowledgebase' ||
            !('knowledgebaseId' in resource) ||
            subject.type !== UserType.USER ||
            context.access !== 'knowledgebase.access' ||
            context.http.params.id !== resource.knowledgebaseId
        )
            return
        return { resourceId: resource.knowledgebaseId, role: 'member', permission: context.http.endpointPermission }
    }
}
