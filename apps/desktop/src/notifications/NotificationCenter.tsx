import { useEffect, useState, type ReactNode } from 'react'
import {
  Bell,
  Box,
  Calendar,
  CalendarClock,
  ChevronLeft,
  LoaderCircle,
  Megaphone,
  Settings,
  X
} from '@/icons/hugeicons'
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Tabs,
  TabsHeader,
  TabsList,
  TabsTrigger,
  TabsContent,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import {
  parseAnnouncement,
  parseUserNotification,
  type Announcement,
  type NotificationSnapshot,
  type UserNotification
} from '@xpert-ai/contracts'
import { invoke } from '../host'
import { t, useLocale } from '../i18n'
import { localizedText } from '../../electron/i18n/index.mjs'
import { NotificationActivity } from './NotificationActivity'
import {
  groupNotifications,
  isPending,
  notificationCategory,
  type NotificationRowData as Row
} from './notification-groups'
import { OutputPreferences } from './OutputPreferences'
import type { OutputDetails } from './NotificationProvider'
import { formatDisplayTime } from '../../../../libs/utils/date-time'

const filters = {
  all: 'All',
  pipeline: 'Pipelines',
  assistant: 'Assistant notifications',
  scheduled: 'Scheduled tasks',
  announcements: 'Announcements'
} as const
const queryNotifications = async (offset: number) => {
  const page = await invoke('notificationList', offset)
  return { ...page, items: page.items.map(parseUserNotification) }
}
const queryAnnouncements = async (offset: number) => {
  const page = await invoke('notificationHistory', offset)
  const nextOffset = offset + page.items.length
  return { items: page.items.map(parseAnnouncement), nextOffset, hasMore: nextOffset < page.total }
}

function usePages<T>(
  query: (offset: number) => Promise<{ items: T[]; nextOffset: number; hasMore: boolean }>,
  revision: number,
  initialItems: T[] = [],
  initialHasMore = false,
  snapshotVersion?: string
) {
  const [pages, setPages] = useState(1)
  // The provider is scoped to the signed-in account and organization. Only seed the first
  // render. The authorized page replaces the snapshot, including empty and failed responses.
  const [result, setResult] = useState(() => ({
    items: initialItems,
    hasMore: initialHasMore,
    busy: true,
    failed: false
  }))
  useEffect(() => {
    let current = true
    async function read() {
      setResult((old) => ({ ...old, busy: true }))
      const items: T[] = []
      let offset = 0
      for (let n = 0; n < pages && current; n++) {
        const page = await query(offset)
        items.push(...page.items)
        if (!page.hasMore || page.nextOffset <= offset || n === pages - 1) {
          if (current)
            setResult({ items, hasMore: page.hasMore && page.nextOffset > offset, busy: false, failed: false })
          break
        }
        offset = page.nextOffset
      }
    }
    void read().catch(() => {
      if (current) setResult({ items: [], hasMore: false, busy: false, failed: true })
    })
    return () => {
      current = false
    }
  }, [query, pages, revision, snapshotVersion])
  return { ...result, more: () => setPages((p) => p + 1) }
}

function NotificationTitle({ title, className = 'font-medium' }: { title: string; className?: string }) {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={`block min-w-0 truncate ${className}`}>{title}</span>
        </TooltipTrigger>
        <TooltipContent>{title}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function NotificationTime({ timestamp, className }: { timestamp: string; className: string }) {
  const locale = useLocale()
  const time = formatDisplayTime(timestamp, locale)
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <time dateTime={timestamp} tabIndex={0} className={className}>
            {time.relative}
          </time>
        </TooltipTrigger>
        <TooltipContent>{time.exact}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function NotificationRow({
  row: { notice, item },
  onOpen
}: {
  row: Row
  onOpen: (notice: UserNotification, id?: string) => void
}) {
  const locale = useLocale()
  if (notice.kind === 'action.required' || notice.kind === 'pipeline.event') return null
  const target = item?.workbench
  const isOutput = notice.kind === 'agent.output'
  const title = target
    ? localizedText(target.title, locale)
    : (item?.title ?? (isOutput ? notice.titles.join(' · ') : t('Your scheduled task has completed')))
  const Icon = target ? CalendarClock : isOutput ? Box : Calendar
  const open = () => onOpen(notice, item?.id)
  const summary = (
    <>
      <span
        aria-hidden="true"
        className={`grid size-9 shrink-0 place-items-center rounded-lg ${target?.state === 'pending' ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}
      >
        <Icon className="size-5" />
      </span>
      <span className="min-w-0 flex-1 text-start">
        <span className="flex items-center gap-2">
          <NotificationTitle title={title} className="flex-1 text-sm font-medium" />
          {target?.state === 'pending' && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
              {t('Awaiting decision')}
            </span>
          )}
        </span>
        {target && <span className="mt-0.5 block break-words text-sm text-muted-foreground">{item.title}</span>}
      </span>
      <NotificationTime timestamp={notice.createdAt} className="shrink-0 self-start text-xs text-muted-foreground" />
    </>
  )
  if (target?.state === 'handled')
    return (
      <article className="py-1">
        <Button
          variant="ghost"
          className="h-auto w-full items-start gap-3 whitespace-normal text-start"
          onClick={open}
          title={localizedText(target.openLabel, locale)}
        >
          <span className="sr-only">{localizedText(target.openLabel, locale)}</span>
          {summary}
        </Button>
        <dl className="ms-14 flex flex-wrap gap-x-3 gap-y-1 pb-2 text-xs text-muted-foreground">
          {item?.fields?.map((f, n) => (
            <div className="flex flex-wrap gap-x-1" key={n}>
              <dt>{localizedText(f.label, locale)}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      </article>
    )
  if (target)
    return (
      <article className="space-y-2 py-3">
        <div className="flex items-start gap-3">{summary}</div>
        <div className="ms-0 flex flex-wrap items-end justify-between gap-2 sm:ms-[3.25rem]">
          <dl className="min-w-0 space-y-0.5 text-sm">
            {item.fields?.map((field, i) => (
              <div className="flex flex-wrap gap-x-2" key={i}>
                <dt className="text-muted-foreground">{localizedText(field.label, locale)}</dt>
                <dd className="break-words">{field.value}</dd>
              </div>
            ))}
          </dl>
          <Button size="sm" variant="default" onClick={open}>
            {localizedText(target.openLabel, locale)}
          </Button>
        </div>
      </article>
    )
  return (
    <Button variant="ghost" className="h-auto w-full justify-start gap-3 whitespace-normal px-1 py-3" onClick={open}>
      <span
        className={`size-1.5 shrink-0 rounded-full ${notice.readAt ? 'bg-muted-foreground/30' : 'bg-primary'}`}
        aria-label={t(notice.readAt ? 'Read' : 'Unread')}
      />
      {summary}
    </Button>
  )
}

export function NotificationCenter({
  initialSnapshot,
  feedback,
  details,
  onClose,
  onRestoreFocus,
  onOpen,
  onAnnouncement
}: {
  initialSnapshot: NotificationSnapshot | null
  feedback?: ReactNode
  details: OutputDetails | null
  onClose: () => void
  onRestoreFocus: () => void
  onOpen: (n: UserNotification, id?: string) => Promise<void>
  onAnnouncement: (a: Announcement) => void
}) {
  const locale = useLocale()
  const [filter, setFilter] = useState('all')
  const [preferences, setPreferences] = useState(false)
  const [revision, setRevision] = useState(0)
  const [actionError, setActionError] = useState(false)
  const refresh = () => setRevision((v) => v + 1)
  const notifications = usePages(
    queryNotifications,
    revision,
    initialSnapshot?.notifications,
    initialSnapshot?.hasMoreNotifications,
    initialSnapshot?.version
  )
  const announcements = usePages(queryAnnouncements, revision)
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') refresh()
    }
    const interval = window.setInterval(visible, 30000)
    window.addEventListener('focus', visible)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', visible)
    }
  }, [])
  const showAnnouncements = filter === 'all' || filter === 'announcements'
  const showResults = filter !== 'announcements'
  const rows = notifications.items.flatMap((notice): Row[] => {
    if (!showResults || (filter !== 'all' && notificationCategory(notice) !== filter)) return []
    return notice.kind === 'agent.output' && notice.items?.length
      ? notice.items.map((item) => ({ notice, item }))
      : [{ notice }]
  })
  const detailNotice = rows.find((row) => row.notice.id === details?.id)?.notice
  const pending = rows.filter(isPending)
  const recent = rows.filter((r) => !isPending(r))
  const open = async (n: UserNotification, id?: string) => {
    await onOpen(n, id)
    refresh()
  }
  const renderGroups = (items: Row[]) =>
    groupNotifications(items).map((group) => {
      const notices = group.rows.flatMap(({ notice }) =>
        notice.kind === 'action.required' || notice.kind === 'pipeline.event' ? [notice] : []
      )
      return notices.length ? (
        <NotificationActivity key={group.key} notices={notices} onOpen={open} />
      ) : (
        <NotificationRow key={group.key} row={group.rows[0]} onOpen={open} />
      )
    })
  const busy = (showResults && notifications.busy) || (showAnnouncements && announcements.busy)
  const loadingEmptyView = busy && !rows.length && !(showAnnouncements && announcements.items.length)
  const failed = actionError || (showResults && notifications.failed) || (showAnnouncements && announcements.failed)
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose()
      }}
    >
      <DialogContent
        className="flex max-h-[85vh] flex-col gap-0 overflow-hidden sm:max-w-2xl"
        showCloseButton={false}
        onCloseAutoFocus={(e) => {
          e.preventDefault()
          onRestoreFocus()
        }}
      >
        <div className="flex items-center gap-2 pb-2">
          {preferences ? (
            <Button size="icon" variant="ghost" aria-label={t('Back')} onClick={() => setPreferences(false)}>
              <ChevronLeft />
            </Button>
          ) : (
            <span className="relative size-5 shrink-0" role="status">
              <Bell
                aria-hidden="true"
                className={`absolute inset-0 size-5 transition-opacity duration-200 ease-in-out motion-reduce:transition-none ${loadingEmptyView ? 'opacity-0 delay-150' : 'opacity-100'}`}
              />
              <LoaderCircle
                aria-hidden="true"
                className={`absolute inset-0 size-5 animate-spin transition-opacity duration-200 ease-in-out motion-reduce:animate-none motion-reduce:transition-none ${loadingEmptyView ? 'opacity-100 delay-150' : 'opacity-0'}`}
              />
              <span className="sr-only">{busy ? t('Loading…') : ''}</span>
            </span>
          )}
          <DialogTitle>{t(preferences ? 'Delivery preferences' : 'Notifications')}</DialogTitle>
          <div className="ms-auto flex items-center gap-1">
            {!preferences && (
              <Button
                size="icon"
                variant="ghost"
                aria-label={t('Delivery preferences')}
                onClick={() => setPreferences(true)}
              >
                <Settings />
              </Button>
            )}
            <Button size="icon" variant="ghost" aria-label={t('Close')} onClick={onClose}>
              <X />
            </Button>
          </div>
        </div>
        <DialogDescription className="sr-only">
          {t('Pipelines, assistant notifications, scheduled tasks and announcements')}
        </DialogDescription>
        <>{feedback}</>
        {preferences ? (
          <div className="min-h-0 overflow-auto">
            <OutputPreferences />
          </div>
        ) : (
          <Tabs className="min-h-0 min-w-0" value={filter} onValueChange={setFilter}>
            <TabsHeader className="min-w-0 shrink-0 overflow-x-auto">
              <TabsList className="shrink-0" variant="line" aria-label={t('Notifications')}>
                {Object.entries(filters).map(([key, label]) => (
                  <TabsTrigger key={key} value={key}>
                    {t(label)}
                  </TabsTrigger>
                ))}
              </TabsList>
            </TabsHeader>
            <TabsContent key={filter} value={filter} className="min-h-0 min-w-0 overflow-y-auto pe-1" aria-busy={busy}>
              <TooltipProvider>
                {pending.length > 0 && (
                  <section className="my-2 rounded-xl border border-warning/20 bg-warning/5 px-1 py-1.5">
                    <h3 className="flex items-center gap-2 px-2 pt-1 pb-0.5 text-xs font-semibold text-warning">
                      {t('Needs your attention')}
                      <Badge variant="secondary" className="h-4 bg-warning/10 px-1.5 text-warning tabular-nums">
                        {notifications.hasMore ? t('Loaded {{count}}', { count: pending.length }) : pending.length}
                      </Badge>
                    </h3>
                    <div className="divide-y divide-border/60">{renderGroups(pending)}</div>
                  </section>
                )}
                {recent.length > 0 && (
                  <section className="pt-2">
                    <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t('Recent activity')}</h3>
                    <div className="divide-y divide-border/60">{renderGroups(recent)}</div>
                  </section>
                )}
              </TooltipProvider>
              {details && showResults && detailNotice && details.items.some((i) => !i.workbench) && (
                <dl className="space-y-1 text-sm">
                  {details.items
                    .filter(
                      (i) =>
                        !i.workbench &&
                        (detailNotice.kind !== 'agent.output' ||
                          !detailNotice.items ||
                          detailNotice.items.some((current) => current.id === i.id))
                    )
                    .map((i) => (
                      <div key={i.id}>
                        <dt className="font-medium">
                          {i.action ? (
                            <Button variant="link" onClick={() => void open(detailNotice, i.id)}>
                              {i.title}
                            </Button>
                          ) : (
                            i.title
                          )}
                        </dt>
                        {i.fields?.map((f, n) => (
                          <dd key={n}>
                            {localizedText(f.label, locale)} · {f.value}
                          </dd>
                        ))}
                      </div>
                    ))}
                </dl>
              )}
              {showResults && !busy && !failed && !rows.length && notifications.hasMore && (
                <p className="pt-6 pb-1 text-center text-sm text-muted-foreground">
                  {t('No matches in loaded notifications')}
                </p>
              )}
              {showResults && notifications.hasMore && (
                <Button
                  variant="ghost"
                  className="my-1 w-full text-muted-foreground"
                  disabled={busy}
                  onClick={notifications.more}
                >
                  {t('Load more')}
                </Button>
              )}
              {showAnnouncements && announcements.items.length > 0 && (
                <section className="pt-3">
                  <h3 className="font-semibold">{t('Announcements')}</h3>
                  {announcements.items.map((a) => (
                    <Button
                      key={a.id}
                      variant="ghost"
                      className="h-auto w-full justify-start whitespace-normal text-start"
                      onClick={async () => {
                        try {
                          onAnnouncement(parseAnnouncement(await invoke('notificationAnnouncement', a.id)))
                        } catch {
                          setActionError(true)
                        }
                      }}
                    >
                      <Megaphone />
                      <NotificationTitle title={a.title} className="flex-1" />
                      {a.expiresAt && Date.parse(a.expiresAt) <= Date.now() && (
                        <span className="shrink-0">{t('Expired')}</span>
                      )}
                    </Button>
                  ))}
                </section>
              )}
              {showAnnouncements && announcements.hasMore && (
                <Button
                  variant="ghost"
                  className="my-1 w-full text-muted-foreground"
                  disabled={busy}
                  onClick={announcements.more}
                >
                  {t('Load more')}
                </Button>
              )}
              {failed && (
                <p role="alert">
                  {t('Could not load notifications. Please retry.')}{' '}
                  <Button
                    variant="outline"
                    onClick={() => {
                      setActionError(false)
                      refresh()
                    }}
                  >
                    {t('Retry')}
                  </Button>
                </p>
              )}
              {!busy &&
                !failed &&
                !rows.length &&
                !(showResults && notifications.hasMore) &&
                (!showAnnouncements || !announcements.items.length) && (
                  <p className="py-8 text-center text-muted-foreground">{t('No notifications yet')}</p>
                )}
            </TabsContent>
          </Tabs>
        )}
      </DialogContent>
    </Dialog>
  )
}
