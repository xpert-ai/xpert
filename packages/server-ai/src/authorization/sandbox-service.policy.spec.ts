import { ForbiddenException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { AIPermissionsEnum, type IApiPrincipal, RolesEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AuthorizationModule, AuthorizationService, PolicySource, type PolicyScope } from '@xpert-ai/server-core'
import { allowedRuntimeActions, SandboxServicePolicy, sandboxTarget } from './sandbox-service.policy'

class Rules extends PolicySource {
    readonly load = jest.fn(async (scope: PolicyScope) => ({
        ...scope,
        rules: [
            { action: 'sandbox.service.read', effect: 'allow' },
            { action: 'sandbox.service.stop', effect: 'allow' },
            { action: 'sandbox.service.stop', effect: 'deny', subjectId: 'member' },
            { action: 'sandbox.service.unknown', effect: 'allow' }
        ]
    }))
}

describe('Sandbox service authorization', () => {
    let app: TestingModule, authorization: AuthorizationService, rules: Rules, subject: IApiPrincipal
    beforeAll(async () => {
        app = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([SandboxServicePolicy], { source: Rules })]
        }).compile()
        authorization = app.get(AuthorizationService)
        rules = app.get(PolicySource)
    })
    afterAll(async () => app.close())

    beforeEach(() => {
        rules.load.mockClear()
        subject = {
            id: 'member',
            tenantId: 'tenant',
            roleId: 'role',
            role: {
                id: 'role',
                name: RolesEnum.ADMIN,
                rolePermissions: [AIPermissionsEnum.CHAT_VIEW, AIPermissionsEnum.XPERT_EDIT].map((permission) => ({
                    tenantId: 'tenant',
                    roleId: 'role',
                    role: { id: 'role', name: RolesEnum.ADMIN },
                    enabled: true,
                    permission
                }))
            },
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            requestedOrganizationId: 'org',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' }
        }
        jest.spyOn(RequestContext, 'currentUser').mockImplementation(() => subject)
    })
    afterEach(() => jest.restoreAllMocks())

    it('applies the same scoped rules to discovery and execution and never admits an unknown action', async () => {
        await expect(allowedRuntimeActions(authorization, 'assistant')).resolves.toEqual(['sandbox.service.read'])
        expect(rules.load).toHaveBeenCalledTimes(1)
        expect(rules.load).toHaveBeenCalledWith({
            tenantId: 'tenant',
            organizationId: 'org',
            resourceKind: 'sandbox',
            resourceId: 'assistant'
        })
        const target = sandboxTarget('assistant', 'org')
        await expect(authorization.assertAllowed({ ...target, action: 'sandbox.service.read' })).resolves.toMatchObject(
            { allowed: true }
        )
        for (const action of ['sandbox.service.stop', 'sandbox.service.unknown'] as const) {
            await expect(authorization.assertAllowed({ ...target, action })).rejects.toThrow(ForbiddenException)
        }
    })

    it.each([
        SecretTokenBindingType.PUBLIC,
        SecretTokenBindingType.PUBLIC_XPERT,
        SecretTokenBindingType.ENTERPRISE_XPERT,
        SecretTokenBindingType.USER_CONVERSATION
    ])('denies %s even with an editor role and a matching allow rule', async (binding) => {
        subject.clientSecretBindingType = binding
        await expect(allowedRuntimeActions(authorization, 'assistant')).resolves.toEqual([])
        expect(rules.load).not.toHaveBeenCalled()
    })

    it('rejects a mismatched Assistant, organization or credential scope before reading rules', async () => {
        await expect(allowedRuntimeActions(authorization, 'other')).resolves.toEqual([])
        await expect(
            authorization.assertAllowed({
                ...sandboxTarget('assistant', 'other'),
                action: 'sandbox.service.read'
            })
        ).rejects.toThrow(ForbiddenException)
        subject.resourceScope = { kind: 'conversation', conversationId: 'assistant' }
        await expect(allowedRuntimeActions(authorization, 'assistant')).resolves.toEqual([])
        expect(rules.load).not.toHaveBeenCalled()
    })
})
