import { useEffect, useState } from 'react'
import type { UserNotification } from '@xpert-ai/contracts'
import { invoke } from '../host'
import { t } from '../i18n'
import type { HostMethods } from '../types'
import { noticeText, type PipelineNotice } from './notification-groups'

export function needsPipelineLabel(notice: UserNotification) {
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
  const [label, setLabel] = useState<HostMethods['notificationPipelineLabel']['output']>(null)
  const id = needsPipelineLabel(notice) ? notice.id : null
  useEffect(() => {
    if (!id) return
    let active = true
    void invoke('notificationPipelineLabel', id).then(
      (result) => {
        if (active) setLabel(result)
      },
      () => {
        /* The original notice is still usable when the label cannot be read. */
      }
    )
    return () => {
      active = false
    }
  }, [id])
  const text = noticeText(notice)
  const title = id && label ? [label.run, label.node].join(' · ') : text.title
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
