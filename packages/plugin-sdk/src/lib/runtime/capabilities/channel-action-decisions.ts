import type { PrivateDecisionReply } from '@xpert-ai/contracts'
import { createRuntimeCapability } from '../../core/runtime-capability'

/** Durable intake for host action replies from authenticated channel adapters. */
export interface ChannelActionDecisionsApi {
  /**
   * Scope and sender evidence must come from a verified provider callback, never user tool input.
   * True acknowledges durable intake, not approval. The host rechecks delivery ownership,
   * current recipient identity and source permissions before committing a business decision.
   */
  capture(
    scope: { tenantId: string; organizationId: string; integrationId: string; channel: string },
    reply: PrivateDecisionReply,
    eventId: string
  ): Promise<boolean>
}

export const ChannelActionDecisionsCapability = createRuntimeCapability<ChannelActionDecisionsApi>(
  'platform.notifications.channel-decisions.v2',
  { description: 'Capture authenticated channel replies for host-owned action notifications.' }
)
