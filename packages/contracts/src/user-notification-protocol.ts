/** Notification response profiles are cumulative; their names identify protocol versions, not producers. */
export const USER_NOTIFICATION_ACCEPT_V1 = 'application/json; profile="xpert-agent-output-v1"'
export const USER_NOTIFICATION_ACCEPT_V2 = 'application/json; profile="xpert-notifications-v2"'
export const USER_NOTIFICATION_ACCEPT_V3 = 'application/json; profile="xpert-notifications-v3"'
export const USER_NOTIFICATION_ACCEPT_V4 = 'application/json; profile="xpert-notifications-v4"'

/** Notification representations a client can consume; these flags do not grant resource access. */
export interface UserNotificationCapabilities {
  readonly agentOutputs: boolean
  readonly actionNotifications: boolean
  readonly workbenchViews: boolean
  readonly pipelineEvents: boolean
}

const base: UserNotificationCapabilities = Object.freeze({
  agentOutputs: false,
  actionNotifications: false,
  workbenchViews: false,
  pipelineEvents: false
})
const v1 = Object.freeze({ ...base, agentOutputs: true })
const v2 = Object.freeze({ ...v1, actionNotifications: true })
const v3 = Object.freeze({ ...v2, workbenchViews: true })
const v4 = Object.freeze({ ...v3, pipelineEvents: true })

/** Supported profiles in client preference order, with their cumulative response capabilities. */
export const USER_NOTIFICATION_PROTOCOLS = Object.freeze([
  Object.freeze({ accept: USER_NOTIFICATION_ACCEPT_V4, capabilities: v4 }),
  Object.freeze({ accept: USER_NOTIFICATION_ACCEPT_V3, capabilities: v3 }),
  Object.freeze({ accept: USER_NOTIFICATION_ACCEPT_V2, capabilities: v2 }),
  Object.freeze({ accept: USER_NOTIFICATION_ACCEPT_V1, capabilities: v1 })
])

/** Default profile for clients implementing the current notification contract. */
export const USER_NOTIFICATION_ACCEPT = USER_NOTIFICATION_PROTOCOLS[0].accept

/** Unrecognized or absent profiles retain the base notification representation. */
export function getUserNotificationCapabilities(accept?: string): UserNotificationCapabilities {
  return USER_NOTIFICATION_PROTOCOLS.find((protocol) => protocol.accept === accept)?.capabilities ?? base
}
