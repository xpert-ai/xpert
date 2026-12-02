let enabled = false
export function configureDebug(config?: { enabled: boolean }) {
  enabled = config?.enabled === true
}
/** Intentionally accepts metadata only; never log source text, identities or request bodies. */
export function debug(
  event: string,
  metadata: { screen?: string; page?: number; action?: string; count?: number } = {}
) {
  if (enabled) console.debug('[skill-engineering]', event, metadata)
}
