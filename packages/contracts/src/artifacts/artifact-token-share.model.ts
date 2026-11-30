/** Host command for a signed-in author to manage explicitly approved bearer query access. */
export const ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND = 'artifact.token-shares.manage'
/** Separate from platform login credentials; never forward this header to a renderer or data source. */
export const ARTIFACT_TOKEN_HEADER = 'X-Artifact-Token'

export type ArtifactTokenShare = {
  id: string
  slug: string
  versionId: string
  expiresAt: string | null
  status: 'active' | 'expired'
  /** Credential-free address. Only creation returns a URL containing the one-time displayed secret. */
  url: string
}
export type ArtifactTokenShareInspection = {
  artifactId: string
  versionId: string
  versionNumber: number
  title: string
  canShare: boolean
  datasets: Array<{ key: string; title: string; fields: string[]; controls: string[] }>
  link: ArtifactTokenShare | null
}
export type ArtifactTokenShareRequest =
  | { action: 'inspect'; artifactId: string; versionId: string }
  | {
      action: 'create'
      artifactId: string
      versionId: string
      expiresAt: string | null
      expectedLinkId: string | null
      confirmed: true
    }
  | { action: 'revoke'; artifactId: string; expectedLinkId: string }
