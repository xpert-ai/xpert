import { AIPermissionsEnum, IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { assistantRuntimeCredential } from './assistant-runtime-credential'
import { AssistantPolicy } from '../../authorization/assistant.policy'

function principal(): IApiPrincipal {
    return {
        id: 'technical',
        tenantId: 'tenant',
        type: UserType.COMMUNICATION,
        principalType: 'api_key',
        apiKeyUserId: 'technical',
        resourceScope: { kind: 'assistant', xpertId: 'assistant' },
        apiKey: {
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            token: 'fixture',
            tenantId: 'tenant',
            userId: 'technical'
        }
    }
}
function allowsRuntimePermission(actor: IApiPrincipal, permission: string) {
    return (
        !!actor.resourceScope &&
        !!new AssistantPolicy().resolve({
            subject: actor,
            action: 'credential.access',
            resource: actor.resourceScope,
            context: {
                organizationId: null,
                http: { method: 'GET', endpointPermission: permission, params: {}, queryKeys: [], headerNames: [] }
            }
        })
    )
}

describe('Assistant credential runtime boundary', () => {
    it.each(['api_key', 'client_secret'] as const)('accepts only the runtime operation for roleless %s', (type) => {
        const actor = principal()
        actor.principalType = type
        if (type === 'client_secret') {
            actor.clientSecretBindingType = SecretTokenBindingType.API_KEY
            actor.requestedUserId = actor.id
        }
        expect(allowsRuntimePermission(actor, AIPermissionsEnum.CHAT_VIEW)).toBe(true)
        for (const permission of [
            AIPermissionsEnum.XPERT_VIEW,
            AIPermissionsEnum.XPERT_EDIT,
            AIPermissionsEnum.XPERT_WORKSPACE_MANAGE
        ])
            expect(allowsRuntimePermission(actor, permission)).toBe(false)
        expect(actor.role).toBeUndefined()
    })
    it.each([
        [
            'disabled',
            (actor: IApiPrincipal) => {
                actor.isActive = false
            }
        ],
        [
            'key tenant',
            (actor: IApiPrincipal) => {
                actor.apiKey.tenantId = 'foreign'
            }
        ],
        [
            'key user',
            (actor: IApiPrincipal) => {
                actor.apiKey.userId = 'other'
            }
        ],
        [
            'principal user',
            (actor: IApiPrincipal) => {
                actor.apiKeyUserId = 'other'
            }
        ],
        [
            'requested user',
            (actor: IApiPrincipal) => {
                actor.requestedUserId = 'human'
            }
        ],
        [
            'revoked',
            (actor: IApiPrincipal) => {
                actor.apiKey.revokedAt = new Date()
            }
        ],
        [
            'expired',
            (actor: IApiPrincipal) => {
                actor.apiKey.validUntil = new Date(0)
            }
        ],
        [
            'expired secret',
            (actor: IApiPrincipal) => {
                actor.clientSecretExpiresAt = new Date(0)
            }
        ],
        [
            'missing backing key for a derived session',
            (actor: IApiPrincipal) => {
                actor.principalType = 'client_secret'
                actor.clientSecretBindingType = SecretTokenBindingType.API_KEY
                delete actor.apiKey
            }
        ],
        [
            'empty audience',
            (actor: IApiPrincipal) => {
                actor.resourceScope = { kind: 'assistant', xpertId: '' }
            }
        ]
    ] as const)('denies %s', (_name, mutate) => {
        const actor = principal()
        mutate(actor)
        expect(assistantRuntimeCredential(actor)).toEqual({ allowed: false })
        expect(allowsRuntimePermission(actor, AIPermissionsEnum.CHAT_VIEW)).toBe(false)
    })
    it('does not infer runtime authority from an unbound technical account or a human', () => {
        const actor = principal()
        delete actor.resourceScope
        expect(assistantRuntimeCredential(actor)).toBeNull()
        expect(allowsRuntimePermission(actor, AIPermissionsEnum.CHAT_VIEW)).toBe(false)
        actor.resourceScope = { kind: 'assistant', xpertId: 'assistant' }
        actor.type = UserType.USER
        expect(assistantRuntimeCredential(actor)).toBeNull()
    })
})
