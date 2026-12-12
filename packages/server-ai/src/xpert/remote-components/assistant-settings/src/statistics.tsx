import { useState } from 'react'
import { z } from 'zod'
import { Button, ToggleGroup, ToggleGroupItem } from '@xpert-ai/shadcn-ui'
import { CalendarCheck, CalendarDays, BarChart3, ListChecks, MessagesSquare, RefreshCw } from '@/icons/hugeicons'
import { useText } from './i18n'
import { Group, Pending, useData } from './ui'

const stats = z.object({
    conversations: z.number(),
    tasks: z.number(),
    boundAt: z.string().nullish(),
    series: z.array(z.object({ date: z.string(), count: z.number() }))
})

const levels = ['bg-muted', 'bg-info/20', 'bg-info/45', 'bg-info/70', 'bg-info']
function activity(series: z.output<typeof stats>['series']) {
    const days = new Map(series.map((s) => [s.date.slice(0, 10), s.count]))
    const end = new Date()
    const dates = Array.from({ length: 84 }, (_, index) => {
        const date = new Date(end)
        date.setDate(end.getDate() - end.getDay() - 77 + index)
        const day = [
            date.getFullYear(),
            String(date.getMonth() + 1).padStart(2, '0'),
            String(date.getDate()).padStart(2, '0')
        ].join('-')
        return {
            day,
            label: date.getMonth() + 1 + '/' + date.getDate(),
            count: date > end ? 0 : (days.get(day) ?? 0),
            future: date > end
        }
    })
    const weeks = Array.from({ length: 12 }, (_, i) => ({
        start: dates[i * 7],
        count: dates.slice(i * 7, i * 7 + 7).reduce((sum, d) => sum + d.count, 0)
    }))
    return { dates, weeks }
}

export function Statistics() {
    const state = useData('statistics', stats)
    const { t } = useText()
    const [selected, select] = useState('')
    const data = state.data
    if (!data) return <Pending state={state} />
    const { dates, weeks } = activity(data.series)
    const max = Math.max(1, ...dates.map((d) => d.count))
    const peak = Math.max(1, ...weeks.map((w) => w.count))
    const sum = weeks.reduce((total, w) => total + w.count, 0)
    const detail = dates.find((d) => d.day === selected)
    const metrics = [
        [t('conversationCount'), data.conversations, MessagesSquare],
        [t('myTasks'), data.tasks, ListChecks],
        [t('activeDays'), dates.filter((d) => d.count).length, CalendarCheck],
        [
            t('daysTogether'),
            data.boundAt ? Math.max(1, Math.floor((Date.now() - Date.parse(data.boundAt)) / 86400000) + 1) : '—',
            CalendarDays
        ]
    ] as const
    return (
        <>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-5 rounded-xl bg-muted/50 p-4 @lg:grid-cols-4 @lg:p-5">
                {metrics.map(([name, value, Icon]) => (
                    <div key={name} className="grid content-between gap-2">
                        <dt className="flex items-center gap-2 text-sm text-muted-foreground">
                            <Icon className="size-4 shrink-0 text-info" />
                            {name}
                        </dt>
                        <dd className="text-3xl font-semibold tracking-tight tabular-nums">{value}</dd>
                    </div>
                ))}
            </dl>
            <Group
                title={t('messageActivity')}
                action={
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                            select('')
                            state.retry()
                        }}
                    >
                        <RefreshCw />
                        {t('refresh')}
                    </Button>
                }
            >
                <div className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-2 text-xs text-muted-foreground">
                    <div className="col-start-2 grid grid-cols-12 gap-1 text-center">
                        {weeks.map(({ start }, i) => (
                            <span key={start.day} className={i % 2 ? 'invisible @lg:visible' : ''}>
                                {start.label}
                            </span>
                        ))}
                    </div>
                    <div className="grid grid-rows-7 items-center gap-1 text-center">
                        {Array.from(t('daysOfWeek')).map((day, i) => (
                            <span key={i}>{day}</span>
                        ))}
                    </div>
                    <ToggleGroup
                        type="single"
                        orientation="vertical"
                        aria-label={t('messageActivity')}
                        value={selected}
                        onValueChange={select}
                        className="grid w-full grid-flow-col grid-cols-12 grid-rows-7 gap-1"
                    >
                        {dates.map((d) => {
                            const description = d.day + ' · ' + t('messageCount', d.count)
                            return d.future ? (
                                <span key={d.day} aria-hidden />
                            ) : (
                                <ToggleGroupItem
                                    value={d.day}
                                    key={d.day}
                                    title={description}
                                    aria-label={description}
                                    className={
                                        'h-5 w-full min-w-0 rounded-sm p-0 hover:ring-1 hover:ring-info data-[state=on]:ring-2 data-[state=on]:ring-foreground @lg:h-6 ' +
                                        levels[Math.ceil((4 * d.count) / max)]
                                    }
                                />
                            )
                        })}
                    </ToggleGroup>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                    <span aria-live="polite">
                        {detail
                            ? detail.day + ' · ' + t('messageCount', detail.count)
                            : sum
                              ? t('messageCount', sum)
                              : t('noMessages')}
                    </span>
                    <span className="flex items-center gap-1">
                        {t('less')}
                        {levels.map((level) => (
                            <span key={level} className={'size-3 rounded-xs ' + level} />
                        ))}
                        {t('more')}
                    </span>
                </div>
            </Group>
            <Group title={t('weekly')} icon={BarChart3}>
                <div className="grid grid-cols-12 gap-1 text-xs text-muted-foreground tabular-nums">
                    {weeks.map(({ start, count }, i) => (
                        <div key={start.day} className="grid justify-items-center gap-1.5">
                            <div className="flex h-28 w-full flex-col items-center justify-end gap-1">
                                <span className="font-medium text-foreground">{count}</span>
                                <div
                                    className="w-3/5 rounded-t-sm bg-info/70"
                                    style={{ height: (count / peak) * 75 + '%' }}
                                />
                            </div>
                            <span className={i % 2 ? 'invisible @lg:visible' : ''}>{start.label}</span>
                        </div>
                    ))}
                </div>
            </Group>
        </>
    )
}
