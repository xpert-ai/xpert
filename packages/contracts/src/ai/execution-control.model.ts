import { IBasePerTenantAndOrganizationEntityModel } from '../base-entity.model'

/** Lifecycle ownership is assigned by trusted creation code, never inferred from async/background mode. */
export type TExecutionOwnership = {
  policy: 'attached' | 'detached' | 'shared'
  parentExecutionId?: string
  rootExecutionId: string
}

export type TExecutionControlIntent = 'running' | 'paused' | 'terminated'

export type TExecutionWorkResolution = 'callback' | 'owner_lost'

export type TExecutionWorkReceipt = {
  id: string
  executionId: string
  settled: boolean
  /** Actual tool callback admission time; absent on historical receipts. */
  startedAt?: string
  /** Actual tool callback exit time; absent on historical and owner-lost receipts. */
  settledAt?: string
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
