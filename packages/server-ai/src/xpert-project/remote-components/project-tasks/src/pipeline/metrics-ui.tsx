import { useEffect, useState, type ReactNode } from 'react'
import {
    DialogHeader,
    DialogTitle,
    DialogDescription,
    Button,
    Card,
    CardContent,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    TabsContent,
    Tooltip,
    TooltipContent,
    TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import { Clock3, ChevronRight } from '@/icons/hugeicons'
import type { PipelineGraph } from './bridge'
import { elapsed, stamp, totalTime, type Copy } from './cycle-metrics'

export const dialogClass =
    'flex max-h-[92dvh] w-[calc(100%-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(65rem,96vw)]'
export function MetricsTabs({
    children,
    title,
    subtitle,
    icon,
    tag,
    tabs,
    tab,
    setTab
}: {
    children: ReactNode
    title: string
    subtitle: string
    icon: ReactNode
    tag?: ReactNode
    tabs: string[]
    tab: number
    setTab: (key: number) => void
}) {
    return (
        <>
            <DialogHeader className="px-4 pt-5 text-left sm:px-7 sm:pt-6 compact:sm:px-5 compact:sm:pt-4">
                <div className="flex items-center gap-3 pr-7">
                    <span className="grid size-10 compact:size-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary [&_svg]:size-5">
                        {icon}
                    </span>
                    <div className="min-w-0">
                        <DialogTitle className="flex flex-wrap items-center gap-2 text-lg">
                            {title}
                            {tag}
                        </DialogTitle>
                        <DialogDescription title={subtitle} className="mt-1 truncate text-xs">
                            {subtitle}
                        </DialogDescription>
                    </div>
                </div>
            </DialogHeader>
            <Tabs
                value={String(tab)}
                onValueChange={(value) => setTab(Number(value))}
                className="mt-3 compact:mt-2 min-h-0 gap-0"
            >
                <TabsHeader className="overflow-x-auto px-4 sm:px-7 compact:sm:px-5 compact:min-h-10">
                    <TabsList variant="line" aria-label={title} className="gap-4 sm:gap-6">
                        {tabs.map((label, index) => (
                            <TabsTrigger
                                key={index}
                                value={String(index)}
                                className="px-0 after:bg-primary data-active:text-primary data-active:hover:text-primary dark:data-active:text-primary"
                            >
                                {label}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </TabsHeader>
                {tabs.map((_, index) => (
                    <TabsContent
                        key={index}
                        value={String(index)}
                        className="min-h-0 overflow-y-auto px-4 py-5 sm:px-7 sm:py-6 compact:sm:p-5"
                    >
                        {tab === index ? children : null}
                    </TabsContent>
                ))}
            </Tabs>
        </>
    )
}
export function Metric({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) {
    return (
        <Card className="min-w-0 bg-muted/55 ring-0 compact:[--card-spacing:--spacing(3)]">
            <CardContent>
                <div className="text-xs font-medium text-muted-foreground">{label}</div>
                <div className="mt-2 break-words text-xl font-semibold leading-6 tabular-nums">{value}</div>
                {note != null && <div className="mt-1.5 text-xs text-muted-foreground">{note}</div>}
            </CardContent>
        </Card>
    )
}
export function LinkButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
    return (
        <Button variant="link" size="sm" className="px-0 text-xs" type="button" onClick={onClick}>
            {children}
            <ChevronRight className="size-3.5" />
        </Button>
    )
}
export function useClock(clock: PipelineGraph['clock']) {
    const [now, setNow] = useState(Date.now)
    useEffect(() => {
        if (!clock || clock.endedAt) return
        setNow(Date.now())
        const id = setInterval(() => setNow(Date.now()), 1000)
        return () => clearInterval(id)
    }, [clock?.startedAt, clock?.endedAt])
    return totalTime(clock, now)
}
export function ClockRange({ clock, copy }: { clock: PipelineGraph['clock']; copy: Copy }) {
    if (!clock) return null
    const day = (d: string) => new Date(d).toDateString()
    return (
        <span className="tabular-nums">
            {stamp(clock.startedAt, copy.locale, true)} →{' '}
            {clock.endedAt
                ? stamp(clock.endedAt, copy.locale, day(clock.startedAt) !== day(clock.endedAt))
                : copy.t.now}
        </span>
    )
}
export function ClockButton({ graph, copy, onClick }: { graph: PipelineGraph; copy: Copy; onClick: () => void }) {
    const time = useClock(graph.clock)
    const duration = elapsed(time?.ms, copy, !graph.clock?.endedAt)
    return (
        <Tooltip disableHoverableContent>
            <TooltipTrigger asChild>
                <Button
                    variant="ghost"
                    size="sm"
                    type="button"
                    className="h-auto shrink-0 gap-1.5 px-0 text-primary hover:text-primary"
                    aria-label={copy.t.elapsedTotal + ' ' + duration}
                    aria-haspopup="dialog"
                    onClick={onClick}
                >
                    <Clock3 className="size-4" aria-hidden />
                    <strong className="text-base tabular-nums">{duration}</strong>
                </Button>
            </TooltipTrigger>
            <TooltipContent
                side="bottom"
                align="start"
                sideOffset={6}
                collisionPadding={8}
                className="flex-col items-start gap-1 leading-5"
            >
                <div className="flex flex-wrap items-baseline gap-x-2">
                    <strong className="font-semibold">{copy.t.elapsedTotal}</strong>
                    {time && <ClockRange clock={graph.clock} copy={copy} />}
                </div>
                <span className="opacity-85">{time ? copy.t.wholeRun : copy.t.unknownClock}</span>
            </TooltipContent>
        </Tooltip>
    )
}
