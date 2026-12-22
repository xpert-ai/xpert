import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PLUGIN_APPLICATION_INSTALLATION_STATUS as Status } from '@xpert-ai/contracts'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { readApplicationState } from './application-status'

describe('legacy suite health recovery', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('member')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
    })
    afterEach(() => jest.restoreAllMocks())
    it.each([
        ['resource_missing', true, 1, Status.READY],
        ['resource_missing', false, 1, Status.DEGRADED],
        ['resource_missing', true, 0, Status.DEGRADED],
        ['application_definition_missing', true, 1, Status.DEGRADED]
    ] as const)('revalidates %s with healthy=%s, updated=%s', async (errorCode, healthy, affected, expected) => {
        const persisted = Object.assign(new PluginApplicationInstallation(), {
            id: 'installation',
            tenantId: 'tenant',
            organizationId: 'org',
            declaredScope: 'organization',
            workspaceId: 'workspace',
            xpertId: 'expert',
            status: Status.DEGRADED,
            errorCode,
            updatedAt: new Date()
        })
        const repo = {
            findOne: jest.fn().mockResolvedValue(persisted),
            update: jest.fn().mockResolvedValue({ affected })
        }
        const result = await readApplicationState(
            {
                scope: 'organization',
                pluginName: 'finance',
                appName: 'ledger',
                config: { scope: 'organization', assistantSuite: { version: '1' } }
            } as never,
            repo as never,
            { findOne: jest.fn().mockResolvedValue({ id: 'workspace' }) } as never,
            { findOne: jest.fn().mockResolvedValue({ id: 'expert' }) } as never,
            async (row) => (healthy ? row : persisted)
        )
        expect(result.status.status).toBe(expected)
        expect(persisted.status).toBe(Status.DEGRADED)
        if (healthy && errorCode === 'resource_missing')
            expect(repo.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: 'installation',
                    tenantId: 'tenant',
                    organizationId: 'org',
                    workspaceId: 'workspace',
                    status: Status.DEGRADED,
                    errorCode,
                    updatedAt: expect.anything(),
                    archivedAt: expect.anything()
                }),
                { status: Status.READY, errorCode: null, errorMessage: null }
            )
        else expect(repo.update).not.toHaveBeenCalled()
    })
})
