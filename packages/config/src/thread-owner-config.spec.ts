jest.mock('dotenv', () => ({ config: jest.fn() }))
jest.mock('./database', () => ({ dbConnectionConfig: { type: 'postgres' } }))
jest.mock('@xpert-ai/server-common', () => ({
  ...jest.requireActual('../../common/src/constants'),
  ...jest.requireActual('../../common/src/utils/deep-merge')
}))

describe('Thread owner grace at bootstrap', () => {
  const environment = process.env

  beforeEach(() => {
    process.env = { ...environment }
    delete process.env.XPERT_THREAD_OWNER_GRACE_SECONDS
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    process.env = environment
    jest.restoreAllMocks()
  })

  it.each([
    { value: undefined, expected: 120 },
    { value: '', expected: 120 },
    { value: 'invalid', expected: 120 },
    { value: '0', expected: 120 },
    { value: '10', expected: 45 },
    { value: '90', expected: 90 },
    { value: '180', expected: 180 }
  ])('maps $value to $expected seconds', ({ value, expected }) => {
    if (value !== undefined) process.env.XPERT_THREAD_OWNER_GRACE_SECONDS = value
    jest.isolateModules(() => {
      const { getConfig } = jest.requireActual<typeof import('./config-manager')>('./config-manager')
      expect(getConfig().threadOwnerGraceSeconds).toBe(expected)
    })
  })
})
