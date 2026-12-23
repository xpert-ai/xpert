import { withRunWriter } from './thread-run-writer'
import { testWriter } from './testing/process-owner.fixture'
import { RUN_OWNER_KEY } from './thread-run-owner'
import { DataSource } from 'typeorm'
import { lastValueFrom, of } from 'rxjs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ChatConversation } from './conversation.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { ThreadRunControlService } from './thread-run-control.service'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'

describe('process run ownership before display capture', () => {
    afterEach(() => jest.restoreAllMocks())
    function fixture(existing = false) {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const conversation = new ChatConversation({ id: 'conversation', threadId: 'thread' })
        const thread = new ChatConversationThread({
            threadId: 'thread',
            conversationId: 'conversation',
            status: existing ? 'busy' : 'idle',
            runControl: existing ? { executionId: 'run', state: 'running' } : null
        })
        const execution = new XpertAgentExecution({ id: 'run' })
        const update = jest.fn(async (_where, values) => Object.assign(execution, values))
        const repository = {
            createQueryBuilder: () => ({
                insert: () => ({ values: () => ({ orIgnore: () => ({ execute: async () => undefined }) }) })
            }),
            findOne: async () => thread
        }
        const writer = testWriter('thread', 'run')
        thread.metadata = { [RUN_OWNER_KEY]: writer.binding }
        const manager = {
            query: async (sql: string) => (sql.includes('chat_run_owner_session') ? [{ state: 'active' }] : [thread]),
            getRepository: () => ({ ...repository, update }),
            save: jest.fn(async () => thread)
        }
        const database = Object.assign(Object.create(DataSource.prototype) as DataSource, {
            getRepository: (entity: unknown) => ({
                findOneBy: async () =>
                    entity === ChatConversationThread
                        ? thread
                        : entity === XpertAgentExecution
                          ? execution
                          : conversation,
                update
            }),
            transaction: async (work: (value: typeof manager) => Promise<unknown>) => work(manager)
        })
        const start = jest.fn(async () => undefined),
            finish = jest.fn(async () => undefined)
        const control = Object.assign(Object.create(ThreadRunControlService.prototype) as ThreadRunControlService, {
            start,
            prepareWriter: async () => writer,
            reserve: jest.fn(),
            captureWriter: () => writer,
            finishAdmission: finish
        })
        return { writer, service: new ChatExecutionAdmissionService(database, control), start, finish, update }
    }
    const request = { action: 'send' as const, conversationId: 'conversation', message: { input: { input: 'hello' } } }

    it.each([false, true])('starts only newly admitted runs before executing (existing: %s)', async (existing) => {
        const f = fixture(existing)
        const context = { env: { sandboxEnvironmentId: 'environment' } }
        const execute = jest.fn(async (id) => {
            expect(id).toBe('run')
            expect(f.start).toHaveBeenCalledTimes(existing ? 0 : 1)
            return of('output')
        })
        const stream = await withRunWriter(existing ? f.writer : undefined, () =>
            f.service.run(request, { execution: { id: 'run' }, context }, execute)
        )
        expect(await lastValueFrom(stream)).toBe('output')
        if (!existing) expect(f.start).toHaveBeenCalledWith('thread', 'run', context, false, f.writer)
        expect(execute).toHaveBeenCalledTimes(1)
    })
    it('does not execute a graph when ownership could not be established', async () => {
        const f = fixture()
        const error = new Error('Ownership unavailable')
        f.start.mockRejectedValue(error)
        const execute = jest.fn(async () => of('must not run'))
        await expect(f.service.run(request, { execution: { id: 'run' } }, execute)).rejects.toBe(error)
        expect(execute).not.toHaveBeenCalled()
        expect(f.finish).toHaveBeenCalledWith(f.writer, error.message)
    })
})
