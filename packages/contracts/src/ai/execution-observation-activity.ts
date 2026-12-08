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
  /** Latest observed execution start, tool callback or reply-stream event. */
  lastActivityAt: z.string().datetime().nullable(),
  /** Latest captured reply, tool or Agent event; independent of persistence time. */
  lastEventAt: z.string().datetime().nullable(),
  coverage: z.enum([
    'partial', // Observed receipts do not cover every model, worker or historical event.
    'unavailable' // No trustworthy activity timestamp is available.
  ]),
  waitState: z
    .enum([
      'paused', // The owning run is explicitly paused.
      'input_wait' // The owning run is explicitly waiting for input.
    ])
    .nullable()
})
export type ExecutionObservationActivity = z.infer<typeof executionObservationActivitySchema>
export const executionObservationAssessmentSchema = z.object({
  state: executionObservationDisplayStateSchema,
  /** Observed span endpoint, distinct from an authoritative completion timestamp. */
  endAt: z.string().datetime().nullable()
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
  executionObservationDisplayCountsSchema.parse(
    Object.fromEntries(executionObservationDisplayStateSchema.options.map((state) => [state, 0]))
  )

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
  const last = validTime(record.activity.lastActivityAt)
  const result = (state: ExecutionObservationDisplayState, end: number | null) => ({
    state,
    endAt: end === null ? null : new Date(end).toISOString()
  })
  if (record.status !== 'running') {
    const state = executionObservationDisplayStateSchema.safeParse(record.status)
    return result(state.success ? state.data : 'unknown', ended ?? last)
  }
  if (record.completedAt) return result('unverified', ended)
  if (record.activity.waitState) return result('waiting', last)
  if (last === null) return result('unverified', null)
  return observedAt - last >= EXECUTION_OBSERVATION_INACTIVITY_MINUTES * 60000
    ? result('suspected_stale', last)
    : result('running', observedAt)
}
