import { ForbiddenException } from '@nestjs/common'
import { AIPermissionsEnum, SecretTokenBindingType, UserType, type IApiPrincipal } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { assistantViewPermissions, authorizeAgentViewHost, currentViewActorAccess } from './agent-view-access'

describe('Assistant host scope', () => {
    let principal: IApiPrincipal
    beforeEach(() => {
        principal = {
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            isActive: true,
            principalType: 'client_secret',
            clientSecretId: 'session',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            requestedOrganizationId: 'org'
        }
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockImplementation(() => principal)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('visitor')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
    })
    afterEach(() => jest.restoreAllMocks())

    it('does not inherit incidental role permissions', () => {
        expect(assistantViewPermissions(true)).toEqual([AIPermissionsEnum.CHAT_VIEW])
    })
    it('rejects other resource kinds even with the same identifier', () => {
        principal.resourceScope = { kind: 'project', projectId: 'assistant' }
        expect(() => currentViewActorAccess()).toThrow(ForbiddenException)
    })
    it.each<Partial<IApiPrincipal>>([
        { id: 'other' },
        { tenantId: 'other' },
        { requestedOrganizationId: 'other' },
        { type: UserType.USER },
        { isActive: false },
        { clientSecretId: '' },
        { resourceScope: { kind: 'assistant', xpertId: '' } }
    ])('fails closed for invalid or mismatched public identity: %j', (change) => {
        Object.assign(principal, change)
        expect(() => authorizeAgentViewHost('agent', 'assistant')).toThrow(ForbiddenException)
    })
    it('restricts public actors to their published Assistant and own conversation resources', () => {
        expect(authorizeAgentViewHost('agent', 'assistant')).toMatchObject({
            publishedOnly: true,
            allowDrafts: false,
            allowProjects: false,
            conversationOwnerId: 'visitor'
        })
        expect(() => authorizeAgentViewHost('agent', 'other')).toThrow(ForbiddenException)
        expect(() => authorizeAgentViewHost('project', 'assistant')).toThrow(ForbiddenException)
        expect(() => authorizeAgentViewHost('agent', 'assistant', { isDraft: true })).toThrow(ForbiddenException)
        expect(() => authorizeAgentViewHost('agent', 'assistant', { runtimeScope: { projectId: 'project' } })).toThrow(
            ForbiddenException
        )
        jest.mocked(RequestContext.currentApiPrincipal).mockReturnValue(null)
        expect(currentViewActorAccess()).toEqual({ publishedOnly: false, allowDrafts: true, allowProjects: true })
    })
})
