import {
    Badge,
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Toggle,
    Tooltip,
    TooltipContent,
    TooltipTrigger
} from '@xpert-ai/shadcn-ui'
import { Activity, AlertCircle, CircleHelp, Layers, ListFilter, Search } from '@/icons/hugeicons'
import type { Labels } from './labels'
import { filters, groups, type Options, type Snapshot } from './model'

export function Toolbar({
    t,
    options,
    counts,
    detail,
    update,
    regroup
}: {
    t: Labels
    options: Options
    counts?: Snapshot
    detail: boolean
    update: (patch: Partial<Options>) => void
    regroup: (value: string) => void
}) {
    const { q, filter, group, compact, history } = options
    return (
        <div className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
            <InputGroup className={'min-w-32 flex-1 bg-muted/35 ' + (compact || detail ? '' : 'md:max-w-sm')}>
                <InputGroupInput
                    type="search"
                    maxLength={160}
                    placeholder={t.Search}
                    aria-label={t.Search}
                    value={q}
                    onChange={(event) => update({ q: event.target.value })}
                />
                <InputGroupAddon>
                    <Search />
                </InputGroupAddon>
            </InputGroup>
            {!history && !detail && !compact && (
                <div className="flex flex-wrap items-center gap-1.5 text-xs tabular-nums max-md:order-last max-md:basis-full md:pl-1">
                    <Tooltip>
                        <TooltipTrigger aria-label={t.ActiveHint}>
                            <Badge variant="ghost" className="h-7 gap-1.5 rounded-full px-1.5">
                                <Activity className="text-info" />
                                {t.ActiveCount} {counts?.active ?? '—'}
                            </Badge>
                        </TooltipTrigger>
                        <TooltipContent>{t.ActiveHint}</TooltipContent>
                    </Tooltip>
                    {(['attention', 'unknown'] as const).map((k) => (
                        <Toggle
                            key={k}
                            size="sm"
                            variant="outline"
                            pressed={filter === k}
                            className="gap-1.5 rounded-full px-2 text-xs data-[state=on]:border-primary data-[state=on]:bg-primary/5"
                            onPressedChange={(on) => update({ filter: on ? k : 'all' })}
                        >
                            {k === 'attention' ? (
                                <AlertCircle className="text-warning" />
                            ) : (
                                <CircleHelp className="text-muted-foreground" />
                            )}
                            {t.FilterBy[k]} {counts?.[k] ?? '—'}
                        </Toggle>
                    ))}
                </div>
            )}
            <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                {!compact && !detail && (
                    <Select value={group} onValueChange={regroup}>
                        <SelectTrigger
                            aria-label={t.Group}
                            aria-description={t.GroupBy[group]}
                            title={t.GroupBy[group]}
                            className="max-w-full max-sm:[&_[data-slot=select-value]]:hidden!"
                        >
                            <Layers className="text-muted-foreground" />
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent position="popper" align="end">
                            {groups.map((k) => (
                                <SelectItem key={k} value={k}>
                                    {t.GroupBy[k]}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                )}
                <Select
                    value={filter}
                    onValueChange={(value) => update({ filter: filters.find((k) => k === value) ?? 'all' })}
                >
                    <SelectTrigger
                        aria-label={t.Filter}
                        aria-description={t.FilterBy[filter]}
                        title={t.FilterBy[filter]}
                        className={
                            'max-w-full ' +
                            (!compact && !detail ? 'max-[360px]:[&_[data-slot=select-value]]:hidden! ' : '') +
                            (filter !== 'all' ? 'border-primary bg-primary/5' : '')
                        }
                    >
                        <ListFilter className="text-muted-foreground" />
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent position="popper" align="end">
                        {filters
                            .filter((k) => !history || !['running', 'waiting', 'unknown'].includes(k))
                            .map((k) => (
                                <SelectItem key={k} value={k}>
                                    {t.FilterBy[k]}
                                </SelectItem>
                            ))}
                    </SelectContent>
                </Select>
            </div>
        </div>
    )
}
