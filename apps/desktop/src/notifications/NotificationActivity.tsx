import { useId, useState } from 'react'
import { Archive, ChevronDown, ChevronRight, CircleAlert, CircleCheck, Clock, GitBranch } from '@/icons/hugeicons'
import { Badge, Button, Tooltip, TooltipContent, TooltipTrigger } from '@xpert-ai/shadcn-ui'
import { formatDisplayTime } from '../../../../libs/utils/date-time'
import { t, useLocale } from '../i18n'
import { activityTime, noticeText, type PipelineNotice } from './notification-groups'
import { isPipelineAttention, PipelineNoticeTitle } from './PipelineNoticeTitle'

function status(notice: PipelineNotice) {
  if (notice.kind === 'pipeline.event') {
    return notice.presentation.eventKind === 'pipeline.error'
      ? { icon: CircleAlert, tone: 'bg-warning/10 text-warning', label: t('Pipeline needs attention') }
      : { icon: GitBranch, tone: 'bg-muted text-muted-foreground', label: t('Pipeline ended') }
  }
  switch (notice.presentation.state) {
    case 'pending':
      return { icon: Clock, tone: 'bg-warning/10 text-warning', label: t('Awaiting decision') }
    case 'handled':
      return { icon: CircleCheck, tone: 'bg-success/10 text-success', label: t('Handled') }
    case 'closed':
      return { icon: Archive, tone: 'bg-muted text-muted-foreground', label: t('Closed') }
  }
}

function description(notice: PipelineNotice) {
  const text = noticeText(notice)
  if (text.message) return t(text.message)
  if (notice.kind === 'pipeline.event') return text.description ?? status(notice).label
  return [status(notice).label, text.description].filter(Boolean).join(' · ')
}

function ActivityTime({ notice, precise = false }: { notice: PipelineNotice; precise?: boolean }) {
  const locale = useLocale()
  const timestamp = activityTime(notice)
  const time = formatDisplayTime(timestamp, locale)
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <time dateTime={timestamp} className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">
          {precise
            ? new Date(timestamp).toLocaleString(locale, {
                month: 'numeric',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              })
            : time.relative}
        </time>
      </TooltipTrigger>
      <TooltipContent>
        {notice.kind === 'action.required' && notice.resolvedAt && (
          <div>
            {t('Received')} · {formatDisplayTime(notice.createdAt, locale).exact}
          </div>
        )}
        {time.exact}
      </TooltipContent>
    </Tooltip>
  )
}

function ActivityTitle({ title, full }: { title: string; full: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="block min-w-0 truncate text-sm font-medium">{title}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-sm break-words">{full}</TooltipContent>
    </Tooltip>
  )
}

export function NotificationActivity({
  notices,
  onOpen
}: {
  notices: PipelineNotice[]
  onOpen: (notice: PipelineNotice) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const region = useId()
  const latest = notices[0]
  const grouped = notices.length > 1
  const pending = latest.kind === 'action.required' && latest.presentation.state === 'pending'
  const unread = notices.some((n) => !n.readAt)
  const { icon: Icon, tone } = status(latest)
  const title = noticeText(notices.find((n) => n.kind === 'pipeline.event') ?? latest).title
  return (
    <article className="min-w-0">
      <Button
        variant="ghost"
        className="group/notice h-auto w-full justify-start gap-2.5 rounded-lg px-2 py-2.5 text-start font-normal aria-expanded:bg-muted/50"
        aria-expanded={grouped ? expanded : undefined}
        aria-controls={grouped ? region : undefined}
        onClick={() => (grouped ? setExpanded(!expanded) : onOpen(latest))}
      >
        <span className={`relative grid size-9 shrink-0 place-items-center rounded-lg ${tone}`}>
          <Icon className="size-4.5" aria-hidden="true" />
          {unread && (
            <span className="absolute -end-0.5 -top-0.5 size-2 rounded-full bg-primary ring-2 ring-background">
              <span className="sr-only">{t('Unread')}</span>
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 space-y-0.5">
          <span className="flex min-w-0 items-center gap-2">
            {!grouped && isPipelineAttention(latest) ? (
              <PipelineNoticeTitle key={latest.id} notice={latest} compact />
            ) : (
              <ActivityTitle title={title} full={title} />
            )}
            {grouped && (
              <Badge variant="secondary" className="h-4.5 shrink-0 rounded-md px-1.5 text-xs tabular-nums">
                {notices.length}
              </Badge>
            )}
          </span>
          <span className="block truncate text-xs text-muted-foreground">{description(latest)}</span>
        </span>
        <span className="flex shrink-0 items-center gap-2">
          <ActivityTime notice={latest} />
          {grouped ? (
            <ChevronDown
              className="size-4 text-muted-foreground transition-transform group-aria-expanded/notice:rotate-180 motion-reduce:transition-none"
              aria-hidden="true"
            />
          ) : pending ? (
            <span className="rounded-md bg-primary px-2 py-1 text-xs font-medium text-primary-foreground">
              {t('View and act')}
            </span>
          ) : (
            <>
              <span className="sr-only">{t('View details')}</span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            </>
          )}
        </span>
      </Button>
      {grouped && (
        <div id={region} hidden={!expanded} className="ms-6 border-s py-1 ps-2">
          {expanded &&
            notices.map((notice) => {
              const meta = status(notice)
              const text = noticeText(notice)
              const label = text.message
                ? t(text.message)
                : (text.description ?? (notice.kind === 'action.required' ? text.title : meta.label))
              return (
                <Button
                  key={notice.id}
                  variant="ghost"
                  className="h-auto w-full justify-start gap-2 px-2 py-2 text-start"
                  onClick={() => onOpen(notice)}
                >
                  <span className={`grid size-6 shrink-0 place-items-center rounded-md ${meta.tone}`}>
                    <meta.icon aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    {isPipelineAttention(notice) ? (
                      <PipelineNoticeTitle notice={notice} compact />
                    ) : (
                      <ActivityTitle
                        title={label}
                        full={[text.title, label].filter((part, i) => i === 0 || part !== text.title).join(' · ')}
                      />
                    )}
                    <span className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-muted-foreground">
                      {!notice.readAt && (
                        <span className="size-1.5 rounded-full bg-primary">
                          <span className="sr-only">{t('Unread')}</span>
                        </span>
                      )}
                      {isPipelineAttention(notice) ? (
                        <span>{label}</span>
                      ) : (
                        notice.kind === 'action.required' && <span>{meta.label}</span>
                      )}
                      <ActivityTime notice={notice} precise />
                    </span>
                  </span>
                  {pending ? (
                    <span className="rounded-md border bg-background px-2 py-1 text-xs font-medium">
                      {t('View and act')}
                    </span>
                  ) : (
                    <>
                      <span className="sr-only">{t('View details')}</span>
                      <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
                    </>
                  )}
                </Button>
              )
            })}
        </div>
      )}
    </article>
  )
}
