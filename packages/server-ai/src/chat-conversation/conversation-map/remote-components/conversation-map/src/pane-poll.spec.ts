import { createPanePoll } from './pane-poll'

describe('conversation map polling', () => {
    beforeEach(() => {
        jest.useFakeTimers()
    })
    afterEach(() => {
        jest.useRealTimers()
    })
    it('keeps the original deadline across repeated quick tab changes', () => {
        const poll = createPanePoll()
        const load = jest.fn()
        poll.show(true)
        poll.schedule(load, 2000)
        for (let i = 0; i < 3; i++) {
            poll.show(false)
            expect(jest.getTimerCount()).toBe(0)
            jest.advanceTimersByTime(500)
            poll.show(true)
        }
        jest.advanceTimersByTime(499)
        expect(load).not.toHaveBeenCalled()
        jest.advanceTimersByTime(1)
        expect(load).toHaveBeenCalledTimes(1)
    })
    it('defers a follow-up from an in-flight response and cancels obsolete work', () => {
        const poll = createPanePoll()
        const load = jest.fn()
        poll.show(true)
        poll.show(false)
        poll.schedule(load, 1000)
        jest.advanceTimersByTime(120000)
        expect(load).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
        poll.show(true)
        jest.advanceTimersByTime(0)
        expect(load).toHaveBeenCalledTimes(1)
        poll.show(false)
        poll.schedule(load)
        poll.cancel()
        poll.show(true)
        jest.runAllTimers()
        expect(load).toHaveBeenCalledTimes(1)
    })
})
