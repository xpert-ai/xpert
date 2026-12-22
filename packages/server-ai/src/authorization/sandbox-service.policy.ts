import { assistantRuntimeCredential } from '../xpert/shared/assistant-runtime-credential'
import { Injectable } from '@nestjs/common'
import { AIPermissionsEnum, type IApiPrincipal, type IUser } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    type ActionKey,
    type AuthorizationInput,
    type AuthorizationService,
    type ResourceAccessPolicy,
    ResourcePolicy,
    clientSecretBindingAllowed,
    evaluatePermissions
} from '@xpert-ai/server-core'

/** Both the HTTP decorators and runtime discovery use these existing endpoint permissions. */
export const sandboxPermissions = {
    'sandbox.service.read': AIPermissionsEnum.CHAT_VIEW,
    'sandbox.service.start': AIPermissionsEnum.XPERT_EDIT,
    'sandbox.service.stop': AIPermissionsEnum.XPERT_EDIT,
    'sandbox.service.restart': AIPermissionsEnum.XPERT_EDIT,
    'sandbox.service.logs.read': AIPermissionsEnum.XPERT_EDIT
} as const satisfies Record<ActionKey, AIPermissionsEnum>

export type SandboxAction = keyof typeof sandboxPermissions

function isPrincipal(subject: IUser): subject is IApiPrincipal {
    return (
        'principalType' in subject && (subject.principalType === 'api_key' || subject.principalType === 'client_secret')
    )
}

export function isSandboxAction(action: string): action is SandboxAction {
    return Object.prototype.hasOwnProperty.call(sandboxPermissions, action)
}

const actions = Object.keys(sandboxPermissions).filter(isSandboxAction)

function boundOrganization(principal: IApiPrincipal) {
    return (principal.apiKey ? principal.apiKey.organizationId : principal.requestedOrganizationId) ?? null
}

@Injectable()
@ResourcePolicy('sandbox')
export class SandboxServicePolicy implements ResourceAccessPolicy {
    resolve({ subject, action, resource, context }: AuthorizationInput) {
        if (resource.kind !== 'sandbox' || !resource.id || !isSandboxAction(action)) return
        if (isPrincipal(subject)) {
            if (
                !clientSecretBindingAllowed(subject.clientSecretBindingType) ||
                subject.resourceScope?.kind !== 'assistant' ||
                subject.resourceScope.xpertId !== resource.id ||
                boundOrganization(subject) !== context.organizationId ||
                (subject.requestedOrganizationId && subject.requestedOrganizationId !== context.organizationId) ||
                (subject.apiKey && subject.apiKey.tenantId !== subject.tenantId)
            )
                return
        }
        const permission = sandboxPermissions[action]
        const credential = assistantRuntimeCredential(subject)
        if (credential) {
            if (
                !credential.allowed ||
                credential.assistantId !== resource.id ||
                permission !== AIPermissionsEnum.CHAT_VIEW
            )
                return
        } else if (!evaluatePermissions(subject, [permission]).allowed) return
        return { resourceId: resource.id, role: 'runtime', permission }
    }
}

/** A grant for an Assistant is an upper bound. Each request still requires the live thread and service ACLs. */
export function sandboxTarget(assistantId: string, organizationId?: string | null) {
    const principal = RequestContext.currentApiPrincipal()
    const scope =
        organizationId === undefined
            ? principal
                ? boundOrganization(principal)
                : RequestContext.getOrganizationId()
            : organizationId
    return {
        subject: principal ?? RequestContext.currentUser(),
        resource: { kind: 'sandbox', id: assistantId },
        context: { organizationId: scope }
    }
}

export async function allowedRuntimeActions(
    authorization: Pick<AuthorizationService, 'evaluateMany'>,
    assistantId: string
) {
    const allowed = await authorization.evaluateMany({ ...sandboxTarget(assistantId), actions })
    return actions.filter((action) => allowed[action] === true)
}
