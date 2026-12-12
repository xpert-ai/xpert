import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ProjectContentFilesController } from './project-content-files.controller'

describe('Project content resolution', () => {
    afterEach(() => jest.restoreAllMocks())
    it('binds resource resolution to the authenticated user and Project without an Assistant', async () => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const resolve = jest.fn().mockResolvedValue({ viewKey: 'provider__editor' })
        const controller = new ProjectContentFilesController({ resolve } as never)
        await expect(controller.resolve('project', { resourceId: 'resource', providerKey: 'spaces' })).resolves.toEqual(
            { viewKey: 'provider__editor' }
        )
        expect(resolve).toHaveBeenCalledWith({
            projectId: 'project',
            editorKey: undefined,
            source: { resourceId: 'resource', providerKey: 'spaces' },
            actor: { tenantId: 'tenant', organizationId: 'organization', userId: 'user' }
        })
        resolve.mockRejectedValueOnce(new Error('revoked'))
        await expect(controller.resolve('project', { resourceId: 'resource', providerKey: 'spaces' })).rejects.toThrow(
            'revoked'
        )
    })
})
