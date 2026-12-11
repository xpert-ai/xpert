jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))
jest.mock('../../entities/project.entity', () => ({ XpertProject: class {} }))
jest.mock('../../pipeline/persistence/pipeline.entity', () => ({ ProjectPipelineBindingEntity: class {} }))
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { In, IsNull } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { PipelineTemplateProjectsHandler } from './pipeline-template-projects.handler'
import { PipelineTemplateProjectsQuery } from '../pipeline-template-projects.query'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { XpertProject } from '../../entities/project.entity'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'

it('restricts project usage and Assistant choices to current membership, with explicit tenant scope', async () => {
    const actor = { tenantId: randomUUID(), userId: randomUUID() }
    const projectId = randomUUID(),
        assistantId = randomUUID()
    const reference = {
        kind: 'pipeline_template',
        bindingId: randomUUID(),
        version: '1',
        digest: 'a'.repeat(64),
        key: 'delivery',
        contentDigest: 'b'.repeat(64)
    }
    const access = {
        listReadable: jest
            .fn()
            .mockResolvedValue([{ projectId, name: 'Visible', canManage: false, assistantIds: [assistantId] }])
    }
    const projects = {
        find: jest.fn().mockResolvedValue([
            {
                id: projectId,
                xperts: [
                    { id: assistantId, name: 'Allowed' },
                    { id: randomUUID(), name: 'Hidden' }
                ]
            }
        ])
    }
    const bindings = {
        find: jest.fn().mockResolvedValue([
            { id: 'visible-binding', projectId, configuration: { parameters: { pipelineTemplate: reference } } },
            { id: 'native', projectId, configuration: {} }
        ])
    }
    const module = await Test.createTestingModule({
        providers: [
            PipelineTemplateProjectsHandler,
            { provide: ProjectAccessRuntimeService, useValue: access },
            { provide: getRepositoryToken(XpertProject), useValue: projects },
            { provide: getRepositoryToken(ProjectPipelineBindingEntity), useValue: bindings }
        ]
    }).compile()
    try {
        const handler = module.get(PipelineTemplateProjectsHandler)
        const result = await handler.execute(new PipelineTemplateProjectsQuery(actor))
        expect(access.listReadable).toHaveBeenCalledWith({ actor })
        expect(bindings.find).toHaveBeenCalledWith({
            where: { tenantId: actor.tenantId, organizationId: IsNull(), projectId: In([projectId]) }
        })
        expect(projects.find).toHaveBeenCalledWith({
            where: { id: In([projectId]), tenantId: actor.tenantId },
            relations: ['xperts']
        })
        expect(result.projects[0].assistants).toEqual([{ id: assistantId, name: 'Allowed' }])
        expect(result.usages).toEqual([{ projectId, bindingId: 'visible-binding', reference }])
        access.listReadable.mockResolvedValue([])
        projects.find.mockClear()
        bindings.find.mockClear()
        expect(await handler.execute(new PipelineTemplateProjectsQuery(actor))).toEqual({ projects: [], usages: [] })
        expect(bindings.find).not.toHaveBeenCalled()
        expect(projects.find).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})
