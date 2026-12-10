import { IBasePerTenantAndOrganizationEntityModel } from '../base-entity.model'

/** Lifecycle ownership is assigned by trusted creation code, never inferred from async/background mode. */
export type TExecutionOwnership = {
  policy: 'attached' | 'detached' | 'shared'
  parentExecutionId?: string
  rootExecutionId: string
}

export type TExecutionControlIntent = 'running' | 'paused' | 'terminated'

/** Classification of how a settled tool work receipt reached its terminal state. */
export type TExecutionWorkResolution =
  /** Receipt closed directly by the execution's tool completion or error callback. */
  | 'callback'
  /** Receipt closed during orphan reconciliation after ownership lapsed without a callback. */
  | 'owner_lost'

/** Local tool receipts describe actual calls, not aborted LangChain wrappers. */
export type TExecutionWorkReceipt = {
  id: string
  executionId: string
  settled: boolean
  /** Actual tool callback admission time; absent on historical receipts. */
  startedAt?: string
  /** Actual tool callback exit time; absent on historical and owner-lost receipts. */
  settledAt?: string
  /** Reconciliation source recorded once settled; absent on historical callback receipts. */
  resolution?: TExecutionWorkResolution
}

/** Internal control facts; public clients receive a separate control view. */
export interface IExecutionControl extends IBasePerTenantAndOrganizationEntityModel {
  executionId: string
  threadId: string
  rootExecutionId: string
  ownership: TExecutionOwnership
  ancestors: string[]
  desired: TExecutionControlIntent
  revision: number
  graphEnded: boolean
  work: TExecutionWorkReceipt[]
}
