import { applyDecorators, Injectable, Logger, SetMetadata } from '@nestjs/common'
import { DiscoveryService, Reflector } from '@nestjs/core'
import type {
  IIntegration,
  NotificationChannelForm,
  NotificationConfiguration,
  HumanDecision,
  PrivateDecisionCard,
  PrivateDecisionFeedbackStatus,
  PrivateDecisionReply
} from '@xpert-ai/contracts'
import { notificationChannelSchema } from '@xpert-ai/contracts'
import { BaseStrategyRegistry, resolveStrategyMetadataTarget, type StrategySource } from '../strategy'
import { STRATEGY_META_KEY } from '../types'

export const NOTIFICATION_CHANNEL = 'NOTIFICATION_CHANNEL'
/** Discoverable during startup and hot plugin install/uninstall. */
export const NotificationChannel = (channel: string) =>
  applyDecorators(
    SetMetadata(NOTIFICATION_CHANNEL, notificationChannelSchema.parse(channel)),
    SetMetadata(STRATEGY_META_KEY, NOTIFICATION_CHANNEL)
  )
export interface NotificationRecipient {
  tenantId: string
  organizationId: string
  userId: string
}
export interface NotificationIdentity {
  id: string
  subjectId: string
  updatedAt: Date
  profile: { [key: string]: unknown } | null
}
/** Host-bound, read-only access. Plugins cannot change the recipient or tenant. */
export interface NotificationChannelContext {
  recipient: Readonly<NotificationRecipient>
  /** Discover invokable connections for a provider within the bound authorization scope, without credentials. */
  integrations(provider: string): Promise<Array<{ id: string; name: string }>>
  /** Read authorized, server-only connection configuration; null denotes no matching connection. Access failures may reject. */
  integration(id: string, provider: string): Promise<IIntegration | null>
  /** Read this recipient's linked external identity, or null when unbound. Identifier interpretation belongs to the channel. */
  identity(provider: string): Promise<NotificationIdentity | null>
}
export type NotificationReceipt =
  | { status: 'accepted'; messageId: string; chatId?: string }
  | { status: 'failed' | 'unknown' }
export interface NotificationDestination {
  /** Opaque stable identity and configuration fence, not an address. */
  fingerprint: string
  connectionId: string | null
  /** Optional host identity row used to fence a decision while its business transaction commits. */
  identity?: { id: string; updatedAt: Date }
  /**
   * Submit a notification to this resolved destination under the supplied attempt identity.
   * The receipt describes provider acceptance, not recipient acknowledgement; uncertain outcomes remain unknown.
   * Retry ownership belongs to the host.
   */
  send(message: { title: string; url?: string }, attemptId: string): Promise<NotificationReceipt>
  /**
   * Optionally solicit a decision from this recipient without committing a business outcome.
   * An accepted receipt must identify both the original message and its private conversation.
   */
  sendDecision?(card: PrivateDecisionCard, attemptId: string): Promise<NotificationReceipt>
  /**
   * Purely match authenticated sender evidence to this resolved recipient.
   * A match does not establish message correlation, freshness or business authorization.
   */
  acceptsReply?(reply: PrivateDecisionReply): boolean
  /**
   * Optionally reflect an established decision result on its external message.
   * The channel owns localization of the supplied label.
   * This changes presentation only; it must not execute or reverse the business decision.
   */
  updateDecision?(
    messageId: string,
    status: PrivateDecisionFeedbackStatus,
    label: HumanDecision['choices'][number]['label']
  ): Promise<void>
}
export interface NotificationInboundEvidence {
  plugin: string
  adapter: string
  eventType: string
  subject: { kind: string; key: string }
}
/**
 * Channel-owned configuration, recipient resolution and inbound protocol recognition.
 * These methods must not send notifications or alter persisted configuration, identity bindings or business state.
 * Delivery effects belong to the resolved destination; scheduling and business authorization remain host-owned.
 */
export interface INotificationChannel {
  /** Current interpretation of channel configuration, independent of package versions and host configuration revisions. */
  readonly configVersion: number
  /** Localized presentation name; never a lookup key or an authorization identity. */
  readonly label: NotificationChannelForm['label']
  /**
   * Describe the configuration choices and defaults available in the bound context, without exposing credentials.
   * Availability concerns configuration only; it does not guarantee an eligible recipient or successful delivery.
   */
  form(context: NotificationChannelContext): Promise<Pick<NotificationChannelForm, 'fields' | 'defaults' | 'available'>>
  /**
   * Validate the input at its declared version and return canonical configuration at configVersion.
   * Reject unsupported versions, invalid choices and inaccessible references; preserve the input and recipient scope.
   * Canonicalization must be idempotent for unchanged configuration and context, without persisting the result.
   */
  normalize(
    context: NotificationChannelContext,
    config: NotificationConfiguration,
    version: number
  ): Promise<NotificationConfiguration>
  /**
   * Resolve canonical configuration into delivery capabilities bound to the current recipient and connection.
   * Null denotes no eligible destination; dependency failures may reject. Resolution itself must not deliver messages.
   * The fingerprint must distinguish target changes that invalidate earlier deliveries; resolution grants no business authority.
   */
  resolve(
    context: NotificationChannelContext,
    config: NotificationConfiguration
  ): Promise<NotificationDestination | null>
  /**
   * Optionally recognize authenticated, normalized evidence as belonging to this channel's reply protocol.
   * A pure predicate: false or absence means no match through this mechanism.
   * A match neither authenticates ingress nor proves recipient ownership or permission to commit a decision.
   */
  acceptsInbound?(evidence: NotificationInboundEvidence, reply: PrivateDecisionReply): boolean
}
@Injectable()
export class NotificationChannelRegistry extends BaseStrategyRegistry<INotificationChannel> {
  private readonly channelLogger = new Logger(NotificationChannelRegistry.name)
  constructor(discovery: DiscoveryService, reflector: Reflector) {
    super(NOTIFICATION_CHANNEL, discovery, reflector)
  }
  override upsert(instance: unknown) {
    const target = resolveStrategyMetadataTarget(instance)
    const name: unknown = target && this.reflector.get(NOTIFICATION_CHANNEL, target)
    if (name == null) return
    const channel = notificationChannelSchema.parse(name)
    if (!isNotificationChannel(instance)) throw new Error(`Invalid notification provider '${channel}'`)
    this.register(channel, instance, this.getSource(instance))
  }
  override assertCanRegister(name: string, instance: INotificationChannel, source: StrategySource) {
    notificationChannelSchema.parse(name)
    if (!isNotificationChannel(instance)) throw new Error(`Invalid notification provider '${name}'`)
    super.assertCanRegister(name, instance, source)
  }
  protected override onRegistrationError(error: unknown) {
    // A conflicting hot install must not replace the current channel or interrupt later lifecycle events.
    this.channelLogger.warn(error instanceof Error ? error.message : 'Invalid notification provider registration')
  }
}
function isNotificationChannel(value: unknown): value is INotificationChannel {
  return (
    !!value &&
    typeof value === 'object' &&
    'configVersion' in value &&
    Number.isInteger(value.configVersion) &&
    Number(value.configVersion) > 0 &&
    'label' in value &&
    !!value.label &&
    typeof value.label === 'object' &&
    'en_US' in value.label &&
    typeof value.label.en_US === 'string' &&
    'zh_Hans' in value.label &&
    typeof value.label.zh_Hans === 'string' &&
    'form' in value &&
    typeof value.form === 'function' &&
    'normalize' in value &&
    typeof value.normalize === 'function' &&
    'resolve' in value &&
    typeof value.resolve === 'function'
  )
}
