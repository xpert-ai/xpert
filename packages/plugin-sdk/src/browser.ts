/** Cryptographically random UUID v4 for browser instance and request identities.
 * getRandomValues also works in HTTP/embedded contexts where randomUUID is absent.
 * Never weaken identities to Math.random or timestamps when Web Crypto is unavailable.
 */
export function createSecureUuid(): string {
  const source = globalThis.crypto
  if (typeof source?.getRandomValues !== 'function') throw new Error('SECURE_RANDOM_UNAVAILABLE')
  const bytes = source.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
