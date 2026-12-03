import { webcrypto } from 'node:crypto'
import { createSecureUuid } from './browser'

describe('secure browser UUIDs', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  afterEach(() => {
    if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor)
    else Reflect.deleteProperty(globalThis, 'crypto')
    jest.restoreAllMocks()
  })

  it('uses fresh Web Crypto entropy without accessing randomUUID or Math.random', () => {
    const getRandomValues = jest.fn((bytes: Uint8Array) => webcrypto.getRandomValues(bytes))
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues,
        get randomUUID() {
          throw new Error('Secure-context API must not be accessed')
        }
      }
    })
    jest.spyOn(Math, 'random').mockImplementation(() => {
      throw new Error('Weak random source')
    })
    const first = createSecureUuid(),
      second = createSecureUuid()
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(second).not.toBe(first)
    expect(getRandomValues).toHaveBeenCalledTimes(2)
    expect(getRandomValues.mock.calls.every(([bytes]) => bytes.byteLength === 16)).toBe(true)
  })

  it('preserves the UUID version and variant for all entropy bytes', () => {
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: (bytes: Uint8Array) => bytes.fill(255)
      }
    })
    expect(createSecureUuid()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff')
  })

  it('fails closed if the secure random source is unavailable or fails', () => {
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined })
    expect(createSecureUuid).toThrow('SECURE_RANDOM_UNAVAILABLE')
    Object.defineProperty(globalThis, 'crypto', {
      configurable: true,
      value: {
        getRandomValues: () => {
          throw new Error('Entropy source failure')
        }
      }
    })
    expect(createSecureUuid).toThrow('Entropy source failure')
  })
})
