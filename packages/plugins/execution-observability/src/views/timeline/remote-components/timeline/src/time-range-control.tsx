import { useId, useState } from 'react'
import { Button, Input, Label, Popover, PopoverContent, PopoverTrigger } from '@xpert-ai/shadcn-ui'
import { CalendarDays, ChevronDown } from '@/icons/hugeicons'
import { useI18n } from './i18n'
import { localTimeInput, timeRangePresets, validTimeRange, type TimeRangePreset } from './time-range'

export function TimeRangeControl({
  from,
  to,
  timeZone,
  preset,
  live,
  onRange
}: {
  from: string
  to: string
  timeZone: string
  preset: TimeRangePreset
  live: boolean
  onRange: (from: number, to: number, preset: TimeRangePreset) => boolean
}) {
  const { t, day, time, date } = useI18n()
  const id = useId()
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState(localTimeInput(from))
  const [end, setEnd] = useState(localTimeInput(to))
  const [invalid, setInvalid] = useState(false)
  const choice = timeRangePresets.find((item) => item.value === preset)
  const compact = (value: string) => `${day(value, timeZone)} ${time(value, timeZone)}`
  const title = choice
    ? `${t(choice.label)} · ${live ? t('autoUpdating') : t('rangeUntil', { time: compact(to) })}`
    : `${t('customRange')} · ${compact(from)}—${compact(to)}${live ? ` · ${t('autoUpdating')}` : ''}`
  const apply = (startTime: number, endTime: number, next: TimeRangePreset) => {
    if (!validTimeRange(startTime, endTime)) {
      setInvalid(true)
      return
    }
    if (onRange(startTime, endTime, next)) setOpen(false)
  }
  return (
    <Popover
      open={open}
      onOpenChange={(value) => {
        if (value) {
          setStart(localTimeInput(from))
          setEnd(localTimeInput(to))
          setInvalid(false)
        }
        setOpen(value)
      }}
    >
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          className="max-w-full"
          aria-label={`${t('range')}: ${title}`}
          title={`${date(from, timeZone)} — ${date(to, timeZone)}`}
        >
          <CalendarDays className="shrink-0" />
          <span className="truncate">{title}</span>
          <ChevronDown className="shrink-0" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-labelledby={`${id}-title`}
        className="w-96 max-w-[calc(100vw-2rem)] max-h-[var(--radix-popover-content-available-height)] space-y-3 overflow-y-auto"
      >
        <h2 id={`${id}-title`} className="text-sm font-medium">
          {t('range')}
        </h2>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label={t('quickRanges')}>
          {timeRangePresets.map((item) => (
            <Button
              key={item.value}
              variant={preset === item.value ? 'secondary' : 'ghost'}
              aria-pressed={preset === item.value}
              onClick={() => {
                const now = Date.now()
                apply(now - item.hours * 3600000, now, item.value)
              }}
            >
              {t(item.label)}
            </Button>
          ))}
        </div>
        <form
          className="space-y-3 border-t border-border pt-3"
          onSubmit={(event) => {
            event.preventDefault()
            apply(new Date(start).getTime(), new Date(end).getTime(), 'custom')
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-medium">{t('customRange')}</h3>
            <span className="text-xs text-muted-foreground">{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
          </div>
          <Label htmlFor={`${id}-from`}>{t('from')}</Label>
          <Input
            id={`${id}-from`}
            type="datetime-local"
            required
            value={start}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => {
              setStart(event.target.value)
              setInvalid(false)
            }}
          />
          <Label htmlFor={`${id}-to`}>{t('to')}</Label>
          <Input
            id={`${id}-to`}
            type="datetime-local"
            required
            value={end}
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => {
              setEnd(event.target.value)
              setInvalid(false)
            }}
          />
          {invalid && (
            <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
              {t('invalidRange')}
            </p>
          )}
          <Button type="submit" className="w-full">
            {t('apply')}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
