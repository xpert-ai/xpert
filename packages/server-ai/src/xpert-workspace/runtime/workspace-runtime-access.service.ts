import { ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { UserType } from '@xpert-ai/contracts'
import { RequestContext, type WorkspaceRuntimeContext, type WorkspaceRuntimeScope } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity, UserOrganization } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { Repository } from 'typeorm'
import { XpertWorkspaceAccessService, type XpertWorkspaceAccessResult } from '../workspace-access.service'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'

type Operation = 'read' | 'write' | 'manage'
type Invocation = WorkspaceRuntimeContext & { projectId?: string | null }
type AuthorizedWorkspace = WorkspaceRuntimeScope & XpertWorkspaceAccessResult

function denied() {
    return new ForbiddenException(t('server-ai:Error.ContentAccessDenied'))
}

@Injectable()
export class WorkspaceRuntimeAccessService {
    constructor(
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>,
        private readonly workspaces: XpertWorkspaceAccessService,
        private readonly commands: CommandBus
    ) {}

    async run<T>(
        input: Invocation,
        operation: Operation,
        work: (scope: AuthorizedWorkspace) => Promise<T>
    ): Promise<T> {
        if (!input?.actor || !input.workspaceId || input.projectId != null || RequestContext.currentApiPrincipal())
            throw denied()
        const { tenantId, organizationId, userId } = input.actor
        if (![tenantId, organizationId, userId, input.workspaceId].every((id) => typeof id === 'string' && id.trim()))
            throw denied()
        const actor = { tenantId, organizationId, userId }
        const scope = { actor, workspaceId: input.workspaceId }
        const execute = async () => work(await this.authorize(scope, operation))
        if (
            RequestContext.currentRequest() ||
            RequestContext.currentTenantId() ||
            RequestContext.getOrganizationId() ||
            RequestContext.currentUserId()
        )
            return execute()
        // A queue provides persisted references only. Restore a fresh ordinary identity per operation.
        const identity = await this.commands.execute(new ResolveExecutionIdentityCommand({ ...actor, kind: 'user' }))
        return runWithExecutionIdentity(identity, execute)
    }

    private async authorize(scope: WorkspaceRuntimeScope, operation: Operation) {
        const { actor, workspaceId } = scope
        const { tenantId, organizationId, userId } = actor
        if (
            RequestContext.currentTenantId() !== tenantId ||
            RequestContext.getOrganizationId() !== organizationId ||
            RequestContext.currentUserId() !== userId
        )
            throw denied()
        const membership = await this.installations.manager.getRepository(UserOrganization).exists({
            where: {
                tenantId,
                organizationId,
                userId,
                isActive: true,
                user: { tenantId, isActive: true, type: UserType.USER }
            }
        })
        if (!membership) throw denied()
        const access = await this.workspaces.assertCan(workspaceId, operation)
        if (
            access.workspace.id !== workspaceId ||
            access.workspace.tenantId !== tenantId ||
            access.workspace.organizationId !== organizationId ||
            access.workspace.status !== 'active'
        )
            throw denied()
        const personal = await this.installations.findOneBy({
            tenantId,
            organizationId,
            workspaceId,
            declaredScope: 'personal'
        })
        if (personal && personal.ownerUserId !== userId) throw denied()
        return { ...scope, ...access }
    }
}
