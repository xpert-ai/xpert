import { ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { t } from 'i18next'
import { XpertProjectFeatureGuard, XpertProjectPermissionGuard } from '../../xpert-project/guards'
import { setupActor } from '../../xpert-project/pipeline/setup/setup-preview.service'

/** Resolve a live user only for interactive Project operations bound to the authenticated Assistant. */
@Injectable()
export class InteractiveProjectAccess {
    constructor(
        private readonly commands: CommandBus,
        private readonly feature: XpertProjectFeatureGuard,
        private readonly permissions: XpertProjectPermissionGuard
    ) {}

    async forward<T>(
        permission: AIPermissionsEnum,
        entryId: string | undefined,
        target: string | undefined | { manualCreation: true },
        work: (assistantId?: string, sourceProjectId?: string) => Promise<T>
    ) {
        const principal = RequestContext.currentApiPrincipal()
        const manual = typeof target === 'object'
        const projectId = manual ? undefined : target
        const source = principal?.grantSource
        const authorize = async (assistantId?: string) => {
            setupActor()
            await this.feature.canActivate()
            await this.permissions.assertPermission(permission, projectId)
            // A source Project identifies the originating view only. It cannot grant organization permissions.
            if (manual) await this.permissions.assertPermission(AIPermissionsEnum.XPERT_PROJECT_VIEW)
            return work(assistantId, source?.kind === 'project' ? source.projectId : undefined)
        }
        if (!principal) return authorize(entryId)
        const { resourceScope, grantSource, tenantId, id: userId, requestedOrganizationId: organizationId } = principal
        if (
            principal.principalType !== 'client_secret' ||
            principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
            principal.type !== UserType.USER ||
            !userId ||
            userId !== RequestContext.currentUserId() ||
            !tenantId ||
            tenantId !== RequestContext.currentTenantId() ||
            !organizationId ||
            organizationId !== RequestContext.getOrganizationId() ||
            resourceScope?.kind !== 'assistant' ||
            !resourceScope.xpertId ||
            (entryId !== undefined && entryId !== resourceScope.xpertId) ||
            grantSource?.kind === 'conversation' ||
            (grantSource?.kind === 'project' &&
                (!grantSource.projectId || (!manual && grantSource.projectId !== projectId)))
        )
            throw new ForbiddenException(t('server-ai:Error.AssistantAccessForbidden'))

        // The guard rechecks the live grant. Resolve fresh user permissions only for this bounded command,
        // so the project service can check all installed role Assistants under the user's own visibility.
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ kind: 'user', tenantId, organizationId, userId })
        )
        return runWithExecutionIdentity(identity, () => authorize(resourceScope.xpertId))
    }
}
