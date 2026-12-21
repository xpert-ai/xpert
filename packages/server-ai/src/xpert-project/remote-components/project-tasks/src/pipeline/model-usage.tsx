import { useState } from 'react'
import { Activity, Boxes, Database, Info, Layers, Zap } from '@/icons/hugeicons'
import {
    Avatar,
    AvatarFallback,
    AvatarImage,
    Badge,
    Card,
    CardContent,
    CardHeader,
    CardTitle,
    Progress,
    Separator,
    Table,
    TableBody,
    TableHead,
    TableRow,
    TableHeader,
    TableCell,
    ToggleGroup,
    ToggleGroupItem
} from '@xpert-ai/shadcn-ui'
import { type Copy, type Dashboard, fmt } from './cycle-metrics'
import {
    modelShares,
    perDelivery,
    providerAsset,
    tokenParts,
    type Usage,
    type UsageMeasure,
    type UsageModel
} from './model-metrics'

function formatters({ locale, t }: Copy) {
    const number = new Intl.NumberFormat(locale, { maximumFractionDigits: 10 })
    const short = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 })
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
    return {
        value: (x: number | null) => (x == null ? t.unavailableMetric : number.format(x)),
        compact: (x: number | null) => (x == null ? t.unavailableMetric : short.format(x)),
        percentage: (x: number | null) => (x == null ? t.unavailableMetric : percent.format(x))
    }
}

export function ModelAvatar({ model, locale, small = false }: { model: UsageModel; locale: string; small?: boolean }) {
    const [large, setLarge] = useState(false)
    const origin = typeof window === 'undefined' ? '' : window.location.origin
    const src = providerAsset(origin, model.provider, locale, large)
    return (
        <Avatar
            className={
                small
                    ? 'size-4 rounded-sm bg-background after:hidden dark:bg-foreground/90'
                    : 'size-9 compact:size-8 rounded-lg border bg-background p-1.5 after:hidden dark:bg-foreground/90'
            }
            aria-hidden
        >
            {src && (
                <AvatarImage
                    src={src}
                    referrerPolicy="no-referrer"
                    alt=""
                    className="rounded-none object-contain"
                    onLoadingStatusChange={(state) => {
                        if (state === 'error' && !large) setLarge(true)
                    }}
                />
            )}
            <AvatarFallback className="rounded-none bg-transparent text-muted-foreground dark:text-background">
                <Boxes className="size-4" />
            </AvatarFallback>
        </Avatar>
    )
}
function ModelIdentity({ model, locale }: { model: UsageModel; locale: string }) {
    return (
        <div className="flex min-w-0 items-center gap-2.5">
            <ModelAvatar model={model} locale={locale} />
            <div className="min-w-0">
                <div className="truncate text-sm font-medium" title={model.model}>
                    {model.model}
                </div>
                <div className="truncate text-xs text-muted-foreground" title={model.provider}>
                    {model.provider}
                </div>
            </div>
        </div>
    )
}

function TokenBreakdown({ usage, copy }: { usage: Usage; copy: Copy }) {
    const { t } = copy
    const { value, compact, percentage } = formatters(copy)
    const parts = tokenParts(usage)
    const breakdown = [
        { label: t.inputTokens, color: 'bg-primary', amount: usage.inputTokens, fraction: parts?.input },
        { label: t.outputTokens, color: 'bg-chart-2', amount: usage.outputTokens, fraction: parts?.output }
    ]
    if (parts?.other && usage.totalTokens) {
        breakdown.push({
            label: t.otherTokens,
            color: 'bg-muted',
            amount: parts.other,
            fraction: parts.other / usage.totalTokens
        })
    }
    return (
        <Card className="min-w-0 justify-center compact:[--card-spacing:--spacing(3)]">
            <CardContent className="flex flex-wrap items-center justify-around gap-5 tabular-nums compact:gap-3">
                <div className="relative size-36 shrink-0 compact:size-32">
                    <svg
                        viewBox="0 0 108 108"
                        aria-hidden
                        className="size-full -rotate-90 fill-none stroke-current"
                        strokeWidth="9"
                    >
                        <circle cx="54" cy="54" r="48" className="text-muted" />
                        {parts && (
                            <>
                                <circle
                                    cx="54"
                                    cy="54"
                                    r="48"
                                    pathLength="100"
                                    className="text-primary"
                                    strokeDasharray={parts.input * 100 + ' 100'}
                                />
                                <circle
                                    cx="54"
                                    cy="54"
                                    r="48"
                                    pathLength="100"
                                    className="text-chart-2"
                                    strokeDasharray={parts.output * 100 + ' 100'}
                                    strokeDashoffset={-parts.input * 100}
                                />
                            </>
                        )}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
                        <span className="text-xs text-muted-foreground">{t.totalTokens}</span>
                        <strong
                            className="text-lg font-semibold tracking-tight text-primary"
                            title={value(usage.totalTokens)}
                        >
                            {compact(usage.totalTokens)}
                        </strong>
                    </div>
                </div>
                <dl className="min-w-44 flex-1 space-y-3 text-sm">
                    {breakdown.map(({ label, color, amount, fraction }) => (
                        <div key={label} className="flex flex-wrap items-baseline justify-between gap-1">
                            <dt className="flex items-center gap-2 text-xs text-muted-foreground">
                                <i className={'size-2 shrink-0 rounded-sm ' + color} />
                                {label}
                            </dt>
                            <dd className="inline-flex flex-wrap items-baseline justify-end gap-x-2 font-semibold">
                                {value(amount)}
                                {fraction != null && (
                                    <span className="min-w-[4.25rem] text-right text-xs font-normal text-muted-foreground">
                                        {percentage(fraction)}
                                    </span>
                                )}
                            </dd>
                        </div>
                    ))}
                    <Separator />
                    <div className="flex items-center justify-between gap-2">
                        <dt className="text-xs text-muted-foreground">{t.totalTokens}</dt>
                        <dd className="font-semibold">{value(usage.totalTokens)}</dd>
                    </div>
                </dl>
            </CardContent>
        </Card>
    )
}

function ModelDistribution({ usage, copy }: { usage: Usage; copy: Copy }) {
    const [measure, setMeasure] = useState<UsageMeasure>('totalTokens')
    const { value, percentage } = formatters(copy)
    const { t, locale } = copy
    const columns = [
        { key: 'calls', title: t.modelCalls },
        { key: 'inputTokens', title: t.inputTokens },
        { key: 'outputTokens', title: t.outputTokens },
        { key: 'totalTokens', title: t.totalTokens }
    ] as const
    return (
        <Card className="min-w-0 gap-3 compact:[--card-spacing:--spacing(3)]">
            <CardHeader className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                    {t.modelDistribution}
                    <Badge variant="secondary">{usage.byModel.length}</Badge>
                </CardTitle>
                <ToggleGroup
                    type="single"
                    size="sm"
                    variant="outline"
                    aria-label={t.measure}
                    value={measure}
                    onValueChange={(key) => {
                        if (key === 'calls' || key === 'totalTokens') setMeasure(key)
                    }}
                >
                    <ToggleGroupItem
                        value="totalTokens"
                        className="text-xs data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
                    >
                        {t.tokenShare}
                    </ToggleGroupItem>
                    <ToggleGroupItem
                        value="calls"
                        className="text-xs data-[state=on]:bg-primary/10 data-[state=on]:text-primary"
                    >
                        {t.callShare}
                    </ToggleGroupItem>
                </ToggleGroup>
            </CardHeader>
            <CardContent>
                <Table className="text-xs tabular-nums max-md:block">
                    <TableHeader className="max-md:sr-only">
                        <TableRow className="hover:bg-transparent">
                            <TableHead className="min-w-36 pl-0 text-muted-foreground">{t.modelProvider}</TableHead>
                            <TableHead className="min-w-40 text-muted-foreground">
                                {measure === 'calls' ? t.callShare : t.tokenShare}
                            </TableHead>
                            {columns.map(({ title: label }) => (
                                <TableHead key={label} className="text-right text-muted-foreground last:pr-0">
                                    {label}
                                </TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>
                    <TableBody className="max-md:block">
                        {modelShares(usage, measure).map(({ model, share }) => (
                            <TableRow
                                key={JSON.stringify([model.provider, model.model])}
                                className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-2 max-md:py-3 max-md:last:pb-0 md:[&_td]:py-3 compact:md:[&_td]:py-2"
                            >
                                <TableCell className="max-md:col-span-2 max-md:p-0 md:max-w-52 pl-0">
                                    <ModelIdentity model={model} locale={locale} />
                                </TableCell>
                                <TableCell className="max-md:col-span-2 max-md:p-0">
                                    <div className="flex items-center gap-2">
                                        {share != null && (
                                            <Progress
                                                className="h-2 rounded-sm"
                                                value={share * 100}
                                                aria-valuenow={share * 100}
                                                aria-label={model.model}
                                                aria-valuetext={percentage(share)}
                                            />
                                        )}
                                        <span className="ml-auto min-w-12 text-right font-medium">
                                            {percentage(share)}
                                        </span>
                                    </div>
                                </TableCell>
                                {columns.map(({ key, title }) => (
                                    <TableCell
                                        key={key}
                                        className="last:pr-0 last:font-semibold max-md:whitespace-normal max-md:p-0 max-md:break-words md:text-right"
                                    >
                                        <span className="block text-muted-foreground font-normal md:hidden" aria-hidden>
                                            {title}
                                        </span>
                                        {value(model[key])}
                                    </TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            </CardContent>
        </Card>
    )
}

export function PipelineModelUsage({ usage, locale, t, scopeNote }: { usage?: Usage; scopeNote?: string } & Copy) {
    if (!usage) return <p className="text-sm text-muted-foreground">{t.noLinkedModelUsage}</p>
    const copy = { locale, t }
    const { value } = formatters(copy)
    const metrics = [
        { label: t.modelCalls, n: usage.calls, Icon: Activity },
        {
            label: t.tokensPerCall,
            n: usage.totalTokens == null || !usage.calls ? null : Math.round(usage.totalTokens / usage.calls),
            Icon: Layers
        },
        { label: t.chargedPoints, n: usage.chargedPoints, Icon: Zap },
        { label: t.unpricedCalls, n: usage.unpricedCalls, Icon: Database }
    ]
    return (
        <section aria-label={t.modelUsage} className="space-y-4 compact:space-y-3">
            {usage.calls ? (
                <>
                    <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-[1.25fr_1fr]">
                        <TokenBreakdown usage={usage} copy={copy} />
                        <div className="grid min-w-0 grid-cols-2 gap-2">
                            {metrics.map(({ label, n, Icon }) => (
                                <Card
                                    key={label}
                                    className="justify-center bg-muted/55 ring-0 compact:[--card-spacing:--spacing(3)]"
                                >
                                    <CardContent>
                                        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                            <Icon className="size-3.5 shrink-0" />
                                            {label}
                                        </div>
                                        <p className="mt-1 break-words text-xl font-semibold tabular-nums compact:text-lg">
                                            {value(n)}
                                        </p>
                                    </CardContent>
                                </Card>
                            ))}
                        </div>
                    </div>
                    {usage.byModel.length > 0 && <ModelDistribution usage={usage} copy={copy} />}
                </>
            ) : (
                <p className="py-4 text-muted-foreground">{t.noLinkedModelUsage}</p>
            )}
            <div className="flex flex-wrap items-start gap-2 text-xs leading-5 text-muted-foreground">
                <Info className="mt-0.5 size-4 shrink-0" />
                <div className="min-w-0 flex-1">
                    <span className="mr-2 font-medium text-foreground">
                        {t.modelUsageCoverage} {usage.executionsWithRecords} / {usage.requestedExecutions}
                    </span>
                    {t.modelUsageHint} {scopeNote}
                    {(usage.truncated || usage.rejectedRecords > 0) && (
                        <p className="text-warning">{t.modelUsageIncomplete}</p>
                    )}
                </div>
            </div>
        </section>
    )
}

export function DeliveryUsage({ result, copy }: { result: Dashboard; copy: Copy }) {
    const {
        dashboard: { deliveredUsage: usage, cycles }
    } = result
    const { t, locale } = copy
    const count = cycles.filter((c) => c.state === 'completed').length
    const average = perDelivery(usage, count)
    const { compact, percentage, value } = formatters(copy)
    return (
        <Card className="mt-5 min-w-0 gap-3 compact:mt-4 compact:[--card-spacing:--spacing(3)]">
            <CardHeader className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                    <CardTitle className="text-sm">{t.completeTokens}</CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                        {fmt(t.allDeliveries, { count })} · {t.usageNote}
                    </p>
                </div>
                <strong className="text-xl font-semibold tabular-nums text-primary" title={value(average)}>
                    {compact(average)}
                </strong>
            </CardHeader>
            {average != null ? (
                <CardContent className="space-y-3">
                    {modelShares(usage, 'totalTokens').map(({ model, share }) => (
                        <div
                            key={JSON.stringify([model.provider, model.model])}
                            className="grid grid-cols-[minmax(6rem,30%)_1fr_auto] items-center gap-3 text-xs"
                        >
                            <ModelIdentity model={model} locale={locale} />
                            {share == null ? (
                                <span />
                            ) : (
                                <Progress
                                    value={share * 100}
                                    aria-label={model.model}
                                    aria-valuenow={share * 100}
                                    aria-valuetext={percentage(share)}
                                    className="h-2 rounded-sm"
                                />
                            )}
                            <span className="min-w-16 text-right font-medium tabular-nums">
                                {model.totalTokens != null ? compact(model.totalTokens / count) : t.unavailableMetric}
                            </span>
                        </div>
                    ))}
                </CardContent>
            ) : (
                count > 0 && <CardContent className="text-xs text-muted-foreground">{t.notEnoughLedger}</CardContent>
            )}
        </Card>
    )
}
