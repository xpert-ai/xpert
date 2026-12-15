import { isValidElement, useEffect, useState, type ReactElement, type ReactNode } from 'react'
import {
    Button,
    Input,
    Label,
    Switch,
    Textarea,
    Skeleton,
    Select,
    SelectContent,
    SelectValue,
    SelectItem,
    SelectTrigger
} from '@xpert-ai/shadcn-ui'
import { Check, Info, Search, type RoundedIcon, ArrowDown, ArrowUp, Trash2, RefreshCw } from '@/icons/hugeicons'
import { z } from 'zod'
import { load } from './model'
import { useText } from './i18n'

export function useData<S extends z.ZodTypeAny>(key: string, schema: S, params: object = {}, active = true) {
    const [retry, again] = useState(0)
    const query = JSON.stringify([key, params, retry])
    const [state, set] = useState<{ query: string; value?: z.output<S>; failed?: boolean }>()
    useEffect(() => {
        let alive = true
        if (active)
            void load(key, schema, params)
                .then((value) => alive && set({ query, value }))
                .catch(() => alive && set({ query, failed: true }))
        return () => {
            alive = false
        }
    }, [query, active])
    const current = state?.query === query ? state : null
    return {
        data: current?.value,
        loading: active && !current,
        error: current?.failed,
        retry: () => again((n) => n + 1)
    }
}
export function Pending({ state }: { state: { loading: boolean; error?: boolean; retry: () => void } }) {
    const { t } = useText()
    return state.loading ? (
        <Skeleton className="h-10 w-full" />
    ) : state.error ? (
        <div role="alert" className="flex items-center gap-2 text-destructive">
            {t('loadFailed')}
            <Button variant="outline" onClick={state.retry}>
                <RefreshCw />
                {t('retry')}
            </Button>
        </div>
    ) : null
}
export function Field({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return (
        <div className="grid min-w-0 grid-cols-1 content-start gap-2">
            <Label className="leading-normal">{title}</Label>
            {children}
            {hint && <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p>}
        </div>
    )
}
export function Group({
    title,
    children,
    action,
    icon: Icon
}: {
    title: ReactNode
    children: ReactNode
    action?: ReactNode
    icon?: RoundedIcon
}) {
    return (
        <section className="grid min-w-0 grid-cols-1 gap-4 border-t pt-5 first:border-t-0 first:pt-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-base font-semibold">
                    {Icon && <Icon className="size-4 text-info" />}
                    {title}
                </h3>
                {action}
            </div>
            {children}
        </section>
    )
}
export function Hint({ children }: { children: ReactNode }) {
    return (
        <div className="flex items-start gap-2.5 rounded-lg bg-info/5 px-3.5 py-3 text-sm leading-relaxed text-foreground/80">
            <Info className="mt-1 size-4 shrink-0 text-info" />
            <div className="min-w-0">{children}</div>
        </div>
    )
}
export function Empty({ icon: Icon, children }: { icon: RoundedIcon; children: ReactNode }) {
    return (
        <div className="grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-7 text-center text-sm text-muted-foreground">
            <Icon className="size-6" />
            {children}
        </div>
    )
}
export function Find({
    title,
    query,
    set,
    autoFocus
}: {
    title: string
    query: string
    set: (query: string) => void
    autoFocus?: boolean
}) {
    return (
        <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
                className="h-9 pl-9"
                autoFocus={autoFocus}
                aria-label={title}
                placeholder={title}
                value={query}
                onChange={(e) => set(e.target.value)}
            />
        </div>
    )
}
export function Toggle({
    title,
    value,
    set,
    disabled,
    icon: Icon,
    badge,
    hint
}: {
    title: string
    value: boolean
    set: (v: boolean) => void
    disabled?: boolean
    icon?: RoundedIcon | ReactElement<unknown>
    badge?: ReactNode
    hint?: string
}) {
    return (
        <Label className="flex min-h-9 items-center gap-3 leading-normal">
            {Icon && (
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-foreground/80">
                    {isValidElement(Icon) ? Icon : <Icon className="size-5" />}
                </span>
            )}
            <span className="grid min-w-0 flex-1 gap-1">
                <span className="flex flex-wrap items-center gap-2 font-medium">
                    {title}
                    {badge}
                </span>
                {hint && <span className="text-sm leading-relaxed font-normal text-muted-foreground">{hint}</span>}
            </span>
            <Switch
                className="data-checked:bg-info"
                aria-label={title}
                checked={value}
                disabled={disabled}
                onCheckedChange={set}
            />
        </Label>
    )
}
export function Text({
    title,
    value,
    set,
    area = false,
    hint
}: {
    title: string
    value: string
    set: (v: string) => void
    area?: boolean
    hint?: string
}) {
    return (
        <Field title={title} hint={hint}>
            {area ? (
                <Textarea
                    rows={4}
                    className="min-h-24 resize-y px-3 py-2.5 leading-relaxed"
                    aria-label={title}
                    value={value}
                    onChange={(e) => set(e.target.value)}
                />
            ) : (
                <Input className="h-9" aria-label={title} value={value} onChange={(e) => set(e.target.value)} />
            )}
        </Field>
    )
}
export function Num({
    title,
    value,
    set,
    min,
    max,
    step = 1
}: {
    title: string
    value: number
    set: (n: number) => void
    min?: number
    max?: number
    step?: number
}) {
    return (
        <Field title={title}>
            <Input
                className="h-9 tabular-nums"
                type="number"
                step={step}
                min={min}
                max={max}
                value={Number.isFinite(value) ? value : ''}
                aria-label={title}
                onChange={(e) => set(e.target.valueAsNumber)}
            />
        </Field>
    )
}
export function Choice({
    title,
    value,
    set,
    options,
    empty,
    description,
    icon,
    disabled
}: {
    title: string
    value?: string | null
    set: (v: string) => void
    options: [string, string][]
    empty?: string
    description?: string
    icon?: (key: string) => ReactNode
    disabled?: boolean
}) {
    const { t } = useText()
    const choices: [string, string][] = [...options]
    if (value && !options.some(([v]) => v === value)) choices.unshift([value, value + ' · ' + t('unavailable')])
    const selected = choices.findIndex(([id]) => id === value)
    const select = (
        <Select
            disabled={disabled}
            value={selected < 0 ? (empty ? 'clear' : '') : String(selected)}
            onValueChange={(id) => {
                if (id === 'clear') set('')
                else if (id && choices[Number(id)]) set(choices[Number(id)][0])
            }}
        >
            <SelectTrigger aria-label={title} className="w-full min-w-0 data-[size=default]:h-9">
                <SelectValue placeholder={t('choose')} />
            </SelectTrigger>
            <SelectContent position="popper" align="start">
                {empty && (
                    <SelectItem value="clear" textValue={empty}>
                        {icon?.('')}
                        {empty}
                    </SelectItem>
                )}
                {choices.map(([key, name], i) => (
                    <SelectItem key={key} value={String(i)} textValue={name}>
                        {icon?.(key)}
                        {name}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
    if (!description) return <Field title={title}>{select}</Field>
    return (
        <div className="grid grid-cols-1 items-center gap-3 @md:grid-cols-2 @md:gap-5">
            <div className="grid gap-1">
                <h3 className="text-base font-semibold">{title}</h3>
                <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
            </div>
            {select}
        </div>
    )
}
export function Sort({
    i,
    n,
    onMove,
    remove
}: {
    i: number
    n: number
    onMove: (to: number) => void
    remove: () => void
}) {
    const { t } = useText()
    return (
        <div className="flex items-center text-muted-foreground">
            <Button size="icon" variant="ghost" aria-label={t('moveUp')} disabled={!i} onClick={() => onMove(i - 1)}>
                <ArrowUp />
            </Button>
            <Button
                size="icon"
                variant="ghost"
                aria-label={t('moveDown')}
                disabled={i >= n - 1}
                onClick={() => onMove(i + 1)}
            >
                <ArrowDown />
            </Button>
            <Button
                size="icon"
                variant="ghost"
                className="hover:bg-destructive/10 hover:text-destructive"
                aria-label={t('remove')}
                onClick={remove}
            >
                <Trash2 />
            </Button>
        </div>
    )
}
export function Checks({
    items,
    value,
    set,
    icon
}: {
    icon?: (key: string) => ReactNode
    items: [string, string][]
    value: string[]
    set: (v: string[]) => void
}) {
    const { t } = useText()
    const [q, search] = useState('')
    const all = [...items, ...value.filter((k) => !items.some(([id]) => id === k)).map((k): [string, string] => [k, k])]
    const filtered = all.filter(([, l]) => l.toLowerCase().includes(q.trim().toLowerCase()))
    return (
        <div className="grid min-w-0 gap-2">
            {all.length > 8 && <Find title={t('search')} query={q} set={search} />}
            <div className="flex max-h-60 flex-wrap gap-2 overflow-auto">
                {filtered.map(([id, l]) => (
                    <Button
                        key={id}
                        size="sm"
                        aria-pressed={value.includes(id)}
                        variant="outline"
                        className="h-auto min-h-8 max-w-full rounded-lg py-1.5 whitespace-normal aria-pressed:border-info/35 aria-pressed:bg-info/10 aria-pressed:text-info hover:aria-pressed:bg-info/15"
                        onClick={() => set(value.includes(id) ? value.filter((k) => k !== id) : [...value, id])}
                    >
                        {value.includes(id) && <Check />}
                        {icon?.(id)}
                        {l}
                    </Button>
                ))}
                {!filtered.length && (
                    <span className="text-muted-foreground">{t(all.length ? 'noMatches' : 'noOptions')}</span>
                )}
            </div>
        </div>
    )
}
