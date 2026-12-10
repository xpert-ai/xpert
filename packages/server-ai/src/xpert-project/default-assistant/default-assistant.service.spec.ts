jest.mock('../entities/project.entity', () => ({ XpertProject: class XpertProject {} }))
jest.mock('../services/project-access.service', () => ({
    XpertProjectAccessService: class XpertProjectAccessService {}
}))
jest.mock('../services/project-xpert-binding.service', () => ({
    XpertProjectXpertBindingService: class XpertProjectXpertBindingService {}
}))
jest.mock('../../xpert/published-access/published-xpert-access.service', () => ({
    PublishedXpertAccessService: class PublishedXpertAccessService {}
}))

import { ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { ProjectDefaultAssistantService } from './default-assistant.service'
import { XpertProject } from '../entities/project.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { XpertProjectXpertBindingService } from '../services/project-xpert-binding.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'

describe('Project shared default assistant', () => {
    async function fixture() {
        const project = {
            id: 'project',
            tenantId: 'tenant',
            organizationId: 'org',
            settings: { mode: 'plan', defaultAssistantId: 'previous' },
            xperts: [{ id: 'current' }]
        }
        const transaction = jest.fn()
        const repository = {
            findOneOrFail: jest.fn().mockResolvedValue(project),
            update: jest.fn(),
            manager: { transaction }
        }
        transaction.mockImplementation(
            (work: (manager: { getRepository: () => typeof repository }) => Promise<unknown>) =>
                work({ getRepository: () => repository })
        )
        const access = {
            assertCanRead: jest.fn().mockResolvedValue({ project }),
            assertCanManage: jest.fn().mockResolvedValue({ project })
        }
        const bindings = {
            resolveCurrentById: jest.fn().mockResolvedValue({ id: 'current' }),
            contains: jest.fn().mockReturnValue(true)
        }
        const published = { getAccessiblePublishedXpert: jest.fn().mockResolvedValue({ id: 'current' }) }
        const module = await Test.createTestingModule({
            providers: [
                ProjectDefaultAssistantService,
                { provide: getRepositoryToken(XpertProject), useValue: repository },
                { provide: XpertProjectAccessService, useValue: access },
                { provide: XpertProjectXpertBindingService, useValue: bindings },
                { provide: PublishedXpertAccessService, useValue: published }
            ]
        }).compile()
        return { project, repository, access, bindings, published, service: module.get(ProjectDefaultAssistantService) }
    }

    it('saves a canonical bound expert under a scoped lock without changing other settings', async () => {
        const f = await fixture()
        await expect(f.service.set('project', 'version')).resolves.toEqual({ assistantId: 'current' })
        expect(f.access.assertCanManage).toHaveBeenCalledWith('project')
        expect(f.published.getAccessiblePublishedXpert).toHaveBeenCalledWith('current')
        expect(f.repository.findOneOrFail).toHaveBeenCalledWith({
            where: { id: 'project', tenantId: 'tenant', organizationId: 'org' },
            lock: { mode: 'pessimistic_write' }
        })
        expect(f.repository.update).toHaveBeenCalledWith(
            { id: 'project', tenantId: 'tenant', organizationId: 'org' },
            { settings: { mode: 'plan', defaultAssistantId: 'current' } }
        )
    })

    it('never grants default-selection rights to an ordinary member or editor', async () => {
        const f = await fixture()
        f.access.assertCanManage.mockRejectedValue(new ForbiddenException('Manager required'))
        await expect(f.service.set('project', 'current')).rejects.toBeInstanceOf(ForbiddenException)
        expect(f.bindings.resolveCurrentById).not.toHaveBeenCalled()
        expect(f.repository.update).not.toHaveBeenCalled()
    })

    it('rejects unbound, unpublished and inaccessible experts without changing the shared entry', async () => {
        const f = await fixture()
        f.bindings.contains.mockReturnValue(false)
        await expect(f.service.set('project', 'foreign')).rejects.toMatchObject({ status: 400 })
        f.bindings.resolveCurrentById.mockResolvedValue(null)
        await expect(f.service.set('project', 'unpublished')).rejects.toMatchObject({ status: 400 })
        f.bindings.resolveCurrentById.mockResolvedValue({ id: 'current' })
        f.published.getAccessiblePublishedXpert.mockRejectedValue(new ForbiddenException('Runtime denied'))
        await expect(f.service.set('project', 'current')).rejects.toBeInstanceOf(ForbiddenException)
        expect(f.repository.update).not.toHaveBeenCalled()
    })

    it('returns the same shared entry to readers and resolves its current published family', async () => {
        const f = await fixture()
        await expect(f.service.get('project')).resolves.toEqual({ assistantId: 'current' })
        await expect(f.service.get('project')).resolves.toEqual({ assistantId: 'current' })
        expect(f.access.assertCanRead).toHaveBeenCalledTimes(2)
        expect(f.bindings.resolveCurrentById).toHaveBeenCalledWith('previous', {
            tenantId: 'tenant',
            organizationId: 'org'
        })
        expect(f.published.getAccessiblePublishedXpert).not.toHaveBeenCalled()
        expect(f.repository.update).not.toHaveBeenCalled()
    })

    it('returns no default after removal or unpublication and never picks the first remaining expert', async () => {
        const f = await fixture()
        f.bindings.contains.mockReturnValue(false)
        await expect(f.service.get('project')).resolves.toEqual({ assistantId: null })
        f.bindings.resolveCurrentById.mockResolvedValue(null)
        await expect(f.service.get('project')).resolves.toEqual({ assistantId: null })
        f.repository.findOneOrFail.mockResolvedValue({ ...f.project, settings: { projectAssistantId: 'legacy' } })
        await expect(f.service.get('project')).resolves.toEqual({ assistantId: null })
        expect(f.repository.update).not.toHaveBeenCalled()
    })
})
