import { visitorProjectViews } from './project-action.policy'
import { NotFoundException } from '@nestjs/common'
import type { Repository } from 'typeorm'
import type { XpertProject } from '../entities/project.entity'
import { projectOverviewSummary } from './project-overview'

describe('Visitor overview projection', () => {
    const builder = {
        leftJoin: jest.fn().mockReturnThis(),
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        getOne: jest.fn()
    }
    const manager = { count: jest.fn(), find: jest.fn() }
    const repository = { createQueryBuilder: () => builder, manager } as unknown as Repository<XpertProject>
    const scope = { tenantId: 'tenant', organizationId: 'org', projectId: 'project' }
    const read = () =>
        projectOverviewSummary(
            repository,
            'project',
            'tenant',
            'org',
            visitorProjectViews({ 'task.read': true, 'file.read': true, 'file.download': true })
        )

    beforeEach(() => jest.clearAllMocks())

    it('stops before any dependent reads when the project is no longer public in this scope', async () => {
        builder.getOne.mockResolvedValueOnce(null)
        await expect(read()).rejects.toThrow(NotFoundException)
        expect(builder.where).toHaveBeenCalledWith({
            id: 'project',
            tenantId: 'tenant',
            organizationId: 'org',
            isPublic: true,
            status: 'active'
        })
        expect(manager.count).not.toHaveBeenCalled()
        expect(manager.find).not.toHaveBeenCalled()
    })

    it('selects only display fields, project totals, safe events and permitted view actions', async () => {
        builder.getOne.mockResolvedValueOnce({
            id: 'project',
            name: 'Public',
            ownerId: 'private',
            members: ['private'],
            settings: { instruction: 'private' },
            projectTypeSnapshot: { title: 'Review', settings: 'private' },
            xperts: [{ id: 'a', name: 'Expert', config: 'private', draft: 'private' }]
        })
        manager.count.mockResolvedValueOnce(3).mockResolvedValueOnce(2)
        manager.find.mockResolvedValueOnce([{ id: 'event', summary: 'created' }])
        const result = await read()
        expect(result).toMatchObject({
            project: {
                id: 'project',
                name: 'Public',
                xperts: [{ id: 'a', name: 'Expert' }],
                projectTypeSnapshot: { title: 'Review' }
            },
            tasks: { total: 3, items: [] },
            automations: { total: 2, items: [] },
            activities: [{ id: 'event', summary: 'created' }],
            views: [
                { slot: 'task.management', readActions: expect.arrayContaining(['pipeline-list']) },
                { slot: 'project.files', readActions: ['list', 'read', 'download'] }
            ]
        })
        expect(JSON.stringify(result)).not.toContain('private')
        expect(manager.count).toHaveBeenCalledTimes(2)
        expect(manager.count).toHaveBeenCalledWith(expect.anything(), { where: scope })
        expect(manager.find).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                where: { ...scope, type: expect.objectContaining({ value: ['project.created', 'project.updated'] }) },
                select: ['id', 'summary', 'createdAt'],
                loadEagerRelations: false
            })
        )
    })
})
