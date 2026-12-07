import { assessExecutionActivity, type ExecutionObservationRecord } from '@xpert-ai/contracts'

export const assessmentFor = (record: ExecutionObservationRecord, asOf = Date.now()) =>
  record.assessment ?? assessExecutionActivity(record, asOf)
