import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { isPublicVisitorSession } from '@xpert-ai/server-core'
import { AssistantOperations } from '../../authorization/assistant-operations'
import type { XpertProjectFeatureGuard } from '../../xpert-project/guards/project-feature.guard'

/** Discovery hints for the already authenticated Assistant. Project endpoints still enforce their own live ACLs. */
export async function allowedProjectActions(assistantId: string, feature: Pick<XpertProjectFeatureGuard, 'isEnabled'>) {
    const principal = RequestContext.currentApiPrincipal()
    const user = RequestContext.currentUser()
    const tenantId = RequestContext.currentTenantId()
    if (!tenantId) return []
    if (principal) {
        if (
            principal.principalType !== 'client_secret' ||
            principal.resourceScope?.kind !== 'assistant' ||
            principal.resourceScope.xpertId !== assistantId ||
            principal.tenantId !== tenantId ||
            !principal.requestedOrganizationId ||
            principal.requestedOrganizationId !== RequestContext.getOrganizationId()
        )
            return []
        if (isPublicVisitorSession(principal)) {
            return (await feature.isEnabled()) ? [AssistantOperations.ReadProjectDirectory] : []
        }
        if (
            principal.type !== UserType.USER ||
            principal.clientSecretBindingType !== SecretTokenBindingType.USER_XPERT ||
            principal.id !== user?.id
        )
            return []
    }
    if (
        !user?.id ||
        user.tenantId !== tenantId ||
        !RequestContext.hasPermissions([AIPermissionsEnum.XPERT_PROJECT_VIEW]) ||
        !(await feature.isEnabled())
    )
        return []

    const actions = [AssistantOperations.ReadProjectDirectory, 'project.detail.read']
    // Project setup and creation require an interactive grant at Assistant scope.
    if (!principal?.grantSource || principal.grantSource.kind === 'assistant') {
        actions.push('project.types.read')
        if (RequestContext.hasPermissions([AIPermissionsEnum.XPERT_PROJECT_CREATE])) actions.push('project.create')
    } else if (
        principal.grantSource.kind === 'project' &&
        RequestContext.hasPermissions([AIPermissionsEnum.XPERT_PROJECT_CREATE])
    ) {
        // UI handoff only. The Project credential still cannot read setup types or create a sibling.
        actions.push('project.create.host')
    }
    return actions
}
