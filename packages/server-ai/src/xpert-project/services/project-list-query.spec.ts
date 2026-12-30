import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { IXpert } from '@xpert-ai/contracts'
import type { Repository } from 'typeorm'
import type { XpertProject } from '../entities/project.entity'
import { findAvailableProjects, findPublicAssistantProjects } from './project-list-query'

jest.mock('@xpert-ai/server-core', () => ({ applyWhereToQueryBuilder: jest.fn() }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentUserId: jest.fn(() => 'user-1'),
        currentTenantId: jest.fn(() => 'tenant-1'),
        getOrganizationId: jest.fn(() => 'org-1')
    }
}))
jest.mock('../entities/project.entity', () => ({ XpertProject: class {} }))
jest.mock('../entities/project-membership.entity', () => ({ XpertProjectMembership: class {} }))
jest.mock('../../chat-conversation/conversation.entity', () => ({ ChatConversation: class {} }))

describe('available project pagination', () => {
    it('uses a deterministic recent-first order with type, search and organization filters before paging', async () => {
        const query = {
            subQuery: jest.fn().mockReturnThis(),
            select: jest.fn().mockReturnThis(),
            from: jest.fn().mockReturnThis(),
            addSelect: jest.fn().mockReturnThis(),
            leftJoin: jest.fn().mockReturnThis(),
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            getQuery: jest.fn(() => '(SELECT 1)'),
            orderBy: jest.fn().mockReturnThis(),
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getManyAndCount: jest.fn().mockResolvedValue([[{ id: 'project-21', ownerId: 'user-1' }], 45])
        }
        const repository = { createQueryBuilder: jest.fn(() => query) } as unknown as Repository<XpertProject>
        const result = await findAvailableProjects(
            repository,
            {
                id: 'assistant',
                tenantId: 'tenant-1',
                type: 'agent',
                slug: 'operations',
                organizationId: 'org-1'
            } as IXpert,
            {
                xpertId: 'assistant',
                status: 'active',
                skip: 20,
                take: 20,
                filter: { applicationKey: 'operations', projectTypeKey: 'case', search: 'Case' }
            }
        )

        expect(result).toEqual({
            items: [{ id: 'project-21', ownerId: 'user-1', myRole: 'owner', canEdit: true, canManage: true }],
            total: 45
        })
        expect(query.orderBy).toHaveBeenCalledWith({ 'project.updatedAt': 'DESC', 'project.id': 'DESC' })
        expect(query.skip).toHaveBeenCalledWith(20)
        expect(query.take).toHaveBeenCalledWith(20)
        expect(query.andWhere).toHaveBeenCalledWith('project.organizationId = :organizationId', {
            organizationId: RequestContext.getOrganizationId()
        })
        expect(query.andWhere).toHaveBeenCalledWith('project.applicationKey = :applicationKey', {
            applicationKey: 'operations'
        })
        expect(query.andWhere).toHaveBeenCalledWith('project.projectTypeKey = :projectTypeKey', {
            projectTypeKey: 'case'
        })
        expect(query.andWhere).toHaveBeenCalledWith(expect.stringContaining('ILIKE'), { projectSearch: '%Case%' })
    })

    it('lists only active public Projects linked to the scoped Assistant and selects a safe projection', async () => {
        const query = {
            select: jest.fn().mockReturnThis(),
            innerJoin: jest.fn().mockReturnThis(),
            where: jest.fn().mockReturnThis(),
            andWhere: jest.fn().mockReturnThis(),
            orderBy: jest.fn().mockReturnThis(),
            skip: jest.fn().mockReturnThis(),
            take: jest.fn().mockReturnThis(),
            getManyAndCount: jest.fn().mockResolvedValue([
                [
                    {
                        id: 'public-project',
                        name: 'Public dashboard',
                        description: 'Read-only demo',
                        settings: { instruction: 'private' }
                    },
                    {
                        id: 'restricted',
                        name: 'Public summary',
                        description: 'private',
                        projectTypeSnapshot: { internal: true },
                        settings: { publicWorkbenchOnly: true, instruction: 'private' }
                    }
                ],
                2
            ])
        }
        const repository = { createQueryBuilder: jest.fn(() => query) } as unknown as Repository<XpertProject>

        await expect(
            findPublicAssistantProjects(repository, { id: 'assistant-1' } as IXpert, { filter: {}, skip: 0, take: 25 })
        ).resolves.toEqual({
            items: [
                {
                    id: 'public-project',
                    name: 'Public dashboard',
                    description: 'Read-only demo'
                },
                { id: 'restricted', name: 'Public summary' }
            ],
            total: 2
        })

        expect(query.innerJoin).toHaveBeenCalledWith(
            'project.xperts',
            'linkedXpert',
            'linkedXpert.id = :linkedXpertId',
            {
                linkedXpertId: 'assistant-1'
            }
        )
        expect(query.select).toHaveBeenCalledWith([
            'project.id',
            'project.name',
            'project.settings',
            'project.description',
            'project.avatar',
            'project.applicationKey',
            'project.projectTypeKey',
            'project.projectTypeSnapshot',
            'project.updatedAt'
        ])
        expect(query.where).toHaveBeenCalledWith('project.tenantId = :tenantId', { tenantId: 'tenant-1' })
        expect(query.andWhere).toHaveBeenCalledWith('project.organizationId = :organizationId', {
            organizationId: 'org-1'
        })
        expect(query.andWhere).toHaveBeenCalledWith('project.isPublic = :isPublic', { isPublic: true })
        expect(query.andWhere).toHaveBeenCalledWith("project.status = 'active'")
        expect(query.orderBy).toHaveBeenCalledWith({ 'project.updatedAt': 'DESC', 'project.id': 'DESC' })
        await findPublicAssistantProjects(repository, { id: 'assistant-1' } as IXpert, {
            filter: { search: 'demo', applicationKey: 'app' }
        })
        expect(query.andWhere).toHaveBeenCalledWith(expect.stringContaining("->> 'publicWorkbenchOnly'"))
        expect(query.andWhere).toHaveBeenCalledWith(
            expect.stringMatching(/project.name ILIKE .*publicWorkbenchOnly.*AND project.description ILIKE/),
            { projectSearch: '%demo%' }
        )
    })
})
