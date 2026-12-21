/** Public tool metadata and static capabilities visible in the current scope. */
export interface CodingToolCatalogItem {
  /** Unique within the policy, independent of runtime providers and account sources. */
  readonly id: string
  /** Version selected by the policy. The execution environment determines the installed version. */
  readonly version: string
  /** Public display name. Use the tool ID for identity checks. */
  readonly displayName: string
  /** Data URL for a trusted icon bundled with the host. External URLs are prohibited. */
  readonly iconDataUrl?: string
  /** Whether the platform recognizes a model profile for this tool. */
  readonly profileKnown: boolean
  /** Whether the profile supports native login for this version. This flag grants no login permission. */
  readonly nativeLoginSupported: boolean
  /** Whether the profile supports background execution for this version. Runtime availability may vary. */
  readonly backgroundSupported: boolean
}
