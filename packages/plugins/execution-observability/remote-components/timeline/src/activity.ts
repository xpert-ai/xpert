import { assessExecutionActivity, type ExecutionObservationRecord } from '@xpert-ai/contracts'

export const assessmentFor = (record: ExecutionObservationRecord, observedAt = Date.now()) =>
  record.assessment ?? assessExecutionActivity(record, observedAt)
