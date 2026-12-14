import { CqrsModule, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineBindingEntity } from '../../pipeline/persistence/pipeline.entity'
import { ResolveProjectDeliveryBindingQuery, ListProjectDeliveryBindingsQuery } from '../index'
import { QueryHandlers } from './index'
import { ResolveProjectDeliveryBindingHandler } from './resolve-project-delivery-binding.handler'
import { ListProjectDeliveryBindingsHandler } from './list-project-delivery-bindings.handler'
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
                title: 'Skill delivery',
                subjectResolverRef: resolverRef,
                executionAuthority: 'platform',
                projectTypes: [{ applicationKey: 'app', projectTypeKey: 'engineering' }]
            }
        })
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                ...QueryHandlers.filter(
                    (handler) =>
                        handler === ResolveProjectDeliveryBindingHandler ||
                        handler === ListProjectDeliveryBindingsHandler
                ),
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
    it('lists minimal compatible choices without exposing configuration or unrelated pipeline definitions', async () => {
        find.mockResolvedValue([
            { id: bindingId, definitionId: 'd1', configuration: { secret: 'private' } },
            { id: 'unrelated', definitionId: 'd2', configuration: {} },
            { id: 'plugin-owned', definitionId: 'd3', configuration: {} },
            { id: 'wrong-project-type', definitionId: 'd4', configuration: {} }
        ])
        const compatible = {
            title: 'Skill delivery',
            subjectResolverRef: resolverRef,
            executionAuthority: 'platform',
            projectTypes: [{ applicationKey: 'app', projectTypeKey: 'engineering' }]
        }
        definition.mockImplementation(async (_entity, where) => ({
            digest: 'a',
            definition:
                where.id === 'd2'
                    ? { ...compatible, subjectResolverRef: 'another-domain' }
                    : where.id === 'd3'
                      ? { ...compatible, executionAuthority: 'plugin' }
                      : where.id === 'd4'
                        ? { ...compatible, projectTypes: [{ applicationKey: 'other', projectTypeKey: 'other' }] }
                        : compatible
        }))
        expect(await select.execute(new ListProjectDeliveryBindingsQuery(context, resolverRef))).toEqual([
            { id: bindingId, title: 'Skill delivery' }
        ])
        expect(assertEdit).toHaveBeenCalledWith(context)
    })
    it('locks Project and rechecks edit access before reading transaction-owned bindings', async () => {
        const transactionFind = jest.fn().mockImplementation(find)
        const manager = { query: jest.fn(), findOneOrFail: jest.fn(), getRepository: jest.fn() }
        manager.getRepository.mockReturnValue({ find: transactionFind, manager: { findOneByOrFail: definition } })
        await select.execute(
            new ResolveProjectDeliveryBindingQuery(context, resolverRef, bindingId, undefined, manager as never)
        )
        expect(manager.findOneOrFail).toHaveBeenCalledWith(expect.any(Function), {
            where: {
                id: context.projectId,
                tenantId: context.actor.tenantId,
                organizationId: context.actor.organizationId
            },
            lock: { mode: 'pessimistic_write' }
        })
        expect(assertEdit).toHaveBeenCalledTimes(2)
        expect(manager.findOneOrFail.mock.invocationCallOrder[0]).toBeLessThan(assertEdit.mock.invocationCallOrder[1])
        expect(assertEdit.mock.invocationCallOrder[1]).toBeLessThan(transactionFind.mock.invocationCallOrder[0])
    })
    it('does not return discovery data after edit access is denied', async () => {
        assertEdit.mockRejectedValue(new Error('forbidden'))
        await expect(select.execute(new ListProjectDeliveryBindingsQuery(context, resolverRef))).rejects.toThrow(
            'forbidden'
        )
        expect(find).not.toHaveBeenCalled()
    })
})
