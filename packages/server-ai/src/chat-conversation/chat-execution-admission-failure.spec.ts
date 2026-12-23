import { withRunWriter } from './thread-run-writer'
import { testWriter } from './testing/process-owner.fixture'
import { RUN_OWNER_KEY } from './thread-run-owner'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ChatConversation } from './conversation.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadRunControlService } from './thread-run-control.service'
import { ChatExecutionAdmissionService } from './chat-execution-admission.service'

describe('rejected run admission', () => {
    afterEach(() => jest.restoreAllMocks())
    it('preserves the original setup failure when settlement must be retried', async () => {
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        const thread = new ChatConversationThread({
            threadId: 'thread',
            conversationId: 'conversation',
            status: 'busy',
            runControl: { executionId: 'run', state: 'running' }
        })
        const conversation = new ChatConversation({ id: 'conversation', threadId: 'thread' })
        const repo = {
            createQueryBuilder: () => ({
                insert: () => ({ values: () => ({ orIgnore: () => ({ execute: async () => undefined }) }) })
            }),
            findOne: async () => thread
        }
        const writer = testWriter('thread', 'run')
        thread.metadata = { [RUN_OWNER_KEY]: writer.binding }
        const manager = {
            getRepository: () => repo,
            query: async (sql: string) => (sql.includes('chat_run_owner_session') ? [{ state: 'active' }] : [thread])
        }
        const database = Object.assign(Object.create(DataSource.prototype) as DataSource, {
            getRepository: () => ({ findOneBy: async () => conversation }),
            transaction: async (work: (value: typeof manager) => Promise<unknown>) => work(manager)
        })
        const finish = jest.fn().mockRejectedValue(new Error('settlement deferred'))
        const control = Object.assign(Object.create(ThreadRunControlService.prototype) as ThreadRunControlService, {
            captureWriter: () => writer,
            prepareWriter: async () => writer,
            finishAdmission: finish
        })
        const service = new ChatExecutionAdmissionService(database, control)
        const failure = new Error('Model is unavailable')
        await expect(
            withRunWriter(writer, () =>
                service.run(
                    {
                        action: 'send',
                        conversationId: 'conversation',
                        message: { input: { input: 'text' } }
                    },
                    { execution: { id: 'run' } },
                    async () => {
                        throw failure
                    }
                )
            )
        ).rejects.toBe(failure)
        expect(finish).toHaveBeenCalledWith(writer, failure.message)
    })
})
