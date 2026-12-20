import type { UserNotification } from '@xpert-ai/contracts'
import { t } from '../i18n'
import { noticeText, type PipelineNotice } from './notification-groups'

export function isPipelineAttention(notice: UserNotification) {
  return (
    ((notice.kind === 'action.required' &&
      notice.source.provider === 'project.pipeline.recovery' &&
      notice.presentation.state === 'pending') ||
      (notice.kind === 'pipeline.event' && notice.presentation.eventKind === 'pipeline.error')) &&
    notice.presentation.workbench.target === 'project.pipelines' &&
    !!notice.presentation.workbench.pipelineNodeId
  )
}

export function PipelineNoticeTitle({ notice, compact = false }: { notice: PipelineNotice; compact?: boolean }) {
  const text = noticeText(notice)
  const title = text.title
  const message = text.message ? t(text.message) : text.description
  return (
    <>
      <span className={compact ? 'block truncate text-sm font-medium' : 'block'} title={title}>
        {title}
      </span>
      {!compact && message && <span className="block text-xs text-muted-foreground">{message}</span>}
    </>
  )
}
