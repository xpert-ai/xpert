import { testWriter } from './testing/process-owner.fixture'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { DataSource } from 'typeorm'
import { firstValueFrom, of } from 'rxjs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'
import { ThreadRunControlService } from './thread-run-control.service'
import { ChatConversation } from './conversation.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { FollowUpThreadBusy } from '../agent-event/follow-up-timer.constants'

describe('Pipeline background events share root admission', () => {
    afterEach(() => jest.restoreAllMocks())
    function fixture() {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const conversation = new ChatConversation({
            id: 'conversation',
            threadId: 'thread',
            createdById: 'user',
            tenantId: 'tenant'
        })
        const thread = new ChatConversationThread({ threadId: 'thread', status: 'idle' })
        const execution = { existing: null as XpertAgentExecution | null }
        const builder = {
            insert: () => builder,
            values: () => builder,
            orIgnore: () => builder,
            returning: () => builder,
            updateEntity: () => builder,
            execute: jest.fn(async () => ({ raw: [{ id: 'event' }] }))
        }
        const repo = { createQueryBuilder: () => builder, findOne: async () => thread }
        const manager = {
            getRepository: (entity: object) =>
                entity === XpertAgentExecution
                    ? { findOneBy: async () => execution.existing, createQueryBuilder: () => builder }
                    : entity === ChatConversation
                      ? { findOne: async () => conversation }
                      : repo,
            save: jest.fn(async () => undefined)
        }
        const db = Object.assign(Object.create(DataSource.prototype) as DataSource, {
            getRepository: () => ({ findOneBy: async () => conversation }),
            transaction: async (work: (value: typeof manager) => Promise<unknown>) => work(manager)
        })
        const control = Object.assign(Object.create(ThreadRunControlService.prototype) as ThreadRunControlService, {
            prepareWriter: async () => testWriter('thread', 'event'),
            reserve: jest.fn(),
            start: jest.fn(async () => undefined),
            finishAdmission: jest.fn(async () => undefined)
        })
        const service = new ChatExecutionAdmissionService(db, control)
        const execute = jest.fn(async () => of('entered'))
        const run = () =>
            service.run(
                { action: 'send', conversationId: conversation.id, message: { input: { input: 'event context' } } },
                {
                    threadId: 'thread',
                    xpertId: 'assistant',
                    agentKey: 'entry',
                    once: true,
                    execution: { id: 'event' },
                    backgroundEvent: { originStartedAt: '2026-12-09T00:00:00Z' }
                },
                execute
            )
        return { thread, execution, execute, run, manager }
    }
    it('queues behind a user writer without changing the user turn', async () => {
        const f = fixture()
        f.thread.status = 'busy'
        f.thread.runControl = { executionId: 'user-turn', state: 'running' }
        await expect(f.run()).rejects.toBeInstanceOf(FollowUpThreadBusy)
        expect(f.thread.runControl.executionId).toBe('user-turn')
        expect(f.manager.save).not.toHaveBeenCalled()
        expect(f.execute).not.toHaveBeenCalled()
    })
    it.each(['paused', 'pausing', 'interrupted'] as const)('does not clear %s', async (status) => {
        const f = fixture()
        f.thread.status = status
        await expect(f.run()).rejects.toMatchObject({ status: 403 })
        expect(f.execute).not.toHaveBeenCalled()
    })
    it('respects a user stop even after the thread returns to idle', async () => {
        const f = fixture()
        f.thread.runtimeContinuationBlockedAt = new Date('2026-12-09T00:01:00Z')
        await expect(f.run()).rejects.toMatchObject({ status: 403 })
        expect(f.execute).not.toHaveBeenCalled()
    })
    it('does not reexecute after admission, including a crash before the delivery acknowledgment', async () => {
        const f = fixture()
        f.execution.existing = new XpertAgentExecution({
            id: 'event',
            threadId: 'thread',
            createdById: 'user',
            tenantId: 'tenant',
            xpertId: 'assistant',
            agentKey: 'entry'
        })
        expect(await firstValueFrom(await f.run(), { defaultValue: 'already admitted' })).toBe('already admitted')
        expect(f.execute).not.toHaveBeenCalled()
        expect(f.manager.save).not.toHaveBeenCalled()
    })
})
