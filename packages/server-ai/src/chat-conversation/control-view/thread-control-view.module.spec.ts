import { MODULE_METADATA } from '@nestjs/common/constants'
import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { TaskControlModule, TaskControlStore } from '@xpert-ai/server-core'
import { ChatConversationModule } from '../conversation.module'
import { ChatConversationThreadService } from '../conversation-thread.service'
import { ThreadRecoveryService } from '../recovery/thread-recovery.service'
import { ExecutionControlModule } from '../../execution-control/execution-control.module'
import { ExecutionControlEvidenceService } from '../../execution-control/execution-control-evidence.service'
import { ThreadControlViewService } from './thread-control-view.service'
import { ReadThreadControlViewHandler } from './read-thread-control-view.handler'
import { ChatConversationThread } from '../conversation-thread.entity'
import { AssertChatConversationAccessQuery } from '../queries/conversation-assert-access.query'
import { GetXpertRecoveryDefinitionQuery } from '../../xpert/queries/get-xpert-recovery-definition.query'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { CopilotCheckpoint } from '../../copilot-checkpoint/copilot-checkpoint.entity'
import { ThreadControlProjection } from './thread-control-projection.entity'
import { threadGraphRevision } from '../thread-graph-revision'

it('registers one public query owner with explicit task/evidence dependencies', async () => {
    const providers: unknown[] = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, ChatConversationModule)
    expect(providers.filter((provider) => provider === ReadThreadControlViewHandler)).toHaveLength(1)
    expect(providers).toContain(ThreadControlViewService)
    expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, ChatConversationModule)).toEqual(
        expect.arrayContaining([TaskControlModule, ExecutionControlModule])
    )
    expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, ExecutionControlModule)).toContain(
        ExecutionControlEvidenceService
    )
    const module = await Test.createTestingModule({
        providers: [
            ThreadControlViewService,
            ReadThreadControlViewHandler,
            TaskControlStore,
            ExecutionControlEvidenceService,
            { provide: DataSource, useValue: {} },
            { provide: QueryBus, useValue: {} },
            { provide: ChatConversationThreadService, useValue: {} },
            { provide: ThreadRecoveryService, useValue: {} }
        ]
    }).compile()
    try {
        expect(module.get(ThreadControlViewService)).toBeInstanceOf(ThreadControlViewService)
    } finally {
        await module.close()
    }
})

describe('ThreadControlViewService.read query optimizations', () => {
    function setup(options: { state: 'running' | 'paused'; rootId?: string; checkpointExists?: boolean }) {
        const graph = { nodes: [], connections: [] }
        const graphRevision = threadGraphRevision(graph)
        const executionId = '00000000-0000-4000-8000-000000000010'
        const taskId = '00000000-0000-4000-8000-000000000020'
        const conversation = {
            id: 'conv-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            xpertId: 'xpert-1'
        } as never
        const threadRow = {
            id: 'thread-row-1',
            threadId: 'thread-1',
            conversationId: 'conv-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            status: options.state === 'paused' ? 'paused' : 'busy',
            runControl:
                options.state === 'paused'
                    ? {
                          executionId,
                          state: 'paused',
                          pauseId: 'pause-1',
                          graphRevision,
                          checkpoint: { threadId: 'thread-1', checkpointNs: '', checkpointId: 'cp-1' }
                      }
                    : { executionId, state: 'running', graphRevision }
        } as ChatConversationThread
        const projection = {
            id: 'proj-1',
            threadId: 'thread-1',
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            revision: '1',
            fingerprint: ''
        }
        const task = {
            id: taskId,
            rootId: options.rootId ?? taskId,
            tenantId: 'tenant-1',
            organizationId: 'org-1',
            threadId: 'thread-1',
            ancestors: options.rootId && options.rootId !== taskId ? [options.rootId, taskId] : [taskId],
            desired: 'running'
        }
        const manager = {
            findOne: jest.fn(async (entity: unknown, _options?: unknown) => {
                if (entity === ChatConversationThread) return { ...threadRow }
                if (entity === XpertAgentExecution) return { id: executionId }
                return null
            }),
            findOneOrFail: jest.fn(),
            findBy: jest.fn(async () => [{ id: task.rootId, desired: 'running' }]),
            findOneBy: jest.fn(async (entity: unknown) => {
                if (entity === ThreadControlProjection) return projection
                throw new Error('Unexpected findOneBy entity')
            }),
            existsBy: jest.fn(async () => options.checkpointExists ?? true),
            create: jest.fn((_entity: unknown, value: object) => value),
            save: jest.fn(async (value: object) => value)
        }
        const database = {
            transaction: jest.fn(async (_isolation: string, work: (m: typeof manager) => unknown) => work(manager))
        } as unknown as DataSource
        const threads = {
            requireByThreadId: jest.fn().mockResolvedValue({ ...threadRow, conversation })
        } as unknown as ChatConversationThreadService
        const queryBus = {
            execute: jest.fn(async (query: object) => {
                if (query instanceof AssertChatConversationAccessQuery) return conversation
                if (query instanceof GetXpertRecoveryDefinitionQuery) return { graph }
                throw new Error(`Unexpected query: ${query.constructor.name}`)
            })
        } as unknown as QueryBus
        const tasks = {
            execution: jest.fn().mockResolvedValue(task),
            desiredForTask: jest.fn().mockResolvedValue('running'),
            desired: jest.fn()
        } as unknown as TaskControlStore
        const evidence = {
            read: jest.fn().mockResolvedValue({
                source: 'platform',
                desired: 'running',
                state: options.state
            })
        } as unknown as ExecutionControlEvidenceService
        const recovery = { describe: jest.fn() } as unknown as ThreadRecoveryService
        const service = new ThreadControlViewService(database, threads, queryBus, tasks, evidence, recovery)
        return { service, conversation, manager, queryBus, tasks }
    }

    it('uses GetXpertRecoveryDefinitionQuery, skips duplicate read auth, and projects XpertAgentExecution to id', async () => {
        const f = setup({ state: 'running' })
        const result = await f.service.read('thread-1', f.conversation)

        expect(result.controlView.state).toBe('running')
        expect(f.queryBus.execute).toHaveBeenCalledTimes(2)
        expect((f.queryBus.execute as jest.Mock).mock.calls[0][0]).toEqual(
            new AssertChatConversationAccessQuery({ id: 'conv-1' }, 'contribute')
        )
        expect((f.queryBus.execute as jest.Mock).mock.calls[1][0]).toEqual(
            new GetXpertRecoveryDefinitionQuery('xpert-1')
        )
        const execFindCall = f.manager.findOne.mock.calls.find(([entity]) => entity === XpertAgentExecution)
        expect(execFindCall?.[1]).toMatchObject({ select: { id: true } })
        expect(f.manager.findOneOrFail).not.toHaveBeenCalled()
        expect(f.tasks.desiredForTask).toHaveBeenCalledTimes(1)
        expect(f.tasks.desired).not.toHaveBeenCalled()
    })

    it('uses existsBy on CopilotCheckpoint when checking paused checkpoint existence', async () => {
        const f = setup({ state: 'paused', checkpointExists: true })
        const result = await f.service.read('thread-1', f.conversation)

        expect(result.controlView.state).toBe('paused')
        expect(result.controlView.actions.canResume).toBe(true)
        expect(f.manager.existsBy).toHaveBeenCalledWith(
            CopilotCheckpoint,
            expect.objectContaining({ thread_id: 'thread-1', checkpoint_id: 'cp-1' })
        )
        const checkpointFindOneBy = f.manager.findOneBy.mock.calls.find(([entity]) => entity === CopilotCheckpoint)
        expect(checkpointFindOneBy).toBeUndefined()
    })
})
