import { useId, useState, type ComponentProps } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@xpert-ai/shadcn-ui'
import { Folder } from '@/icons/hugeicons'
import { t, useLocale } from '../i18n'

export function projectUpdatedLabel(value: string, locale: string, now = Date.now()) {
  const seconds = Math.round((Date.parse(value) - now) / 1000)
  if (!Number.isFinite(seconds)) return null
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ['year', 31536000],
    ['month', 2592000],
    ['day', 86400],
    ['hour', 3600],
    ['minute', 60],
    ['second', 1]
  ]
  const [unit, size] = units.find(([, size]) => Math.abs(seconds) >= size) ?? units[units.length - 1]
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(seconds / size), unit)
}

export function ProjectPreview({
  project,
  disabled,
  children
}: {
  project: ProjectDirectoryItem
  disabled: boolean
  children: ComponentProps<typeof HoverCardTrigger>['children']
}) {
  const [open, setOpen] = useState(false)
  const [sideOffset, setSideOffset] = useState(10)
  const id = useId()
  const locale = useLocale()
  const visible = open && !disabled
  const relative = project.updatedAt ? projectUpdatedLabel(project.updatedAt, locale) : null
  const exact = relative ? new Date(project.updatedAt!).toLocaleString(locale) : ''
  const type =
    project.applicationKey && project.projectTypeKey
      ? project.projectTypeSnapshot?.title || project.projectTypeKey
      : t('Unclassified')
  const alignToRow = (trigger: HTMLElement) => {
    const edge = trigger.closest('[data-project-directory-row]')?.getBoundingClientRect().right
    setSideOffset(
      Math.max(10, (edge ?? trigger.getBoundingClientRect().right) - trigger.getBoundingClientRect().right + 10)
    )
  }
  return (
    <HoverCard open={visible} onOpenChange={setOpen} openDelay={350} closeDelay={150}>
      <HoverCardTrigger
        asChild
        aria-describedby={visible ? id : undefined}
        onClick={() => setOpen(false)}
        onPointerEnter={(event) => alignToRow(event.currentTarget)}
        onFocus={(event) => alignToRow(event.currentTarget)}
      >
        {children}
      </HoverCardTrigger>
      <HoverCardContent
        id={id}
        role="tooltip"
        side="right"
        align="start"
        sideOffset={sideOffset}
        collisionPadding={12}
        className="w-80 max-w-[calc(100vw-2rem)] p-3"
      >
        <div className="flex items-start justify-between gap-4">
          <p className="min-w-0 break-words font-medium">{project.name}</p>
          {relative ? (
            <time
              dateTime={project.updatedAt!}
              title={exact}
              aria-label={t('Updated {{time}}', { time: exact })}
              className="shrink-0 text-xs leading-5 text-muted-foreground"
            >
              {relative}
            </time>
          ) : (
            <span className="shrink-0 text-xs leading-5 text-muted-foreground">{t('Update time unavailable')}</span>
          )}
        </div>
        <p className="mt-2 flex items-start gap-2 text-xs text-muted-foreground">
          <Folder className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            <span className="sr-only">{t('Project type')}: </span>
            {type}
          </span>
        </p>
      </HoverCardContent>
    </HoverCard>
  )
}
