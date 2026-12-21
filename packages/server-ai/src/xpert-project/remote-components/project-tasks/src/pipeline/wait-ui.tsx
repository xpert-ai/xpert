import type { ReactNode } from 'react'
import { CircleHelp, Info } from '@/icons/hugeicons'
import {
    Badge,
    Button,
    Card,
    CardContent,
    CardHeader,
    CardTitle,
    Popover,
    PopoverContent,
    PopoverTrigger,
    Progress
} from '@xpert-ai/shadcn-ui'
import type { Copy } from './cycle-metrics'
import { waitDuration } from './wait-metrics'

export function WaitCard({
    icon,
    title,
    scope,
    help,
    pending,
    pendingLabel,
    children,
    footer
}: {
    icon: ReactNode
    title: string
    scope: string
    help: string
    pending: number
    pendingLabel: string
    children: ReactNode
    footer: ReactNode
}) {
    return (
        <Card className="mt-4 min-w-0 gap-4 tabular-nums compact:gap-3 compact:[--card-spacing:--spacing(4)]">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                    <span
                        className="grid size-7 place-items-center rounded-md bg-primary/10 text-primary [&_svg]:size-4"
                        aria-hidden
                    >
                        {icon}
                    </span>
                    {title}
                    <Popover>
                        <PopoverTrigger asChild>
                            <Button
                                variant="ghost"
                                size="icon-sm"
                                className="-mx-1 size-6 text-muted-foreground"
                                aria-label={help}
                            >
                                <CircleHelp className="size-4" />
                            </Button>
                        </PopoverTrigger>
                        <PopoverContent aria-label={help} align="start" className="max-w-[80vw] p-3 text-xs leading-5">
                            {scope}
                        </PopoverContent>
                    </Popover>
                </CardTitle>
                <Badge variant="secondary" className={pending ? 'bg-warning/10 text-warning' : 'text-muted-foreground'}>
                    <span className="size-1.5 rounded-full bg-current" aria-hidden />
                    {pendingLabel} {pending}
                </Badge>
            </CardHeader>
            <CardContent className="grid min-w-0 items-center gap-4 text-sm md:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] md:gap-6">
                {children}
            </CardContent>
            <CardContent>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t pt-3 text-xs text-muted-foreground">
                    {footer}
                </div>
            </CardContent>
        </Card>
    )
}

export function WaitBars({ series, copy }: { series: { label: string; ms: number | null }[]; copy: Copy }) {
    const peak = Math.max(0, ...series.map((row) => row.ms ?? 0))
    return (
        <dl className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-4 border-t pt-4 text-xs md:border-l md:border-t-0 md:pl-6 md:pt-0 compact:gap-y-3">
            {series.map(({ label, ms }, index) => {
                const width = peak && ms != null ? (100 * ms) / peak : 0
                const text = waitDuration(ms, copy)
                return (
                    <div key={label} className="contents">
                        <dt className="text-muted-foreground">{label}</dt>
                        <dd className="col-span-2 grid grid-cols-subgrid items-center">
                            {ms == null || peak === 0 ? (
                                <span />
                            ) : (
                                <Progress
                                    className={
                                        'h-2 rounded-sm ' +
                                        (index === series.length - 1
                                            ? ''
                                            : '[&_[data-slot=progress-indicator]]:bg-primary/50')
                                    }
                                    aria-hidden
                                    value={width}
                                />
                            )}
                            <span
                                className={
                                    ms == null ? 'text-right text-muted-foreground' : 'text-right text-sm font-semibold'
                                }
                            >
                                {text}
                            </span>
                        </dd>
                    </div>
                )
            })}
        </dl>
    )
}

export function WaitNote({ children, warning = false }: { children: ReactNode; warning?: boolean }) {
    return (
        <span className={'inline-flex items-center gap-1.5 ' + (warning ? 'text-warning' : '')}>
            <Info className="size-3.5 shrink-0" aria-hidden />
            {children}
        </span>
    )
}
