import { Badge, Card, CardHeader, CardTitle, CardContent, Progress } from '@xpert-ai/shadcn-ui'
import type { PipelineGraph } from './bridge'
import type { PipelineTexts } from './i18n'

export function PipelineModelBudget({
    budget,
    locale,
    t
}: {
    budget: NonNullable<PipelineGraph['statistics']>['nativeModelBudget']
    locale: string
    t: PipelineTexts
}) {
    if (!budget) return null
    const number = new Intl.NumberFormat(locale)
    const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 })
    const limits = [
        {
            label: t.modelCalls,
            used: budget.calls,
            limit: budget.policy.maxCalls,
            detail: t.budgetHeldCalls,
            count: budget.heldCalls,
            warn: budget.heldCalls > 0
        },
        {
            label: t.budgetCommittedTokens,
            used: budget.chargedAndReservedTokens,
            limit: budget.policy.maxTokens,
            detail: t.budgetActualTokens,
            count: budget.actualTokens,
            warn: false
        }
    ]
    return (
        <Card className="mt-5 min-w-0 gap-3 compact:mt-4 compact:[--card-spacing:--spacing(3)]">
            <CardHeader className="gap-1.5">
                <CardTitle className="text-sm">{t.modelBudget}</CardTitle>
                <p className="text-xs leading-5 text-muted-foreground">{t.modelBudgetHint}</p>
                {budget.admissionBlocked && (
                    <p className="text-sm font-medium text-destructive" role="alert">
                        {t.budgetBlocked}
                    </p>
                )}
            </CardHeader>
            <CardContent className="grid gap-5 text-xs tabular-nums md:grid-cols-2 md:gap-8">
                {limits.map(({ label, used, limit, detail, count, warn }) => {
                    const fraction = limit > 0 ? used / limit : null
                    return (
                        <div key={label} className="min-w-0 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-medium">{label}</span>
                                <Badge variant="secondary">
                                    {fraction == null ? t.unavailableMetric : percent.format(fraction)}
                                </Badge>
                            </div>
                            <p className="text-muted-foreground">
                                <strong className="text-base font-semibold text-foreground">
                                    {number.format(used)}
                                </strong>{' '}
                                / {number.format(limit)}
                            </p>
                            {fraction != null && (
                                <Progress
                                    value={Math.min(100, fraction * 100)}
                                    aria-valuenow={Math.min(100, fraction * 100)}
                                    aria-label={label}
                                    aria-valuetext={percent.format(fraction)}
                                    className="h-2 rounded-sm"
                                />
                            )}
                            <div className="flex flex-wrap items-center justify-between gap-1 text-muted-foreground">
                                {detail}
                                <span className={warn ? 'font-medium text-warning' : 'font-medium text-foreground'}>
                                    {number.format(count)}
                                </span>
                            </div>
                        </div>
                    )
                })}
            </CardContent>
        </Card>
    )
}
