import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { DataSource, IsNull } from 'typeorm'
import { ProjectPipelineWorkbenchHandler, ProjectPipelineWorkbenchQuery } from './pipeline-workbench-navigation.query'
import { ProjectPipelineWorkspaceService } from './pipeline-workspace.service'
import { XpertProjectTypeService } from '../../services/project-type.service'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { XpertProjectXpertBindingService } from '../../services/project-xpert-binding.service'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineNodeEntity
} from '../persistence/pipeline.entity'

const bound: string = randomUUID()
const context = { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'human' } }
const focus = { pipelineInstanceId: 'instance', pipelineRoundId: 'round', pipelineNodeId: 'node' }
async function fixture() {
    const access = { assertCanRead: jest.fn(), assertCanUseXpert: jest.fn() }
    const projectEntry = jest.fn().mockResolvedValue({ kind: 'project' })
    const hasNodeWorkbench = jest.fn().mockResolvedValue(false)
    const subjectEntry = jest.fn().mockResolvedValue({ kind: 'project' })
    const resolve = jest.fn(async (id: string) => ({ id, name: 'Assistant' }))
    const binding = {
        templateRef: 'neutral@1',
        roleBindings: {},
        parameters: {},
        executorBindings: {
            worker: { kind: 'assistant', roleKey: 'worker', selectionKey: bound, appointmentId: randomUUID() }
        }
    }
    const rows = new Map<unknown, unknown>([
        [ProjectPipelineInstanceEntity, { id: 'instance', authority: 'platform' }],
        [ProjectPipelineRoundEntity, { id: 'round', runId: 'run' }],
        [ProjectPipelineRunEntity, { id: 'run', bindingSnapshot: binding }],
        [ProjectPipelineNodeEntity, { id: 'node' }]
    ])
    const read = jest.fn(async (entity: unknown) => rows.get(entity))
    const project = jest.fn(async () => ({ xperts: [{ id: bound }] }))
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineWorkbenchHandler,
            {
                provide: DataSource,
                useValue: { manager: { findOneBy: read }, getRepository: () => ({ findOne: project }) }
            },
            { provide: XpertProjectTypeService, useValue: { entryForProject: projectEntry } },
            { provide: ProjectPipelineWorkspaceService, useValue: { entry: subjectEntry, hasNodeWorkbench } },
            { provide: XpertProjectAccessService, useValue: access },
            { provide: XpertProjectXpertBindingService, useValue: { resolveCurrentById: resolve } }
        ]
    }).compile()
    return {
        handler: module.get(ProjectPipelineWorkbenchHandler),
        access,
        resolve,
        rows,
        read,
        project,
        binding,
        projectEntry,
        hasNodeWorkbench,
        subjectEntry
    }
}

it('resolves only the selected run bindings and exact Project/round/node, independently of the Assistant catalog', async () => {
    const f = await fixture()
    const result = await f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))
    expect(result).toEqual({
        projectId: 'project',
        organizationId: 'org',
        assistant: { id: bound, name: 'Assistant' },
        view: { viewKey: 'platform.project-tasks__timeline', parameters: { initialTab: 'pipeline', ...focus } }
    })
    const scope = { projectId: 'project', tenantId: 'tenant', organizationId: 'org' }
    expect(f.read).toHaveBeenCalledWith(ProjectPipelineRunEntity, { ...scope, id: 'run', instanceId: 'instance' })
    expect(f.read).toHaveBeenCalledWith(ProjectPipelineNodeEntity, { ...scope, id: 'node', roundId: 'round' })
    expect(f.resolve).toHaveBeenCalledWith(bound, context.actor)
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', bound)
    expect(f.project).not.toHaveBeenCalled()
})

it.each([
    ProjectPipelineInstanceEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineNodeEntity
])('rejects missing or foreign %p before resolving an Assistant', async (entity) => {
    const f = await fixture()
    f.rows.set(entity, null)
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow()
    expect(f.resolve).not.toHaveBeenCalled()
})

it('opens a completed round without looking up an arbitrary node, while still requiring the scoped run', async () => {
    const f = await fixture()
    const roundFocus = { pipelineInstanceId: focus.pipelineInstanceId, pipelineRoundId: focus.pipelineRoundId }
    f.rows.delete(ProjectPipelineNodeEntity)
    expect((await f.handler.execute(new ProjectPipelineWorkbenchQuery(context, roundFocus))).view.parameters).toEqual({
        initialTab: 'pipeline',
        ...roundFocus
    })
    expect(f.read.mock.calls.some(([entity]) => entity === ProjectPipelineNodeEntity)).toBe(false)
    f.rows.delete(ProjectPipelineRunEntity)
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, roundFocus))).rejects.toThrow()
})

async function withOrigin() {
    const f = await fixture()
    const id = randomUUID()
    f.rows.set(ProjectPipelineRunEntity, {
        id: 'run',
        bindingSnapshot: f.binding,
        origin: {
            userId: randomUUID(),
            callback: { kind: 'user', version: 1, projectId: randomUUID() },
            assistant: {
                xpertId: id,
                agentKey: 'entry',
                conversationId: randomUUID(),
                threadId: randomUUID(),
                executionId: randomUUID(),
                startedAt: new Date().toISOString()
            }
        }
    })
    Object.assign(f.binding.executorBindings, {
        verifier: { kind: 'assistant', roleKey: 'verifier', selectionKey: randomUUID(), appointmentId: randomUUID() }
    })
    return { f, id }
}

it('preserves the exact failed node on the initiating host when there is no dedicated node entry', async () => {
    const { f, id } = await withOrigin()
    const query = new ProjectPipelineWorkbenchQuery(context, focus)
    await expect(f.handler.execute(query)).resolves.toMatchObject({
        assistant: { id },
        view: { parameters: { initialTab: 'pipeline', ...focus } }
    })
    expect(f.hasNodeWorkbench).toHaveBeenCalledWith(
        context,
        f.rows.get(ProjectPipelineRunEntity),
        f.rows.get(ProjectPipelineRoundEntity)
    )
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', id)
    f.resolve.mockResolvedValueOnce(null)
    await expect(f.handler.execute(query)).rejects.toThrow()
    f.access.assertCanUseXpert.mockRejectedValueOnce(Error('revoked'))
    await expect(f.handler.execute(query)).rejects.toThrow('revoked')
    expect(f.subjectEntry).not.toHaveBeenCalled()
    f.rows.delete(ProjectPipelineNodeEntity)
    await expect(f.handler.execute(query)).rejects.toThrow()
    expect(f.hasNodeWorkbench).toHaveBeenCalledTimes(3)
})

it('respects the declared node host and never substitutes the origin when subject resolution fails', async () => {
    const { f, id } = await withOrigin()
    const query = new ProjectPipelineWorkbenchQuery(context, focus)
    f.hasNodeWorkbench.mockResolvedValue(true)
    f.subjectEntry.mockResolvedValueOnce({ kind: 'assistant', xpertId: 'dedicated' })
    await expect(f.handler.execute(query)).resolves.toMatchObject({ assistant: { id: 'dedicated' } })
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'dedicated')
    f.subjectEntry.mockRejectedValueOnce(Error('not allowed'))
    await expect(f.handler.execute(query)).rejects.toThrow('not allowed')
    f.hasNodeWorkbench.mockRejectedValueOnce(Error('missing adapter'))
    await expect(f.handler.execute(query)).rejects.toThrow('missing adapter')
    expect(f.resolve).not.toHaveBeenCalledWith(id, context.actor)
})

it('uses the trusted initiating Assistant for a round event without requiring a domain node entry resolver', async () => {
    const { f, id } = await withOrigin()
    const roundFocus = { pipelineInstanceId: focus.pipelineInstanceId, pipelineRoundId: focus.pipelineRoundId }
    expect((await f.handler.execute(new ProjectPipelineWorkbenchQuery(context, roundFocus))).assistant.id).toBe(id)
    expect(f.subjectEntry).not.toHaveBeenCalled()
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', id)
    f.resolve.mockResolvedValueOnce(null)
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, roundFocus))).rejects.toThrow()
})

it('does not guess between multiple Assistants, including when one has no current published binding', async () => {
    const f = await fixture()
    Object.assign(f.binding.executorBindings, {
        reviewer: { kind: 'assistant', roleKey: 'reviewer', selectionKey: randomUUID(), appointmentId: randomUUID() }
    })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow()
    expect(f.access.assertCanUseXpert).not.toHaveBeenCalled()
    f.resolve.mockResolvedValueOnce(null)
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow()
})

it('normalizes published aliases before checking uniqueness and current Project assignment', async () => {
    const f = await fixture()
    Object.assign(f.binding.executorBindings, {
        reviewer: { kind: 'assistant', roleKey: 'reviewer', selectionKey: randomUUID(), appointmentId: randomUUID() }
    })
    f.resolve.mockResolvedValue({ id: 'canonical', name: 'Assistant' })
    expect((await f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).assistant.id).toBe('canonical')
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'canonical')
})

it('opens a multi-Assistant notification on the authorized subject host at the exact pending node', async () => {
    const f = await fixture()
    Object.assign(f.binding.executorBindings, {
        reviewer: { kind: 'assistant', roleKey: 'reviewer', selectionKey: randomUUID(), appointmentId: randomUUID() }
    })
    f.subjectEntry.mockResolvedValue({ kind: 'assistant', xpertId: 'coordinator' })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).resolves.toMatchObject({
        assistant: { id: 'coordinator' },
        view: { viewKey: 'platform.project-tasks__timeline', parameters: { initialTab: 'pipeline', ...focus } }
    })
    expect(f.subjectEntry).toHaveBeenCalledWith(context, {
        instanceId: 'instance',
        roundId: 'round',
        pipelineNodeId: 'node'
    })
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'coordinator')
    f.access.assertCanUseXpert.mockRejectedValueOnce(Error('binding revoked'))
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow(
        'binding revoked'
    )
})

it('keeps an unfocused multi-Assistant project ambiguous', async () => {
    const f = await fixture()
    f.project.mockResolvedValue({ xperts: [{ id: 'first' }, { id: 'second' }] })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, {}))).rejects.toThrow()
    expect(f.subjectEntry).not.toHaveBeenCalled()
})

it('preserves tenant scope and uses a unique Project binding for an unfocused entry', async () => {
    const f = await fixture()
    const tenantContext = { ...context, actor: { ...context.actor, organizationId: null } }
    expect((await f.handler.execute(new ProjectPipelineWorkbenchQuery(tenantContext, {}))).organizationId).toBeNull()
    expect(f.project).toHaveBeenCalledWith({
        where: { id: 'project', tenantId: 'tenant', organizationId: IsNull() },
        relations: ['xperts']
    })
    expect(f.resolve).toHaveBeenCalledWith(bound, tenantContext.actor)
})

it('keeps Project authorization ahead of resource reads and rechecks Assistant use permission', async () => {
    const f = await fixture()
    f.access.assertCanRead.mockRejectedValueOnce(Error('revoked'))
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow('revoked')
    expect(f.read).not.toHaveBeenCalled()
    f.access.assertCanUseXpert.mockRejectedValueOnce(Error('binding revoked'))
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow(
        'binding revoked'
    )
})

it('requires a registered application Assistant for provider runs and preserves the originating focus', async () => {
    const f = await fixture()
    f.rows.set(ProjectPipelineInstanceEntity, { id: 'instance', authority: 'provider' })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow()
    f.projectEntry.mockResolvedValue({ kind: 'assistant', xpertId: 'case-owner' })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).resolves.toMatchObject({
        assistant: { id: 'case-owner' },
        view: { parameters: { initialTab: 'pipeline', ...focus } }
    })
    expect(f.projectEntry).toHaveBeenCalledWith('project')
    expect(f.access.assertCanUseXpert).toHaveBeenCalledWith('project', 'case-owner')
    f.rows.set(ProjectPipelineInstanceEntity, { id: 'instance', authority: 'platform' })
    f.rows.set(ProjectPipelineRunEntity, { id: 'run', bindingSnapshot: { ...f.binding, executorBindings: {} } })
    await expect(f.handler.execute(new ProjectPipelineWorkbenchQuery(context, focus))).rejects.toThrow()
    expect(f.project).not.toHaveBeenCalled()
})
