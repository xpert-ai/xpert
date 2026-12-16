import { ForbiddenException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { ThreadRunControlService } from '../../chat-conversation/thread-run-control.service'
import { ActivityThreadActions, commandSchema } from './activity.thread'

describe('activity control admission', () => {
    const commands = { execute: jest.fn() }
    const queries = { execute: jest.fn() }
    const control = { requestPause: jest.fn() }
    const input = commandSchema.parse({
        thread: 'branch',
        run: '10000000-0000-4000-8000-000000000001',
        revision: '12',
        action: 'pause'
    })
    const view = {
        threadId: input.thread,
        runId: input.run,
        revision: input.revision,
        actions: { canPause: true, canResume: false, canTerminate: true }
    }
    let actions: ActivityThreadActions
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                ActivityThreadActions,
                { provide: CommandBus, useValue: commands },
                { provide: QueryBus, useValue: queries },
                { provide: ThreadRunControlService, useValue: control }
            ]
        }).compile()
        actions = module.get(ActivityThreadActions)
    })
    beforeEach(() => jest.resetAllMocks())
    for (const change of [
        { revision: '13' },
        { threadId: 'sibling' },
        { runId: 'other' },
        { actions: { canPause: false } }
    ]) {
        it('rejects stale, moved or unauthorized controls ' + JSON.stringify(change), async () => {
            queries.execute.mockResolvedValueOnce({}).mockResolvedValueOnce({ controlView: { ...view, ...change } })
            await expect(actions.submit(input)).rejects.toThrow(ForbiddenException)
            expect(commands.execute).not.toHaveBeenCalled()
            expect(control.requestPause).not.toHaveBeenCalled()
        })
    }
    it('keeps the domain in charge and does not report a submitted pause as completed', async () => {
        queries.execute
            .mockResolvedValueOnce({})
            .mockResolvedValueOnce({ controlView: view })
            .mockResolvedValueOnce({ threadId: input.thread })
        await expect(actions.submit(input)).resolves.toEqual({ success: true, data: { submitted: true } })
        expect(control.requestPause).toHaveBeenCalledWith(input.thread, input.run)
    })
    it('does not replay a termination when the result is unknown', async () => {
        queries.execute
            .mockResolvedValueOnce({})
            .mockResolvedValueOnce({ controlView: view })
            .mockResolvedValueOnce({ threadId: input.thread })
        commands.execute.mockRejectedValue(new Error('timeout'))
        await expect(actions.submit({ ...input, action: 'cancel' })).rejects.toThrow('timeout')
        expect(commands.execute).toHaveBeenCalledTimes(1)
    })
})
