import { configureAvailableBosiModel, createService } from './testing/bootstrap-service.fixture'
import { PluginTemplateInstallCommand } from '../plugin-resource'
import { AiModelTypeEnum, AssistantBindingScope, AssistantCode, LanguagesEnum } from '@xpert-ai/contracts'

describe('ServerAIBootstrapService member workspace lifecycle', () => {
    it('bootstraps a personal workspace for non-super-admin members', async () => {
        const { environmentService, membershipService, service, userService, workspaceService } = createService()
        userService.findOne.mockResolvedValue({
            id: 'member-1',
            tenantId: 'tenant-1',
            roleId: 'role-1',
            preferredLanguage: 'en_US',
            role: {
                name: 'ADMIN',
                rolePermissions: [{ permission: 'XPERT_EDIT', enabled: true, tenantId: 'tenant-1', roleId: 'role-1' }]
            }
        })
        workspaceService.findUserDefaultWorkspace.mockResolvedValue(null)
        workspaceService.findOrganizationDefaultWorkspace.mockResolvedValue({
            id: 'org-workspace-1'
        })
        workspaceService.create.mockResolvedValue({
            id: 'workspace-2',
            ownerId: 'member-1'
        })

        const result = await service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1'
        })

        expect(workspaceService.findUserDefaultWorkspace).toHaveBeenCalledWith('org-1', 'member-1')
        expect(workspaceService.create).toHaveBeenCalledWith({
            name: 'User Workspace',
            status: 'active',
            ownerId: 'member-1',
            settings: {
                system: {
                    kind: 'user-default',
                    userId: 'member-1'
                }
            }
        })
        expect(environmentService.getDefaultByWorkspace).toHaveBeenCalledWith('workspace-2')
        expect(workspaceService.ensureMember).toHaveBeenCalledWith('workspace-2', 'member-1')
        expect(workspaceService.ensureMember).toHaveBeenCalledWith('org-workspace-1', 'member-1')
        expect(membershipService.ensureTenantDefaultMembership).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            userId: 'member-1'
        })
        expect(membershipService.ensureUserAssignedIfScopeInitialized).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1',
            assignedById: 'member-1'
        })
        expect(result).toEqual({
            workspaceId: 'workspace-2',
            createdNewUserDefaultWorkspace: true
        })
    })

    it('skips Bosi initialization when no LLM is available', async () => {
        const { assistantBindingService, commandBus, queryBus, service, userService, workspaceService, xpertService } =
            createService()
        userService.findOne.mockResolvedValue({
            id: 'member-1',
            tenantId: 'tenant-1',
            roleId: 'role-1',
            preferredLanguage: 'en_US',
            role: {
                name: 'ADMIN',
                rolePermissions: [{ permission: 'XPERT_EDIT', enabled: true, tenantId: 'tenant-1', roleId: 'role-1' }]
            }
        })
        workspaceService.findUserDefaultWorkspace.mockResolvedValue({
            id: 'workspace-existing',
            ownerId: 'member-1'
        })
        queryBus.execute.mockResolvedValue([])

        await expect(
            service.bootstrapUserInOrganization({
                tenantId: 'tenant-1',
                organizationId: 'org-1',
                userId: 'member-1'
            })
        ).resolves.toEqual({
            workspaceId: 'workspace-existing',
            createdNewUserDefaultWorkspace: false
        })

        expect(commandBus.execute).not.toHaveBeenCalledWith(expect.any(PluginTemplateInstallCommand))
        expect(xpertService.publish).not.toHaveBeenCalled()
        expect(assistantBindingService.upsertBinding).not.toHaveBeenCalled()
    })

    it('assigns the tenant default membership to trial users while preserving organization assignment', async () => {
        const { membershipService, service, userService, workspaceService } = createService()
        userService.findOne.mockResolvedValue({
            id: 'member-1',
            tenantId: 'tenant-1',
            roleId: 'role-1',
            preferredLanguage: 'en_US',
            role: {
                name: 'TRIAL',
                rolePermissions: [{ permission: 'XPERT_EDIT', enabled: true, tenantId: 'tenant-1', roleId: 'role-1' }]
            }
        })
        workspaceService.findUserDefaultWorkspace.mockResolvedValue({
            id: 'workspace-existing',
            ownerId: 'member-1'
        })

        await service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1'
        })

        expect(membershipService.ensureTenantDefaultMembership).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            userId: 'member-1'
        })
        expect(membershipService.ensureUserAssignedIfScopeInitialized).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1',
            assignedById: 'member-1'
        })
    })

    it('reuses an existing personal workspace without marking it as newly created', async () => {
        const { environmentService, service, userService, workspaceService } = createService()
        userService.findOne.mockResolvedValue({
            id: 'member-1',
            tenantId: 'tenant-1',
            roleId: 'role-1',
            preferredLanguage: 'en_US',
            role: {
                name: 'ADMIN',
                rolePermissions: [{ permission: 'XPERT_EDIT', enabled: true, tenantId: 'tenant-1', roleId: 'role-1' }]
            }
        })
        workspaceService.findUserDefaultWorkspace.mockResolvedValue({
            id: 'workspace-existing',
            ownerId: 'member-1'
        })
        workspaceService.findOrganizationDefaultWorkspace.mockResolvedValue({
            id: 'org-workspace-1'
        })

        const result = await service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1'
        })

        expect(workspaceService.create).not.toHaveBeenCalled()
        expect(environmentService.getDefaultByWorkspace).toHaveBeenCalledWith('workspace-existing')
        expect(workspaceService.ensureMember).toHaveBeenCalledWith('workspace-existing', 'member-1')
        expect(workspaceService.ensureMember).toHaveBeenCalledWith('org-workspace-1', 'member-1')
        expect(result).toEqual({
            workspaceId: 'workspace-existing',
            createdNewUserDefaultWorkspace: false
        })
    })

    it('skips personal workspace bootstrap for super admins while still joining the org workspace', async () => {
        const { environmentService, membershipService, service, userService, workspaceService } = createService()
        userService.findOne.mockResolvedValue({
            id: 'owner-1',
            tenantId: 'tenant-1',
            roleId: 'role-1',
            preferredLanguage: 'en_US',
            role: {
                name: 'SUPER_ADMIN',
                rolePermissions: [{ permission: 'XPERT_EDIT', enabled: true, tenantId: 'tenant-1', roleId: 'role-1' }]
            }
        })
        workspaceService.findOrganizationDefaultWorkspace.mockResolvedValue({
            id: 'org-workspace-1'
        })

        const result = await service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'owner-1'
        })

        expect(workspaceService.findUserDefaultWorkspace).not.toHaveBeenCalled()
        expect(workspaceService.create).not.toHaveBeenCalled()
        expect(environmentService.getDefaultByWorkspace).not.toHaveBeenCalled()
        expect(workspaceService.ensureMember).toHaveBeenCalledWith('org-workspace-1', 'owner-1')
        expect(membershipService.ensureTenantDefaultMembership).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            userId: 'owner-1'
        })
        expect(result).toEqual({
            workspaceId: null,
            createdNewUserDefaultWorkspace: false
        })
    })

    it('removes the user from non-personal org workspaces on membership deletion', async () => {
        const { membershipService, modelAccessService, modelGatewayService, service, workspaceService } =
            createService()

        await service.cleanupUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1'
        })

        expect(workspaceService.removeMemberFromOrganizationWorkspaces).toHaveBeenCalledWith(
            'tenant-1',
            'org-1',
            'user-1'
        )
        expect(membershipService.revokeOrganizationMembershipForRemovedUser).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1'
        })
        expect(modelAccessService.closeOrganizationAccessForRemovedUser).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1'
        })
        expect(modelGatewayService.revokeOrganizationKeysForRemovedUser).toHaveBeenCalledWith({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'user-1'
        })
    })
    it('prepares the personal workspace without preempting Bosi onboarding even when a model is available', async () => {
        const fixture = createService()
        configureAvailableBosiModel(fixture)
        await fixture.service.bootstrapUserInOrganization({
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            userId: 'member-1'
        })
        expect(fixture.assistantBindingService.upsertBinding).not.toHaveBeenCalled()
        expect(fixture.commandBus.execute).not.toHaveBeenCalledWith(expect.any(PluginTemplateInstallCommand))
        expect(fixture.xpertService.publish).not.toHaveBeenCalled()
    })
})
