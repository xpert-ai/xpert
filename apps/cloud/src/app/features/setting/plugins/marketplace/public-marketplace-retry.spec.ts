import { PUBLIC_MARKETPLACE_RETRY_MS, PublicMarketplaceRetry } from './public-marketplace-retry'

describe('public marketplace recovery', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it.each([0, 503])('retries status %s every minute at most twice', (status) => {
    const retries = new PublicMarketplaceRetry()
    const retry = jest.fn()
    for (let attempt = 0; attempt < 3; attempt++) {
      retries.update('public', true, false, { status }, retry)
      jest.advanceTimersByTime(PUBLIC_MARKETPLACE_RETRY_MS - 1)
      expect(retry).toHaveBeenCalledTimes(Math.min(attempt, 2))
      jest.advanceTimersByTime(1)
    }
    expect(retry).toHaveBeenCalledTimes(2)
  })

  it.each([401, 403, 404, 500])('does not automatically retry status %s', (status) => {
    const retries = new PublicMarketplaceRetry()
    const retry = jest.fn()
    retries.update('public', true, false, { status }, retry)
    jest.runAllTimers()
    expect(retry).not.toHaveBeenCalled()
  })

  it('cancels on scope changes and destruction', () => {
    const retries = new PublicMarketplaceRetry()
    const retry = jest.fn()
    retries.update('public:a', true, false, { status: 503 }, retry)
    retries.update('private:b', false, false, null, retry)
    jest.runAllTimers()
    expect(retry).not.toHaveBeenCalled()
    retries.update('public:c', true, false, { status: 0 }, retry)
    retries.destroy()
    jest.runAllTimers()
    expect(retry).not.toHaveBeenCalled()
  })

  it('keeps usable snapshots and private pages out of automatic retry', () => {
    const retries = new PublicMarketplaceRetry()
    const retry = jest.fn()
    retries.update('public', true, false, { status: 503 }, retry)
    retries.update('public', true, true, { status: 503 }, retry)
    jest.runAllTimers()
    retries.update('private', false, false, { status: 503 }, retry)
    jest.runAllTimers()
    expect(retry).not.toHaveBeenCalled()
  })

  it('allows an explicit retry to reset the exhausted budget', () => {
    const retries = new PublicMarketplaceRetry()
    const retry = jest.fn()
    for (let attempt = 0; attempt < 2; attempt++) {
      retries.update('public', true, false, { status: 503 }, retry)
      jest.runAllTimers()
    }
    retries.reset()
    retries.update('public', true, false, { status: 503 }, retry)
    jest.runAllTimers()
    expect(retry).toHaveBeenCalledTimes(3)
  })
})
