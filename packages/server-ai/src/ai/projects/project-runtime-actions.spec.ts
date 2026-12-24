import { AIPermissionsEnum, SecretTokenBindingType, UserType, type IApiPrincipal } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { allowedProjectActions } from './project-runtime-actions'

describe('Assistant Project discovery actions', () => {
    const feature = { isEnabled: jest.fn() }
    const principal = {
        id: 'user',
        tenantId: 'tenant',
        requestedOrganizationId: 'org',
        type: UserType.USER,
        principalType: 'client_secret',
        resourceScope: { kind: 'assistant', xpertId: 'assistant' },
        clientSecretBindingType: SecretTokenBindingType.USER_XPERT
    }
    const discover = (overrides: Partial<IApiPrincipal> = {}) => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            ...principal,
            ...overrides
        } as IApiPrincipal)
        return allowedProjectActions('assistant', feature)
    }
    beforeEach(() => {
        feature.isEnabled.mockResolvedValue(true)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(principal as IApiPrincipal)
        jest.spyOn(RequestContext, 'hasPermissions').mockReturnValue(true)
    })
    afterEach(() => jest.restoreAllMocks())

    it.each([SecretTokenBindingType.PUBLIC, SecretTokenBindingType.PUBLIC_XPERT])(
        'returns just the directory for %s, even if the backing identity has every grant',
        async (clientSecretBindingType) => {
            await expect(discover({ clientSecretBindingType })).resolves.toEqual(['assistant.project.directory.read'])
            expect(RequestContext.hasPermissions).not.toHaveBeenCalled()
            feature.isEnabled.mockResolvedValue(false)
            await expect(discover({ clientSecretBindingType })).resolves.toEqual([])
        }
    )

    it('distinguishes member view from creation and recomputes after revocation', async () => {
        const read = ['assistant.project.directory.read', 'project.detail.read', 'project.types.read']
        await expect(discover()).resolves.toEqual([...read, 'project.create', 'project.create.manual'])
        jest.mocked(RequestContext.hasPermissions).mockImplementation((permissions) =>
            permissions.every((p) => p === AIPermissionsEnum.XPERT_PROJECT_VIEW)
        )
        await expect(discover()).resolves.toEqual(read)
        jest.mocked(RequestContext.hasPermissions).mockReturnValue(false)
        await expect(discover()).resolves.toEqual([])
    })

    it('advertises only manual creation for Project grants with live create permission', async () => {
        const grantSource = { kind: 'project' as const, projectId: 'project' }
        const read = ['assistant.project.directory.read', 'project.detail.read']
        await expect(discover({ grantSource })).resolves.toEqual([...read, 'project.create.manual'])
        jest.mocked(RequestContext.hasPermissions).mockImplementation((permissions) =>
            permissions.every((p) => p === AIPermissionsEnum.XPERT_PROJECT_VIEW)
        )
        await expect(discover({ grantSource })).resolves.toEqual(read)
    })

    it('does not widen restricted grants, API keys, disabled features or mismatched scopes', async () => {
        const conversation = { kind: 'conversation' as const, conversationId: 'thread', requesterXpertId: 'assistant' }
        await expect(discover({ grantSource: conversation })).resolves.toEqual([
            'assistant.project.directory.read',
            'project.detail.read'
        ])
        await expect(discover({ principalType: 'api_key' })).resolves.toEqual([])
        await expect(discover({ requestedOrganizationId: 'other' })).resolves.toEqual([])
        await expect(discover({ tenantId: 'other' })).resolves.toEqual([])
        await expect(discover({ resourceScope: { kind: 'assistant', xpertId: 'other' } })).resolves.toEqual([])
        feature.isEnabled.mockResolvedValue(false)
        await expect(discover()).resolves.toEqual([])
    })
})
