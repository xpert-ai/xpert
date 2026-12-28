import { fromViewQuery, navigationPayload } from './views/timeline/remote-components/timeline/src/navigation'
import { restoreTimeRangePreset, validTimeRange } from './views/timeline/remote-components/timeline/src/time-range'

const from = '2026-11-01T04:52:00.000Z'
const to = '2026-11-08T04:52:00.000Z'

describe('explicit time range selection', () => {
  it('never infers a recent preset from a fixed seven-day historical window', () => {
    for (const choice of [undefined, 'custom', 'invalid', 168]) {
      expect(restoreTimeRangePreset(choice, from, to)).toBe('custom')
    }
    expect(fromViewQuery({ parameters: { from, to, following: false } }).rangePreset).toBe('custom')
  })
  it('restores an explicitly chosen preset across navigation and page defaults', () => {
    const state = fromViewQuery({ parameters: { from, to, rangePreset: '7d', following: false, page: 2 } })
    expect(state.rangePreset).toBe('7d')
    const payload = navigationPayload('timeline', state)
    expect(fromViewQuery({ page: 1, parameters: payload.parameters })).toEqual(state)
    expect(state.query).not.toHaveProperty('rangePreset')
  })
  it('preserves custom intent after navigation even when its length matches a preset', () => {
    const state = fromViewQuery({ parameters: { from, to, rangePreset: 'custom', following: false } })
    const restored = fromViewQuery({ parameters: navigationPayload('timeline', state).parameters })
    expect(restored.rangePreset).toBe('custom')
    expect(restored.live).toBe(false)
  })
  it('drops a saved preset that disagrees with the actual range', () => {
    expect(restoreTimeRangePreset('24h', from, to)).toBe('custom')
    expect(fromViewQuery({}).rangePreset).toBe('1h')
  })
  it('rejects empty, reversed, too long and future-start ranges', () => {
    const start = Date.parse(from),
      end = Date.parse(to),
      now = end + 3600000
    expect(validTimeRange(start, end, now)).toBe(true)
    for (const [a, b] of [
      [NaN, end],
      [start, start],
      [end, start],
      [start, start + 32 * 86400000],
      [now, now + 1]
    ]) {
      expect(validTimeRange(a, b, now)).toBe(false)
    }
  })
})
