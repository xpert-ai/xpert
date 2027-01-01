import { ForbiddenException } from '@nestjs/common'
import { SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AuthorizationService } from '@xpert-ai/server-core'
import { ProjectAssistantRuntimeAuthorizationService } from './project-assistant-runtime.service'
import { ProjectOperations } from './project.policy'

describe('ProjectAssistantRuntimeAuthorizationService', () => {
    const assertAllowed = jest.fn()
    const authorization = { assertAllowed } as unknown as AuthorizationService
    const projectAccess = { assertCanUseXpert: jest.fn() }
    const projects = { createQueryBuilder: jest.fn() }

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        assertAllowed.mockResolvedValue({ allowed: true } as never)
    })

    afterEach(() => jest.restoreAllMocks())

    it('resolves PUBLIC project facts and sends them through the Project policy', async () => {
        const query = {
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getOne: jest.fn().mockResolvedValue({
                id: 'project',
                tenantId: 'tenant',
                organizationId: 'org',
                status: 'active',
                isPublic: true,
                name: 'Public Project'
            })
        }
        jest.mocked(projects.createQueryBuilder).mockReturnValue(query as never)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            requestedOrganizationId: 'org',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' }
        })
        const service = createService()

        await expect(service.assertAllowed('project', 'assistant')).resolves.toMatchObject({
            role: 'assistant',
            project: { id: 'project' }
        })
        expect(query.innerJoin).toHaveBeenCalledWith('project.xperts', 'linkedXpert', 'linkedXpert.id = :assistantId', {
            assistantId: 'assistant'
        })
        expect(assertAllowed).toHaveBeenCalledWith(
            expect.objectContaining({
                resource: { kind: 'project', projectId: 'project' },
                action: ProjectOperations.UseAssistantRuntime,
                context: expect.objectContaining({ organizationId: 'org' })
            })
        )
        expect(assertAllowed.mock.calls[0][0].context.access.role).toBe('visitor')
    })

    it('reuses member project access without applying PUBLIC rules', async () => {
        const member = { id: 'user', tenantId: 'tenant', type: UserType.USER }
        const project = { id: 'project', tenantId: 'tenant', organizationId: 'org', status: 'active', isPublic: false }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(member)
        jest.mocked(projectAccess.assertCanUseXpert).mockResolvedValue({ project, role: 'editor' } as never)
        const service = createService()

        await expect(service.assertAllowed('project', 'assistant')).resolves.toEqual({ project, role: 'editor' })
        expect(projectAccess.assertCanUseXpert).toHaveBeenCalledWith('project', 'assistant')
        expect(projects.createQueryBuilder).not.toHaveBeenCalled()
        expect(assertAllowed).toHaveBeenCalledWith(
            expect.objectContaining({
                subject: member,
                action: ProjectOperations.UseAssistantRuntime,
                context: expect.objectContaining({ organizationId: 'org' })
            })
        )
    })

    it('rejects a PUBLIC credential bound to another Assistant before querying project data', async () => {
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            requestedOrganizationId: 'org',
            resourceScope: { kind: 'assistant', xpertId: 'other-assistant' }
        })
        const service = createService()

        await expect(service.assertAllowed('project', 'assistant')).rejects.toBeInstanceOf(ForbiddenException)
        expect(projects.createQueryBuilder).not.toHaveBeenCalled()
        expect(assertAllowed).not.toHaveBeenCalled()
    })

    it('lists only active public Projects linked to the published Assistant', async () => {
        const query = {
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            getMany: jest.fn().mockResolvedValue([
                {
                    id: 'project-1',
                    name: 'Purchase One',
                    applicationKey: '@xpert-ai/plugin-purchase:purchase',
                    projectTypeKey: 'procurement-case'
                }
            ])
        }
        jest.mocked(projects.createQueryBuilder).mockReturnValue(query as never)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue({
            id: 'visitor',
            tenantId: 'tenant',
            type: UserType.COMMUNICATION,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.PUBLIC,
            requestedOrganizationId: 'org',
            resourceScope: { kind: 'assistant', xpertId: 'assistant' }
        })
        const service = createService()

        await expect(service.listPublicProjects('assistant')).resolves.toEqual([
            {
                id: 'project-1',
                name: 'Purchase One',
                applicationKey: '@xpert-ai/plugin-purchase:purchase',
                projectTypeKey: 'procurement-case'
            }
        ])
        expect(query.innerJoin).toHaveBeenCalledWith('project.xperts', 'linkedXpert', 'linkedXpert.id = :assistantId', {
            assistantId: 'assistant'
        })
        expect(query.orderBy).toHaveBeenCalledWith('project.name', 'ASC')
    })

    function createService() {
        return new ProjectAssistantRuntimeAuthorizationService(authorization, projectAccess as never, projects as never)
    }
})
