const events = {
  requestStarted: 'request started',
  actionStarted: 'action started',
  stateApplied: 'state applied',
  initReceived: 'init received'
}

export const gatewayErrors = {
  navigation: 'Navigation unavailable',
  action: 'Action failed'
}

let enabled = false
export function configureDebug(config?: { enabled: boolean }) {
  enabled = config?.enabled === true
}
/** Intentionally accepts metadata only; never log source text, identities or request bodies. */
export function debug(
  event: keyof typeof events,
  metadata: { screen?: string; page?: number; action?: string; count?: number } = {}
) {
  if (enabled) console.debug('[skill-engineering]', events[event], metadata)
}
