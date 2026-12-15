import { AuthorizationModule } from '@xpert-ai/server-core'
import { ProjectPolicy } from '../../../authorization/project.policy'
import { CommandBus, CqrsModule } from '@nestjs/cqrs'
import { ResolveProjectTaskExecutionHandler } from './resolve-project-task-execution.handler'
import { ResolveProjectTaskExecutionCommand } from '../index'
import { randomUUID } from 'node:crypto'
import { AgentInvocationEntity, AgentRuntimeBindingEntity } from '../../../agent-invocation/invocation.entity'
import { ProjectPipelineTaskLinkEntity } from '../../pipeline/persistence/pipeline.entity'
import { ProjectPipelineProjectionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { ProjectTaskProjectionService } from '../../services/task-projection/project-task-projection.service'
import { ProjectTaskGraphService, projectTaskIdentity } from '../../services/project-task-graph.service'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { ProjectTaskProviderRegistry } from '@xpert-ai/plugin-sdk'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { XpertProjectTaskExecution } from '../../entities/project-task-execution.entity'
import { ChatConversation } from '../../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ExecutionReaderService } from '../../../agent-invocation/execution-view/execution-reader.service'
import type { AgentInvocation } from '@xpert-ai/plugin-sdk'
import type { XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { ProjectTasksRuntimeService } from '../../runtime/project-tasks-runtime.service'

const context = { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'user' } }
const modules: Array<{ close(): Promise<void> }> = []
afterEach(async () => {
    await Promise.all(modules.splice(0).map((module) => module.close()))
})
async function fixture() {
    const manager = {
        findOneBy: jest.fn(),
        existsBy: jest.fn(),
        getRepository: () => ({ findOneBy: (where: unknown) => manager.findOneBy(AgentRuntimeBindingEntity, where) })
    }
    const access = { listReadable: jest.fn().mockResolvedValue([{ id: 'project' }]), assertEdit: jest.fn() }
    const providers = { list: jest.fn().mockReturnValue([]) }
    const module = await Test.createTestingModule({
        imports: [CqrsModule, AuthorizationModule.forRoot([ProjectPolicy])],
        providers: [
            ResolveProjectTaskExecutionHandler,
            ProjectTasksRuntimeService,
            ExecutionReaderService,
            {
                provide: getRepositoryToken(AgentInvocationEntity),
                useValue: {
                    manager,
                    findOneBy: (where: unknown) => manager.findOneBy(AgentInvocationEntity, where)
                }
            },
            {
                provide: getRepositoryToken(XpertProjectTaskExecution),
                useValue: { manager, findOneBy: (where) => manager.findOneBy(XpertProjectTaskExecution, where) }
            },
            { provide: ProjectPipelineProjectionProviderRegistry, useValue: { listForActor: () => [] } },
            ProjectTaskGraphService,
            { provide: ProjectTaskProjectionService, useValue: { diagnostics: async () => [], request: jest.fn() } },
            { provide: getRepositoryToken(XpertProjectTask), useValue: { manager } },
            { provide: ProjectAccessRuntimeService, useValue: access },
            { provide: ProjectTaskProviderRegistry, useValue: providers }
        ]
    }).compile()
    modules.push(module)
    await module.init()
    const commands = module.get(CommandBus)
    return {
        service: module.get(ProjectTaskGraphService),
        runtime: module.get(ProjectTasksRuntimeService),
        reader: module.get(ExecutionReaderService),
        manager,
        access,
        providers,
        commands,
        resolve: (context: ResolveProjectTaskExecutionCommand['context'], taskExecutionId: string) =>
            commands.execute(
                new ResolveProjectTaskExecutionCommand(context, { kind: 'task_execution', taskExecutionId })
            )
    }
}

describe('project task execution identity and navigation', () => {
    it('keeps stable task identities on replay and isolates providers and projects', () => {
        expect(projectTaskIdentity('p', 'bid', 'step')).toBe(projectTaskIdentity('p', 'bid', 'step'))
        expect(
            new Set(
                ['p', 'other'].flatMap((project) =>
                    ['bid', 'other'].map((provider) => projectTaskIdentity(project, provider, 'step'))
                )
            ).size
        ).toBe(4)
    })
    it('requires project membership before reading provider or execution data', async () => {
        const f = await fixture()
        f.access.listReadable.mockResolvedValue([])
        await expect(f.service.graph(context)).rejects.toThrow()
        await expect(f.resolve(context, 'attempt')).rejects.toThrow()
        expect(f.providers.list).not.toHaveBeenCalled()
        expect(f.manager.findOneBy).not.toHaveBeenCalled()
    })
    it('opens an owned Pipeline Invocation through its exact task link without inventing a conversation', async () => {
        const f = await fixture(),
            id = randomUUID(),
            operationId = randomUUID()
        const c = { projectId: id, actor: { tenantId: id, organizationId: id, userId: id } }
        const attempt = { id, invocationId: id, taskId: id, sourceKey: operationId }
        const invocation = {
            id,
            scope: {
                tenantId: id,
                organizationId: id,
                userId: id,
                projectId: id,
                workspaceId: id,
                callerType: 'project_pipeline',
                callerAgentKey: 'pipeline_node',
                parentExecutionId: `pipeline-operation:${operationId}`,
                pipelineOrigin: {
                    instanceId: id,
                    runId: id,
                    roundId: id,
                    nodeInstanceId: id,
                    operationId,
                    generation: 1,
                    inputDigest: 'a'.repeat(64)
                }
            },
            request: { callId: operationId, target: { bindingId: id } }
        }
        f.manager.findOneBy.mockImplementation(async (entity) =>
            entity === XpertProjectTaskExecution
                ? attempt
                : entity === AgentInvocationEntity
                  ? { invocation }
                  : entity === AgentRuntimeBindingEntity
                    ? { workspaceIds: [id] }
                    : null
        )
        f.manager.existsBy.mockImplementation(
            async (entity, where) =>
                entity === ProjectPipelineTaskLinkEntity && where.nodeInstanceId === id && where.taskId === id
        )
        expect(await f.resolve(c, id)).toEqual({
            kind: 'runtime_invocation',
            projectId: id,
            taskId: id,
            taskExecutionId: id,
            invocationId: id,
            codingInvocationId: undefined
        })
        expect(f.manager.findOneBy.mock.calls.some(([entity]) => entity === ChatConversation)).toBe(false)
        expect(
            await f.commands.execute(
                new ResolveProjectTaskExecutionCommand(c, {
                    kind: 'invocation',
                    invocationId: id
                })
            )
        ).toMatchObject({ kind: 'runtime_invocation', taskExecutionId: id, invocationId: id })
        f.manager.existsBy.mockResolvedValue(false)
        await expect(f.resolve(c, id)).rejects.toThrow()
        f.manager.existsBy.mockResolvedValue(true)
        invocation.scope.userId = randomUUID()
        await expect(f.resolve(c, id)).rejects.toThrow()
    })
    it('resolves nested expert attempts through the real root message rather than the latest conversation', async () => {
        const f = await fixture()
        f.manager.findOneBy.mockImplementation(async (entity, where) => {
            if (entity === XpertProjectTaskExecution)
                return { id: 'attempt-2', taskId: 'task', conversationId: 'conversation', agentExecutionId: 'figure-2' }
            if (entity === ChatConversation)
                return { id: 'conversation', threadId: 'thread', xpertId: 'primary-assistant' }
            if (entity === XpertAgentExecution)
                return where.id === 'figure-2'
                    ? { id: 'figure-2', parentId: 'writer-2' }
                    : where.id === 'writer-2'
                      ? { id: 'writer-2', parentId: 'root-2' }
                      : { id: 'root-2' }
            return null
        })
        f.manager.existsBy.mockImplementation(async (_entity, where) => where.executionId === 'root-2')
        expect(await f.resolve(context, 'attempt-2')).toMatchObject({
            taskExecutionId: 'attempt-2',
            conversationId: 'conversation',
            agentExecutionId: 'figure-2',
            xpertId: 'primary-assistant'
        })
        expect(f.manager.findOneBy).toHaveBeenCalledWith(
            ChatConversation,
            expect.objectContaining({ projectId: 'project', tenantId: 'tenant', organizationId: 'org' })
        )
        f.manager.existsBy.mockResolvedValue(false)
        await expect(f.resolve(context, 'attempt-2')).rejects.toThrow()
    })
    it('rejects records whose conversation belongs to a different project', async () => {
        const f = await fixture()
        f.manager.findOneBy.mockImplementation(async (entity) =>
            entity === XpertProjectTaskExecution
                ? { id: 'attempt', conversationId: 'foreign', agentExecutionId: 'foreign-run' }
                : null
        )
        await expect(f.resolve(context, 'attempt')).rejects.toThrow()
        expect(f.manager.existsBy).not.toHaveBeenCalled()
    })
    it('opens the recorded conversation branch instead of its current default thread', async () => {
        const f = await fixture()
        f.manager.findOneBy.mockImplementation(async (entity) => {
            if (entity === XpertProjectTaskExecution)
                return {
                    id: 'attempt',
                    taskId: 'task',
                    conversationId: 'conversation',
                    threadId: 'branch',
                    agentExecutionId: 'expert'
                }
            if (entity === ChatConversation)
                return { id: 'conversation', threadId: 'main', xpertId: 'primary-assistant' }
            if (entity === ChatConversationThread) return { threadId: 'branch', conversationId: 'conversation' }
            if (entity === XpertAgentExecution) return { id: 'expert' }
            return null
        })
        f.manager.existsBy.mockResolvedValue(true)
        expect(await f.resolve(context, 'attempt')).toMatchObject({
            threadId: 'branch',
            agentExecutionId: 'expert'
        })
        f.manager.findOneBy.mockImplementation(async (entity) => {
            if (entity === XpertProjectTaskExecution)
                return {
                    id: 'attempt',
                    conversationId: 'conversation',
                    threadId: 'foreign',
                    agentExecutionId: 'expert'
                }
            if (entity === ChatConversation)
                return { id: 'conversation', threadId: 'main', xpertId: 'primary-assistant' }
            if (entity === ChatConversationThread) return { threadId: 'foreign', conversationId: 'other-conversation' }
            return null
        })
        await expect(f.resolve(context, 'attempt')).rejects.toThrow()
    })
})

async function delegatedFixture() {
    const f = await fixture()
    const invocation: AgentInvocation = {
        id: randomUUID(),
        revision: 1,
        status: 'succeeded',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        scope: {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user',
            workspaceId: 'workspace',
            projectId: 'project',
            conversationId: 'developer-conversation',
            callerXpertId: 'developer',
            callerAgentKey: 'main',
            parentExecutionId: 'parent'
        },
        request: {
            callId: 'call',
            target: { bindingId: 'binding', provider: 'fixture', reference: 'test', revision: '1', configuration: {} },
            input: { prompt: 'test' },
            dispatch: { projectTask: { projectId: 'project', projectTaskId: 'task', taskExecutionId: 'attempt' } }
        }
    }
    const attempt = {
        id: 'attempt',
        taskId: 'task',
        invocationId: invocation.id,
        conversationId: 'developer-conversation',
        agentExecutionId: 'parent'
    }
    const rows = { attempt: true, owned: true, binding: true }
    f.manager.findOneBy.mockImplementation(async (entity, where) => {
        if (entity === XpertProjectTaskExecution) return rows.attempt ? attempt : null
        if (entity === AgentInvocationEntity) return rows.owned ? { invocation } : null
        if (entity === AgentRuntimeBindingEntity) return rows.binding ? { workspaceIds: ['workspace'] } : null
        if (entity === ChatConversation)
            return { id: 'developer-conversation', threadId: 'thread', xpertId: 'developer' }
        if (entity === XpertAgentExecution) return { id: where.id }
        return null
    })
    f.manager.existsBy.mockResolvedValue(true)
    const host: XpertResolvedViewHostContext = {
        hostType: 'project',
        hostId: 'project',
        userId: 'user',
        tenantId: 'tenant',
        organizationId: 'org',
        slots: []
    }
    const origin: XpertResolvedViewHostContext = {
        ...host,
        hostType: 'agent',
        hostId: 'developer',
        runtimeScope: {
            projectId: 'project',
            conversationId: 'developer-conversation',
            dataScopeKey: 'project',
            workspaceFiles: { catalog: 'projects', scopeId: 'project', projectId: 'project' }
        }
    }
    const coordinator: XpertResolvedViewHostContext = {
        ...origin,
        hostId: 'coordinator',
        runtimeScope: { ...origin.runtimeScope!, conversationId: 'coordinator-conversation' }
    }
    const byInvocation = () =>
        f.commands.execute(
            new ResolveProjectTaskExecutionCommand(context, {
                kind: 'invocation',
                invocationId: invocation.id
            })
        )
    return { ...f, invocation, attempt, rows, host, origin, coordinator, byInvocation }
}

describe('shared Project execution access through the real Command handler', () => {
    it('resolves the same reference from an attempt or invocation and reads it from every authorized host', async () => {
        const f = await delegatedFixture()
        const target = await f.resolve(context, 'attempt')
        expect(await f.runtime.resolveExecution(context, 'attempt')).toEqual(target)
        expect(await f.byInvocation()).toEqual(target)
        for (const host of [f.host, f.origin, f.coordinator])
            expect(await f.reader.read(host, f.invocation.id)).toBe(f.invocation)
        expect(f.manager.findOneBy).toHaveBeenCalledWith(XpertProjectTaskExecution, {
            projectId: 'project',
            tenantId: 'tenant',
            organizationId: 'org',
            invocationId: f.invocation.id
        })
        expect(f.manager.findOneBy).toHaveBeenCalledWith(AgentInvocationEntity, {
            id: f.invocation.id,
            tenantId: 'tenant',
            organizationId: 'org',
            ownerId: 'user'
        })
    })

    it('reads a live invocation without inventing an Assistant target before its parent message exists', async () => {
        const f = await delegatedFixture()
        f.manager.existsBy.mockResolvedValue(false)
        const reference = await f.byInvocation()
        expect(reference).toEqual({
            kind: 'runtime_invocation',
            projectId: 'project',
            taskId: 'task',
            taskExecutionId: 'attempt',
            invocationId: f.invocation.id,
            codingInvocationId: undefined
        })
        expect(await f.runtime.resolveExecution(context, 'attempt')).toEqual(reference)
        for (const host of [f.host, f.origin, f.coordinator])
            expect(await f.reader.read(host, f.invocation.id)).toBe(f.invocation)
        f.rows.owned = false
        await expect(f.byInvocation()).rejects.toThrow()
    })

    it('rechecks current Project access even in the original Assistant conversation after navigation', async () => {
        const f = await delegatedFixture()
        await f.resolve(context, 'attempt')
        f.access.listReadable.mockResolvedValue([])
        f.manager.findOneBy.mockClear()
        await expect(f.byInvocation()).rejects.toThrow()
        expect(f.manager.findOneBy).not.toHaveBeenCalled()
        for (const host of [f.host, f.origin, f.coordinator])
            await expect(f.reader.read(host, f.invocation.id)).rejects.toThrow()
    })

    it.each(['projectId', 'projectTaskId', 'taskExecutionId'] as const)(
        'rejects a mismatched %s without falling back to the parent Assistant execution',
        async (field) => {
            const f = await delegatedFixture()
            f.invocation.request.dispatch!.projectTask![field] = 'foreign'
            await expect(f.resolve(context, 'attempt')).rejects.toThrow()
            await expect(f.byInvocation()).rejects.toThrow()
            await expect(f.reader.read(f.origin, f.invocation.id)).rejects.toThrow()
        }
    )

    it.each(['projectId', 'tenantId', 'organizationId', 'userId', 'conversationId'] as const)(
        'rejects invocation scope drift in %s from both entry points',
        async (field) => {
            const f = await delegatedFixture()
            f.invocation.scope[field] = 'foreign'
            await expect(f.resolve(context, 'attempt')).rejects.toThrow()
            await expect(f.byInvocation()).rejects.toThrow()
        }
    )

    it('denies missing or unowned invocation associations instead of exposing another execution', async () => {
        const f = await delegatedFixture()
        f.rows.owned = false
        await expect(f.resolve(context, 'attempt')).rejects.toThrow()
        await expect(f.byInvocation()).rejects.toThrow()
        f.rows.owned = true
        f.rows.attempt = false
        await expect(f.byInvocation()).rejects.toThrow()
        await expect(f.reader.read(f.coordinator, f.invocation.id)).rejects.toThrow()
    })

    it('retains private direct-call scope and binding revocation without granting Project-wide access', async () => {
        const f = await delegatedFixture()
        delete f.invocation.request.dispatch
        expect(await f.reader.read(f.origin, f.invocation.id)).toBe(f.invocation)
        await expect(f.reader.read(f.coordinator, f.invocation.id)).rejects.toThrow()
        await expect(f.byInvocation()).rejects.toThrow()
        f.rows.binding = false
        await expect(f.reader.read(f.origin, f.invocation.id)).rejects.toThrow()
    })
})
