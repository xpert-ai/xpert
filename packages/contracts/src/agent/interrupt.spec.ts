import { isManagedInterrupt, type TManagedInterrupt } from './interrupt'

const managed: TManagedInterrupt = {
  handling: 'owner',
  type: 'manual_review',
  requestId: 'request-1',
  title: 'Review requested',
  message: 'Confirm through the owning service.'
}

describe('managed interrupt contract', () => {
  it.each(['manual_review', 'external_verification'])('accepts explicit ownership for %s', (type) => {
    expect(isManagedInterrupt(JSON.parse(JSON.stringify({ ...managed, type })))).toBe(true)
  })

  it.each([
    undefined,
    null,
    'approve',
    [],
    { type: 'manual_review', requestId: 'request-1', title: 'Review', message: 'Confirm' },
    { ...managed, handling: 'approval' },
    { ...managed, handling: true },
    { ...managed, type: '' },
    { ...managed, type: ' ' },
    { ...managed, requestId: '' },
    { ...managed, requestId: ' ' },
    { ...managed, title: undefined },
    { ...managed, message: 1 }
  ])('does not infer ownership from an incomplete or unmarked payload (%p)', (value) => {
    expect(isManagedInterrupt(value)).toBe(false)
  })
})
