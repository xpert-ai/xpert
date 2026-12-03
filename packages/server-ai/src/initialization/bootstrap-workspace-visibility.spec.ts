import { AIPermissionsEnum, TXpertWorkspaceSettings } from '@xpert-ai/contracts'
import { createOrganizationCreatedEvent, createService } from './testing/bootstrap-service.fixture'

function createAuthoringBootstrap() {
    const fixture = createService()
    fixture.userService.findOne.mockResolvedValue({
        id: 'owner-1',
        tenantId: 'tenant-1',
        roleId: 'role-1',
        role: {
            name: 'ADMIN',
            rolePermissions: [
                {
                    permission: AIPermissionsEnum.XPERT_EDIT,
                    enabled: true,
                    tenantId: 'tenant-1',
                    roleId: 'role-1'
                }
            ]
        }
    })
    return fixture
}

describe('bootstrap workspace visibility', () => {
    it('creates the organization default workspace shared with the organization', async () => {
        const { service, workspaceService } = createAuthoringBootstrap()

        await service.bootstrapOrganization(createOrganizationCreatedEvent())

        expect(workspaceService.create).toHaveBeenCalledWith(
            expect.objectContaining({
                settings: {
                    access: { visibility: 'organization-shared' },
                    system: { kind: 'org-default' }
                }
            })
        )
    })

    it.each([undefined, 'private', 'organization-shared'] as const)(
        'preserves existing organization visibility %s when bootstrap runs again',
        async (visibility) => {
            const { service, workspaceService } = createAuthoringBootstrap()
            const settings: TXpertWorkspaceSettings = {
                system: { kind: 'org-default' },
                ...(visibility ? { access: { visibility } } : {})
            }
            const workspace = { id: 'existing-workspace', ownerId: 'owner-1', settings }
            const originalSettings = structuredClone(settings)
            workspaceService.findOrganizationDefaultWorkspace.mockResolvedValue(workspace)

            await service.bootstrapOrganization(createOrganizationCreatedEvent())

            expect(workspaceService.create).not.toHaveBeenCalled()
            expect(workspaceService.update).not.toHaveBeenCalled()
            expect(workspace.settings).toEqual(originalSettings)
        }
    )

    it('keeps a new personal workspace private by default', async () => {
        const { service, workspaceService } = createAuthoringBootstrap()

        await service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'owner-1'
        })

        expect(workspaceService.create).toHaveBeenCalledWith(
            expect.objectContaining({
                settings: { system: { kind: 'user-default', userId: 'owner-1' } }
            })
        )
    })
})
