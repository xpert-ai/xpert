import type { GitChangeRequest, GitRepositoryCapabilities } from '@xpert-ai/contracts'

/** Host-resolved repository configuration. It does not grant the caller write permission. */
export interface GitRepositoryConnection {
  id: string
  provider: string
  options: unknown
  credentials: unknown
}

export interface GitRevision {
  commit: string
  /** Read verified regular blobs at this exact revision, without following links or submodules. */
  readFile(path: string): Promise<{ content: Uint8Array; executable: boolean }>
}

export interface GitCandidateInput {
  baseCommit: string
  branch: string
  message: string
  title: string
  description: string
  files: Array<{ path: string; content: string | null }>
}

export interface GitCandidate {
  commit: string
  branch: string
  changeRequest: GitChangeRequest
}

/** Optional source-provider extension, resolved through the existing skill-source registry.
 * Declare only supported operations; the host checks capabilities before remote writes.
 * Transport implementations must enforce exact revision, ancestry and reviewed-head integrity. */
export interface ISkillSourceVersionControl {
  readonly kind: 'git'
  readonly capabilities: Readonly<GitRepositoryCapabilities>
  readRevision?(connection: GitRepositoryConnection, commit: string): Promise<GitRevision>
  prepareCandidate?(connection: GitRepositoryConnection, input: GitCandidateInput): Promise<GitCandidate>
  resolveMergedRevision?(
    connection: GitRepositoryConnection,
    reference: GitChangeRequest,
    reviewedCommit: string
  ): Promise<string>
  assertReachable?(connection: GitRepositoryConnection, commit: string): Promise<void>
}
