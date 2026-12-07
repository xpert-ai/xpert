import type { CSSProperties } from 'react'
import type { ExecutionObservationRecord } from '@xpert-ai/contracts'
import { assessmentFor } from './activity'
export { assessmentFor } from './activity'
import { useI18n } from './i18n'

import { statusTextClass } from './timeline-status'
export const needsVerification = (record: ExecutionObservationRecord) => assessmentFor(record).state === 'unverified'
export const unverifiedPattern: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, transparent, transparent 5px, color-mix(in oklab, var(--foreground) 12%, transparent) 5px, color-mix(in oklab, var(--foreground) 12%, transparent) 6px)'
}

export function RecordedStatus({ record }: { record: ExecutionObservationRecord }) {
  const { t } = useI18n()
  const state = assessmentFor(record).state
  return (
    <span
      className={`whitespace-nowrap text-xs font-medium ${statusTextClass[state]}`}
      title={`${t('recordedStatus')}: ${t(record.status)}`}
    >
      {t(state)}
    </span>
  )
}
