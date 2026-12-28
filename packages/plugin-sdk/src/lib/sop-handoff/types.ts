import type { SopHandoffDescriptor, SopHandoffEnvelope, SopHandoffExecutionReceipt } from '@xpert-ai/contracts'

/** Host-selected context for a provider invocation. Authorization remains host-owned. */
export interface SopHandoffProviderContext {
  /** The typed work boundary. References are inputs, never bearer credentials or permission grants. */
  envelope: SopHandoffEnvelope
  /** Stable retry identity. Provider side effects must remain idempotent for this key. */
  idempotencyKey: string
  /** Host-selected execution identity for domain authorization. Never read this from the envelope. */
  actor?: {
    tenantId: string
    organizationId?: string | null
    userId: string
  }
}

/** Plugin-owned implementation of a registered SOP Handoff capability. */
export interface SopHandoffProviderHandler {
  /** Declares the capability, schemas and actions that this provider is prepared to honor. */
  readonly descriptor: SopHandoffDescriptor

  /** Records target ownership without assuming that the domain operation has completed. */
  accept(context: SopHandoffProviderContext): Promise<SopHandoffExecutionReceipt>

  /** Performs the domain-owned action after its authorization and revision checks pass. */
  execute(context: SopHandoffProviderContext): Promise<SopHandoffExecutionReceipt>

  /** Reads an authoritative prior outcome without replaying the domain action. */
  inspect(context: SopHandoffProviderContext, receiptId?: string): Promise<SopHandoffExecutionReceipt | null>

  /** Acknowledges an authorized cancellation without starting new business work. */
  cancel?(context: SopHandoffProviderContext): Promise<SopHandoffExecutionReceipt>
}
