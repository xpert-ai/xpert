import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'
import { ResolveProjectDeliveryBindingQuery } from '../index'
import { QueryHandlers } from './index'
jest.mock('../../pipeline/runtime/pipeline-command-authority', () => ({ assertPipelineCommandAuthority: jest.fn() }))
jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))

const context = {
    actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
    projectId: randomUUID()
}
const resolverRef = 'skill_engineering.delivery-subject@1'
const bindingId = randomUUID()

describe('authorized delivery binding query', () => {
    const assertEdit = jest.fn(),
        find = jest.fn(),
        definition = jest.fn()
    let select: QueryBus, module: TestingModule
    beforeEach(async () => {
        jest.resetAllMocks()
        assertEdit.mockResolvedValue({ role: 'editor', applicationKey: 'app', projectTypeKey: 'engineering' })
        find.mockResolvedValue([{ id: bindingId, definitionId: 'd1', configuration: {} }])
        definition.mockResolvedValue({
            digest: 'same',
            definition: {
                subjectResolverRef: resolverRef,
                executionAuthority: 'platform',
                projectTypes: [{ applicationKey: 'app', projectTypeKey: 'engineering' }]
            }
        })
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ...QueryHandlers,
                { provide: ProjectAccessRuntimeService, useValue: { assertEdit } },
                {
                    provide: getRepositoryToken(ProjectPipelineBindingEntity),
                    useValue: { find, manager: { findOneByOrFail: definition } }
                }
            ]
        }).compile()
        await module.init()
        select = module.get(QueryBus)
    })
    afterEach(async () => {
        await module?.close()
    })
    it('allows an authorized project editor to use equivalent existing configurations without a global manage grant', async () => {
        find.mockResolvedValue([
            { id: bindingId, definitionId: 'd1', configuration: {} },
            { id: randomUUID(), definitionId: 'd1', configuration: {} }
        ])
        expect(await select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef))).toEqual({
            id: bindingId,
            templateRef: undefined
        })
        expect(assertEdit).toHaveBeenCalledWith(context)
        expect(find.mock.calls[0][0].where).toEqual({
            tenantId: context.actor.tenantId,
            organizationId: context.actor.organizationId,
            projectId: context.projectId
        })
    })
    it('prefers an explicitly declared Assistant template while preserving explicit historical binding selection', async () => {
        const preferred = 'skill_engineering.assistant-delivery@1.0.0'
        const assistantId = randomUUID()
        find.mockResolvedValue([
            { id: bindingId, definitionId: 'd1', configuration: { templateRef: 'skill_engineering.delivery@1.0.0' } },
            { id: assistantId, definitionId: 'd2', configuration: { templateRef: preferred } }
        ])
        expect(
            await select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef, undefined, preferred))
        ).toEqual({ id: assistantId, templateRef: preferred })
        find.mockResolvedValue([
            { id: bindingId, definitionId: 'd1', configuration: { templateRef: 'skill_engineering.delivery@1.0.0' } }
        ])
        expect(
            (await select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef, bindingId, preferred)))
                .id
        ).toBe(bindingId)
    })
    it('requires an explicit choice for non-equivalent configurations and rejects an absent binding', async () => {
        find.mockResolvedValue([
            { id: bindingId, definitionId: 'd1', configuration: {} },
            { id: randomUUID(), definitionId: 'd2', configuration: { limits: { concurrency: 2 } } }
        ])
        await expect(
            select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef))
        ).rejects.toMatchObject({ response: { code: 'project_delivery_binding_ambiguous' } })
        find.mockResolvedValue([])
        await expect(
            select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef))
        ).rejects.toMatchObject({ response: { code: 'project_delivery_binding_required' } })
    })
    it('does not inspect bindings after project edit authorization is denied', async () => {
        assertEdit.mockRejectedValue(new Error('forbidden'))
        await expect(select.execute(new ResolveProjectDeliveryBindingQuery(context, resolverRef))).rejects.toThrow(
            'forbidden'
        )
        expect(find).not.toHaveBeenCalled()
    })
})
