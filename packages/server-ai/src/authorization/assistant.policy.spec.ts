import { ForbiddenException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { AIPermissionsEnum, type IApiPrincipal, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    AuthorizationModule,
    AuthorizationService,
    PolicySource,
    type PolicyScope,
    ViewOperations,
    ViewHostTarget
} from '@xpert-ai/server-core'
import { AssistantOperations, AssistantRuntimeOperations as Runtime } from './assistant-operations'
import { AssistantPolicy } from './assistant.policy'
import {
    AssistantRuntimeAccess,
    assistantEnvironmentAccess,
    assistantWorkspaceAccess,
    authorizeSideChat
} from './assistant-session'

class Rules extends PolicySource {
    readonly load = jest.fn(async (scope: PolicyScope) => ({
        ...scope,
        rules: Object.values(Runtime).map((action) => ({ action, role: 'visitor', effect: 'allow' }))
    }))
}

describe('Assistant dependency authorization', () => {
    const resource = { kind: 'assistant', xpertId: 'assistant' } as const
    const org = 'org'
    const binding = { assistantId: resource.xpertId, tenantId: 'tenant', organizationId: org }
    const conversation = {
        id: 'conversation',
        threadId: 'main',
        createdById: 'visitor',
        tenantId: 'tenant',
        organizationId: org,
        purpose: 'private' as const,
        xpertId: 'previous'
    }
    let app: TestingModule, authorization: AuthorizationService, rules: Rules, subject: IApiPrincipal
    beforeAll(async () => {
        app = await Test.createTestingModule({
            imports: [AuthorizationModule.forRoot([AssistantPolicy], { source: Rules })]
        }).compile()
        authorization = app.get(AuthorizationService)
        rules = app.get(PolicySource)
    })
    afterAll(async () => app.close())
    beforeEach(() => {
        rules.load.mockClear()
        subject = {
            id: 'visitor',
            type: UserType.COMMUNICATION,
            tenantId: 'tenant',
            requestedOrganizationId: org,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            clientSecretId: 'secret',
            resourceScope: resource
        }
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('visitor')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(org)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => subject)
    })
    afterEach(() => jest.restoreAllMocks())

    it('restricts display grants to project-bound HTTP reads even with permissive runtime rules', () => {
        const policy = new AssistantPolicy()
        subject.clientSecretBindingType = SecretTokenBindingType.PUBLIC_WORKBENCH
        const http = {
            method: 'GET',
            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
            params: { hostType: 'agent', hostId: 'assistant' },
            queryKeys: [],
            headerNames: []
        }
        const context = { organizationId: org, http }
        const input = { subject, resource, action: ViewOperations.ReadData, context }
        expect(policy.resolve(input)).toBeUndefined()
        subject.grantSource = { kind: 'project', projectId: 'project' }
        expect(policy.resolve(input)).toMatchObject({ role: 'visitor', cacheControl: 'no-store' })
        for (const action of [
            ...Object.values(AssistantOperations),
            ViewOperations.ExecuteAction,
            ViewOperations.ExecuteFileAction,
            ViewOperations.ReadLocalDraftBinding
        ]) {
            expect(policy.resolve({ ...input, action })).toBeUndefined()
        }
        http.method = 'POST'
        expect(policy.resolve(input)).toBeUndefined()
        const access = new AssistantRuntimeAccess('visitor', 'tenant', { kind: 'workspace' })
        expect(
            policy.resolve({ ...input, action: Runtime.RunInWorkspace, context: { organizationId: org, access } })
        ).toBeUndefined()
    })

    it('allows the preview session lifecycle without extending the history methods', () => {
        const policy = new AssistantPolicy()
        subject.clientSecretBindingType = SecretTokenBindingType.PUBLIC_WORKBENCH
        const http = {
            method: 'POST',
            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
            params: {},
            queryKeys: [] as string[],
            headerNames: []
        }
        const input = { subject, resource, action: ViewOperations.ReadPreview, context: { organizationId: org, http } }
        expect(policy.resolve(input)).toBeUndefined()
        subject.grantSource = { kind: 'project', projectId: 'project' }
        for (const method of ['POST', 'GET', 'HEAD', 'DELETE']) {
            http.method = method
            expect(policy.resolve(input)).toMatchObject({ role: 'visitor', cacheControl: 'no-store' })
        }
        http.method = 'PUT'
        expect(policy.resolve(input)).toBeUndefined()
        http.method = 'GET'
        http.queryKeys.push('projectId')
        expect(policy.resolve(input)).toBeUndefined()
    })

    it('requires a display grant for the exact project and only reads the approved projection', () => {
        const policy = new AssistantPolicy()
        const http = {
            method: 'GET',
            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
            params: { projectId: 'project' },
            queryKeys: [] as string[],
            headerNames: []
        }
        const input = {
            subject,
            resource,
            action: AssistantOperations.ReadProjectHistory,
            context: { organizationId: org, http }
        }
        subject.grantSource = { kind: 'project', projectId: 'project' }
        expect(policy.resolve(input)).toBeUndefined()
        subject.clientSecretBindingType = SecretTokenBindingType.PUBLIC_WORKBENCH
        expect(policy.resolve(input)).toMatchObject({ role: 'visitor', cacheControl: 'no-store' })
        for (const override of [
            { method: 'POST' },
            { method: 'DELETE' },
            { queryKeys: ['xpertId'] },
            { params: { projectId: 'other' } },
            { endpointPermission: AIPermissionsEnum.XPERT_EDIT }
        ]) {
            expect(
                policy.resolve({ ...input, context: { organizationId: org, http: { ...http, ...override } } })
            ).toBeUndefined()
        }
    })

    it('keeps the enterprise host check internal and separate from visitor grants', () => {
        const policy = new AssistantPolicy()
        const access = new ViewHostTarget('agent', 'assistant')
        const context = { organizationId: org, access }
        const action = ViewOperations.ReadHost
        expect(policy.resolve({ subject, resource, action, context })).toBeUndefined()
        subject.clientSecretBindingType = SecretTokenBindingType.ENTERPRISE_XPERT
        subject.type = UserType.USER
        const input = { subject, resource, action, context }
        expect(policy.resolve(input)).toEqual({ resourceId: 'assistant', role: 'enterprise' })
        expect(policy.resolve({ ...input, resource: { ...resource } })).toBeUndefined()
        expect(policy.resolve({ ...input, context: { ...context, access: { ...access } } })).toBeUndefined()
        const http = {
            method: 'GET',
            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
            params: { hostType: 'agent', hostId: 'assistant' },
            queryKeys: [],
            headerNames: []
        }
        for (const operation of [action, ViewOperations.ListSlot, AssistantOperations.Chat]) {
            expect(policy.resolve({ ...input, action: operation, context: { ...context, http } })).toBeUndefined()
        }
    })

    it('keeps internal actions off HTTP routes and rejects untrusted, absent or mismatched facts', async () => {
        const context = { organizationId: org }
        const access = new AssistantRuntimeAccess('visitor', 'tenant', { kind: 'workspace' })
        for (const action of Object.values(Runtime)) {
            const request = { subject, resource, action }
            expect(await authorization.authorize({ ...request, context })).toEqual({ allowed: false })
            expect(
                await authorization.authorize({ ...request, context: { ...context, access: { ...access } } })
            ).toEqual({ allowed: false })
            expect(
                await authorization.authorize({
                    ...request,
                    context: {
                        ...context,
                        access,
                        http: {
                            method: 'GET',
                            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
                            params: {},
                            queryKeys: [],
                            headerNames: []
                        }
                    }
                })
            ).toEqual({ allowed: false })
        }
        for (const action of [Runtime.ReadEnvironment, Runtime.CopySideChat, AssistantOperations.Chat]) {
            expect(
                await authorization.authorize({ subject, resource, action, context: { ...context, access } })
            ).toEqual({ allowed: false })
        }
        expect(rules.load).not.toHaveBeenCalled()
    })

    it('grants only the scoped Assistant public Project directory read action', () => {
        const policy = new AssistantPolicy()
        const http = {
            method: 'GET',
            endpointPermission: AIPermissionsEnum.CHAT_VIEW,
            params: {},
            queryKeys: [],
            headerNames: []
        }
        expect(
            policy.resolve({
                subject,
                resource,
                action: AssistantOperations.ReadProjectDirectory,
                context: { organizationId: org, http }
            })
        ).toEqual({ resourceId: resource.xpertId, role: 'visitor', permission: AIPermissionsEnum.CHAT_VIEW })
        expect(
            policy.resolve({
                subject,
                resource: { kind: 'assistant', xpertId: 'other-assistant' },
                action: AssistantOperations.ReadProjectDirectory,
                context: { organizationId: org, http }
            })
        ).toBeUndefined()
        expect(
            policy.resolve({
                subject,
                resource,
                action: AssistantOperations.ReadProjectDirectory,
                context: { organizationId: org, http: { ...http, method: 'POST' } }
            })
        ).toBeUndefined()
    })
    it('looks up workspace actions together and enforces changed rules without falling back to membership', async () => {
        await expect(assistantWorkspaceAccess(authorization)).resolves.toEqual({
            ...binding,
            canRead: true,
            canRun: true
        })
        expect(rules.load).toHaveBeenCalledTimes(1)
        expect(rules.load).toHaveBeenCalledWith({
            resourceId: resource.xpertId,
            resourceKind: 'assistant',
            tenantId: 'tenant',
            organizationId: org
        })
        rules.load.mockImplementationOnce(async (scope) => ({
            ...scope,
            rules: [
                { role: 'visitor', effect: 'allow', action: Runtime.ReadWorkspace },
                { role: 'visitor', effect: 'deny', action: Runtime.ReadWorkspace },
                { role: 'visitor', effect: 'allow', action: Runtime.RunInWorkspace }
            ]
        }))
        await expect(assistantWorkspaceAccess(authorization)).resolves.toEqual({
            ...binding,
            canRead: false,
            canRun: true
        })
        rules.load.mockImplementationOnce(async (scope) => ({ ...scope, rules: [] }))
        await expect(assistantWorkspaceAccess(authorization)).resolves.toEqual({
            ...binding,
            canRead: false,
            canRun: false
        })
        expect(rules.load).toHaveBeenCalledTimes(3)
    })
    it('checks separate data rules for environment and side chat, including the verified assistant family', async () => {
        await expect(assistantEnvironmentAccess(authorization)).resolves.toEqual(binding)
        const access = { assistantId: resource.xpertId, conversation }
        await expect(authorizeSideChat(authorization, access, Runtime.CopySideChat)).resolves.toEqual({
            userId: 'visitor'
        })
        await expect(
            authorizeSideChat(authorization, { ...access, assistantId: 'other' }, Runtime.CopySideChat)
        ).rejects.toThrow(ForbiddenException)
        rules.load.mockImplementationOnce(async (scope) => ({ ...scope, rules: [] }))
        await expect(assistantEnvironmentAccess(authorization)).rejects.toThrow(ForbiddenException)
        rules.load.mockImplementationOnce(async (scope) => ({ ...scope, rules: [] }))
        await expect(authorizeSideChat(authorization, access, Runtime.ManageSideChat)).rejects.toThrow(
            ForbiddenException
        )
    })
    it.each([
        { id: 'other' },
        { tenantId: 'other' },
        { requestedOrganizationId: 'other' },
        { clientSecretId: '' },
        { isActive: false },
        { type: UserType.USER },
        { clientSecretExpiresAt: new Date(0) },
        { resourceScope: { kind: 'project', projectId: 'p' } },
        { resourceScope: { kind: 'assistant', xpertId: '  ' } }
    ])('denies unavailable or mismatched session %j', async (change) => {
        Object.assign(subject, change)
        await expect(assistantEnvironmentAccess(authorization)).rejects.toThrow(ForbiddenException)
        const decision = assistantWorkspaceAccess(authorization)
        if (subject.resourceScope?.kind === 'project') await expect(decision).rejects.toThrow(ForbiddenException)
        else await expect(decision).resolves.toMatchObject({ canRead: false, canRun: false })
        expect(rules.load).not.toHaveBeenCalled()
    })
    it('fails closed without an authorizer and preserves the authenticated actor', async () => {
        await expect(assistantWorkspaceAccess(undefined)).rejects.toThrow(ForbiddenException)
        await expect(assistantEnvironmentAccess(undefined)).rejects.toThrow(ForbiddenException)
        await expect(
            authorizeSideChat(undefined, { assistantId: resource.xpertId, conversation }, Runtime.ManageSideChat)
        ).rejects.toThrow(ForbiddenException)
    })
    it.each([
        SecretTokenBindingType.API_KEY,
        SecretTokenBindingType.USER_XPERT,
        SecretTokenBindingType.ENTERPRISE_XPERT
    ])('keeps existing domain ACLs for %s', async (binding) => {
        subject.clientSecretBindingType = binding
        await expect(assistantWorkspaceAccess(authorization)).resolves.toBeNull()
        await expect(assistantEnvironmentAccess(authorization)).resolves.toBeNull()
        expect(rules.load).not.toHaveBeenCalled()
    })
})
