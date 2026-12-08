import { Button } from '@xpert-ai/shadcn-ui'
import { useI18n } from './i18n'

export function RecordCounts({
  total,
  unverified,
  inspect
}: {
  total: number
  unverified: number
  inspect: () => void
}) {
  const { t } = useI18n()
  return (
    <Button
      variant="ghost"
      data-testid="record-counts"
      onClick={inspect}
      title={t('executionRecords')}
      aria-label={t('records', { count: total })}
      className="h-auto shrink-0 gap-1 rounded-sm border-0 px-1 py-0 text-xs font-normal text-muted-foreground shadow-none"
    >
      <span>{t('compactRecords', { count: total })}</span>
      {unverified > 0 && <span>· {t('unverifiedCount', { count: unverified })}</span>}
    </Button>
  )
}
