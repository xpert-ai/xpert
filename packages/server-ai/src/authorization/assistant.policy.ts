import { assistantRuntimeCredential } from '../xpert/shared/assistant-runtime-credential'
import { Injectable } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import {
    type AuthorizationInput,
    type ResourceAccessPolicy,
    type ActionKey,
    ResourcePolicy,
    ViewHostTarget,
    ViewOperations,
    isEnterpriseSession,
    isPublicVisitorSession
} from '@xpert-ai/server-core'
import { AssistantRuntimeAccess } from './assistant-session'
import { AssistantOperations, AssistantRuntimeOperations as Runtime } from './assistant-operations'

const assistantActions = new Set<ActionKey>([
    AssistantOperations.Read,
    AssistantOperations.ReadProjectDirectory,
    AssistantOperations.Chat,
    AssistantOperations.CreateConversation,
    AssistantOperations.ManageOwnConversation,
    AssistantOperations.SetModelPreference
])

const displayReads = new Set<ActionKey>([
    ViewOperations.ListSlot,
    ViewOperations.ReadManifest,
    ViewOperations.ReadEntry,
    ViewOperations.ReadData
])

const workbenchActions = new Set<ActionKey>([
    ...displayReads,
    ViewOperations.ReadParameterOptions,
    ViewOperations.ReadLocalDraftBinding,
    ViewOperations.ExecuteAction,
    ViewOperations.ExecuteFileAction
])

@Injectable()
@ResourcePolicy('assistant')
export class AssistantPolicy implements ResourceAccessPolicy {
    resolve({ subject, resource, action, context }: AuthorizationInput) {
        if (action === 'credential.access') {
            if (
                !('apiKey' in subject) ||
                !subject.apiKey ||
                !context.http ||
                resource.kind !== 'assistant' ||
                !('xpertId' in resource) ||
                context.http.endpointPermission !== AIPermissionsEnum.CHAT_VIEW
            )
                return
            const credential = assistantRuntimeCredential(subject)
            if (
                credential
                    ? !credential.allowed || credential.assistantId !== resource.xpertId
                    : subject.type !== UserType.USER
            )
                return
            return { resourceId: resource.xpertId, role: 'runtime', permission: AIPermissionsEnum.CHAT_VIEW }
        }
        const visitor = isPublicVisitorSession(subject)
        const enterprise = isEnterpriseSession(subject)
        if (
            (!visitor && !enterprise) ||
            !subject.clientSecretId ||
            (subject.clientSecretExpiresAt && !(new Date(subject.clientSecretExpiresAt).getTime() > Date.now())) ||
            (subject.requestedOrganizationId ?? null) !== context.organizationId ||
            subject.resourceScope !== resource ||
            resource.kind !== 'assistant' ||
            !resource.xpertId?.trim()
        )
            return
        if (enterprise) {
            const target = context.access
            if (
                context.http ||
                action !== ViewOperations.ReadHost ||
                !context.organizationId ||
                !(target instanceof ViewHostTarget) ||
                target.hostType !== 'agent' ||
                target.hostId !== resource.xpertId
            )
                return
            return { resourceId: resource.xpertId, role: 'enterprise' }
        }
        if (subject.type !== UserType.COMMUNICATION) return
        if (action === ViewOperations.ReadPreview) {
            const http = context.http
            if (
                subject.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_WORKBENCH ||
                subject.grantSource?.kind !== 'project' ||
                !subject.grantSource.projectId ||
                !context.organizationId ||
                !http ||
                http.endpointPermission !== AIPermissionsEnum.CHAT_VIEW ||
                http.queryKeys.length ||
                !['POST', 'GET', 'HEAD', 'DELETE'].includes(http.method)
            )
                return
            return {
                resourceId: resource.xpertId,
                role: 'visitor',
                permission: AIPermissionsEnum.CHAT_VIEW,
                cacheControl: 'no-store' as const
            }
        }
        if (action === AssistantOperations.ReadProjectHistory) {
            const http = context.http
            if (
                subject.clientSecretBindingType !== SecretTokenBindingType.PUBLIC_WORKBENCH ||
                subject.grantSource?.kind !== 'project' ||
                !context.organizationId ||
                !http ||
                !['GET', 'HEAD'].includes(http.method) ||
                http.endpointPermission !== AIPermissionsEnum.CHAT_VIEW ||
                !http.params.projectId ||
                http.params.projectId !== subject.grantSource.projectId ||
                http.queryKeys.length
            )
                return
            return {
                resourceId: resource.xpertId,
                role: 'visitor',
                permission: AIPermissionsEnum.CHAT_VIEW,
                cacheControl: 'no-store' as const
            }
        }
        if (
            subject.clientSecretBindingType === SecretTokenBindingType.PUBLIC_WORKBENCH &&
            (!context.http ||
                !['GET', 'HEAD'].includes(context.http.method) ||
                subject.grantSource?.kind !== 'project' ||
                !displayReads.has(action))
        )
            return
        if (!context.http) {
            const access = context.access
            if (
                !(access instanceof AssistantRuntimeAccess) ||
                access.userId !== subject.id ||
                access.tenantId !== subject.tenantId
            )
                return
            const dependency = access.dependency
            switch (action) {
                case Runtime.ReadEnvironment:
                    if (dependency.kind !== 'environment') return
                    break
                case Runtime.ReadWorkspace:
                case Runtime.RunInWorkspace:
                    if (dependency.kind !== 'workspace') return
                    break
                case Runtime.CopySideChat:
                case Runtime.ManageSideChat: {
                    if (dependency.kind !== 'conversation' || dependency.assistantId !== resource.xpertId) return
                    // The caller also checks the live conversation ACL and published Assistant family.
                    const { conversation } = dependency
                    if (
                        !conversation.id ||
                        !conversation.xpertId ||
                        conversation.projectId ||
                        conversation.purpose !== 'private' ||
                        conversation.createdById !== subject.id ||
                        conversation.tenantId !== subject.tenantId ||
                        (conversation.organizationId ?? null) !== context.organizationId
                    )
                        return
                    break
                }
                default:
                    return
            }
            return { resourceId: resource.xpertId, role: 'visitor' }
        }
        if (
            action === AssistantOperations.ReadProjectDirectory &&
            (!context.http || !['GET', 'HEAD'].includes(context.http.method))
        )
            return
        if (workbenchActions.has(action)) {
            const { hostType, hostId } = context.http.params
            if (hostType !== 'agent' || hostId !== resource.xpertId) return
        } else if (!assistantActions.has(action)) return
        return {
            resourceId: resource.xpertId,
            role: 'visitor',
            permission: AIPermissionsEnum.CHAT_VIEW,
            ...(workbenchActions.has(action) && { cacheControl: 'no-store' as const })
        }
    }
}
