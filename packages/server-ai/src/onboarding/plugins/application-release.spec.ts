import { watchRelease, type ReleaseState } from '../remote-components/application-management/src/application-release'
const target = { pluginName: 'example', appName: 'reports', installationScope: 'organization' } as const
const running = {
    operationId: 'saved',
    status: 'running',
    total: 2,
    completed: 1,
    entries: [{ key: '@main', stage: 'published' }]
}
const failed = { ...running, status: 'failed', errorCode: 'UPDATE_FAILED' }
const complete = { ...running, status: 'completed', completed: 2 }
const flush = async () => {
    await Promise.resolve()
    await Promise.resolve()
}
describe('application updates across discovery and marketplace', () => {
    let view: ReleaseState, control: ReturnType<typeof watchRelease>
    const completed = jest.fn()
    const send = jest.fn()
    beforeEach(() => {
        jest.useFakeTimers()
        send.mockReset()
        completed.mockReset()
    })
    afterEach(() => {
        control.dispose()
        jest.useRealTimers()
    })
    async function mount() {
        control = watchRelease(
            target,
            send,
            () => 'new',
            (state) => {
                view = state
            },
            completed
        )
        await flush()
    }
    it('shows completed receipts without firing a refresh loop', async () => {
        send.mockResolvedValue(complete)
        await mount()
        expect(view.receipt).toEqual(complete)
        expect(completed).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
    })
    it('only resumes the original checkpoint on explicit input', async () => {
        send.mockResolvedValueOnce(failed).mockResolvedValueOnce(complete)
        await mount()
        expect(view.receipt).toEqual(failed)
        await Promise.all([control.update(), control.update()])
        expect(send).toHaveBeenNthCalledWith(2, 'update', { ...target, operationId: 'saved', resume: true })
        expect(send).toHaveBeenCalledTimes(2)
        expect(completed).toHaveBeenCalledTimes(1)
    })
    it('polls running releases and stops after completion', async () => {
        send.mockResolvedValueOnce(running).mockResolvedValueOnce(complete)
        await mount()
        await jest.advanceTimersByTimeAsync(6000)
        expect(completed).toHaveBeenCalledTimes(1)
        expect(send.mock.calls).toEqual([
            ['update-progress', target],
            ['update-progress', target]
        ])
    })
    it('retains the checkpoint on an unconfirmed write and never retries the write', async () => {
        send.mockResolvedValueOnce(failed).mockRejectedValue(new Error())
        await mount()
        await control.update()
        await jest.advanceTimersByTimeAsync(6000)
        expect(view.error).toBe(true)
        expect(view.receipt).toEqual(failed)
        expect(send.mock.calls.map((c) => c[0])).toEqual(['update-progress', 'update', 'update-progress'])
    })
    it('ignores a late release after switching installations', async () => {
        let finish!: (value: unknown) => void
        send.mockResolvedValueOnce(null).mockReturnValueOnce(
            new Promise((resolve) => {
                finish = resolve
            })
        )
        await mount()
        const write = control.update()
        expect(send).toHaveBeenLastCalledWith('update', { ...target, operationId: 'new', resume: false })
        control.dispose()
        finish({ ...complete, operationId: 'new' })
        await write
        expect(completed).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
    })
})
