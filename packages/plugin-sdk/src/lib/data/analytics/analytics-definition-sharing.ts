import type { DataSourceActor } from '../datasource/workbench'

/** An exact immutable definition version and its declared query provider. */
export interface AnalyticsDefinitionShareReference {
  definitionId: string
  versionId: string
  providerId: string
}

/** Current authorization state, separate from upstream query and file access. */
export interface AnalyticsDefinitionShareState {
  definitionId: string
  name: string
  revision: string
  visibility: /** Only the definition owner can resolve its versions. */
    | 'private'
    /** Organization members can resolve its versions, subject to upstream access. */
    | 'organization'
  canShare: boolean
  reasonCode?: string
}

export interface AnalyticsDefinitionSharingApi {
  inspect(
    actor: DataSourceActor,
    references: AnalyticsDefinitionShareReference[]
  ): Promise<AnalyticsDefinitionShareState[]>
  /** Atomically grants organization visibility to owner-controlled definitions after explicit consent.
   * Revisions must match current state. Does not grant upstream permissions or change version content.
   */
  authorizeOrganization(
    actor: DataSourceActor,
    input: {
      confirmed: true
      definitions: Array<{ definitionId: string; revision: string }>
    }
  ): Promise<void>
}
