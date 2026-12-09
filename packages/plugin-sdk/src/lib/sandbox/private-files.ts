/** Opaque ownership of volatile files attached to exactly one process generation. */
export interface SandboxPrivateFilesHandle {
  version: 1
  environmentId: string
  processId: string
  generation: string
  attachmentId: string
  directory: string
}

/** Files are outside business storage. A claimed attachment cannot be reused or written. */
export interface SandboxProcessPrivateFiles<Receipt> {
  preparePrivateFiles(receipt: Receipt): Promise<SandboxPrivateFilesHandle>
  /** Reads require a quiescent process tree and return bounded, non-loggable content. */
  readPrivateFile(
    handle: SandboxPrivateFilesHandle,
    path: string,
    maxBytes: number
  ): Promise<{ buffer: Uint8Array; sha256: string }>
  /** Null is create-only; a hash is compare-and-swap before the attachment is claimed. */
  writePrivateFile(
    handle: SandboxPrivateFilesHandle,
    path: string,
    content: Uint8Array,
    expectedHash: string | null
  ): Promise<{ sha256: string }>
  /** Release requires confirmed termination and completed file collection; an absent original attachment is already released. */
  releasePrivateFiles(handle: SandboxPrivateFilesHandle): Promise<void>
}

export interface SandboxPrivateFilesAdapter {
  privateFiles?: SandboxProcessPrivateFiles<string>
}

export function resolveSandboxPrivateFiles(value: unknown): SandboxProcessPrivateFiles<string> | null {
  if (!value || typeof value !== 'object') return null
  const backend = Reflect.has(value, 'backend') ? Reflect.get(value, 'backend') : value
  if (!backend || typeof backend !== 'object') return null
  const files = Reflect.get(backend, 'privateFiles')
  if (!files || typeof files !== 'object') return null
  return ['preparePrivateFiles', 'readPrivateFile', 'writePrivateFile', 'releasePrivateFiles'].every(
    (name) => typeof Reflect.get(files, name) === 'function'
  )
    ? (files as SandboxProcessPrivateFiles<string>)
    : null
}
