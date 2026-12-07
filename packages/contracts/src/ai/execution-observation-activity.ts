import { z } from 'zod/v3'
import type { ExecutionObservationRecord } from './execution-observability.model'

/** A shared display policy, never a user filter or execution termination deadline. */
export const EXECUTION_OBSERVATION_INACTIVITY_MINUTES = 15

/** Observation classifications do not change the authoritative execution status. */
export const executionObservationDisplayStateSchema = z.enum([
  'running', // Recent execution activity has been observed.
  'suspected_stale', // The last observed activity exceeds the shared inactivity threshold.
  'unverified', // Evidence cannot establish activity or a terminal outcome.
  'waiting', // The owning execution explicitly waits for input or is paused.
  'success', // The execution reports successful completion.
  'error', // The execution reports failure.
  'timeout', // The execution reports a confirmed timeout.
  'pending', // The execution has not started.
  'interrupted', // The execution reports interruption.
  'unknown' // The stored status is not recognized.
])
export type ExecutionObservationDisplayState = z.infer<typeof executionObservationDisplayStateSchema>
export const executionObservationActivitySchema = z.object({
  lastToolStartedAt: z.string().datetime().nullable(),
  lastToolCompletedAt: z.string().datetime().nullable(),
  /** Latest observed execution start, tool callback or process-owner renewal. */
  lastActivityAt: z.string().datetime().nullable(),
  /** Owner renewal proves process ownership, not tool progress or result durability. */
  ownerLeaseRenewedAt: z.string().datetime().nullable().optional(),
  ownerLeaseExpiresAt: z.string().datetime().nullable().optional(),
  coverage: z.enum([
    'partial', // Observed receipts do not cover every model, worker or historical event.
    'unavailable' // No trustworthy activity timestamp is available.
  ]),
  waitState: z
    .enum([
      'paused', // The owning run is explicitly paused.
      'input_wait' // The owning run is explicitly waiting for input.
    ])
    .nullable(),
  /** Unsettled receipts do not prove that a tool process is alive. */
  openToolCalls: z.number().int().nonnegative().nullable()
})
export type ExecutionObservationActivity = z.infer<typeof executionObservationActivitySchema>
export const executionObservationAssessmentSchema = z.object({
  state: executionObservationDisplayStateSchema,
  /** Observed span endpoint, distinct from an authoritative completion timestamp. */
  endAt: z.string().datetime().nullable(),
  inactivityThresholdMinutes: z.number().int().min(1).max(10080)
})
export type ExecutionObservationAssessment = z.infer<typeof executionObservationAssessmentSchema>
export const executionObservationDisplayCountsSchema = z.object({
  running: z.number(),
  suspected_stale: z.number(),
  unverified: z.number(),
  waiting: z.number(),
  success: z.number(),
  error: z.number(),
  timeout: z.number(),
  pending: z.number(),
  interrupted: z.number(),
  unknown: z.number()
})
export const emptyObservationDisplayCounts = () =>
  executionObservationDisplayCountsSchema.parse({
    running: 0,
    suspected_stale: 0,
    unverified: 0,
    waiting: 0,
    success: 0,
    error: 0,
    timeout: 0,
    pending: 0,
    interrupted: 0,
    unknown: 0
  })

/** Assess mutable evidence at the sampling time; consumers clip intervals separately. */
export function assessExecutionActivity(
  record: Pick<ExecutionObservationRecord, 'status' | 'createdAt' | 'completedAt' | 'activity'>,
  observedAt: number
): ExecutionObservationAssessment {
  const started = Date.parse(record.createdAt)
  const validTime = (value: string | null | undefined) => {
    const time = value ? Date.parse(value) : NaN
    return Number.isFinite(time) && time >= started && time <= observedAt ? time : null
  }
  const ended = validTime(record.completedAt)
  const last = validTime(record.activity?.lastActivityAt)
  const result = (state: ExecutionObservationDisplayState, end: number | null) => ({
    state,
    endAt: end === null ? null : new Date(end).toISOString(),
    inactivityThresholdMinutes: EXECUTION_OBSERVATION_INACTIVITY_MINUTES
  })
  if (record.status !== 'running') {
    const state = executionObservationDisplayStateSchema.safeParse(record.status)
    return result(state.success ? state.data : 'unknown', ended ?? last)
  }
  if (record.completedAt) return result('unverified', ended)
  if (record.activity?.waitState) return result('waiting', last)
  const renewed = validTime(record.activity?.ownerLeaseRenewedAt)
  const expires = Date.parse(record.activity?.ownerLeaseExpiresAt ?? '')
  if (renewed !== null && expires > observedAt && expires > renewed) return result('running', observedAt)
  if (last === null) return result('unverified', null)
  return observedAt - last >= EXECUTION_OBSERVATION_INACTIVITY_MINUTES * 60000
    ? result('suspected_stale', last)
    : result('running', observedAt)
}
