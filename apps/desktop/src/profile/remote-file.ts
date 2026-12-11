import { t } from '../i18n'

// Structured-clone file buffers are encoded only at the JSON/IPC transport boundary.
export function remoteFile(value: unknown) {
  if (
    !value ||
    typeof value !== 'object' ||
    !('buffer' in value) ||
    !(value.buffer instanceof ArrayBuffer) ||
    !('name' in value) ||
    typeof value.name !== 'string' ||
    !value.name ||
    value.name.length > 255 ||
    value.buffer.byteLength > 25 * 1024 * 1024
  )
    throw new Error(t('Invalid input.'))
  const bytes = new Uint8Array(value.buffer)
  const chunks: string[] = []
  for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  return {
    name: value.name,
    type: 'type' in value && typeof value.type === 'string' ? value.type : 'application/octet-stream',
    data: btoa(chunks.join(''))
  }
}
