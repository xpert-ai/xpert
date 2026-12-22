import { llmRole, type Role } from './model-role'
import { useId, useState, type ReactNode } from 'react'
import { z } from 'zod'
import {
    Avatar,
    AvatarImage,
    AvatarFallback,
    Badge,
    Button,
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
    Label,
    Popover,
    PopoverContent,
    PopoverTrigger
} from '@xpert-ai/shadcn-ui'
import {
    Boxes,
    Brain,
    ChevronDown,
    ChevronRight,
    Code,
    Eye,
    Layers,
    Link,
    ScanText,
    Video,
    Wrench,
    Zap
} from '@/icons/hugeicons'

type Translate = (
    key:
        | 'modelContext'
        | 'modelVision'
        | 'modelParallel'
        | 'modelTools'
        | 'modelReasoning'
        | 'modelStructured'
        | 'modelVideo'
        | 'modelStreaming'
        | 'otherModelProviders'
        | 'unavailable'
        | 'chooseModel'
        | 'searchModels'
        | 'modelProviders'
        | 'allModelProviders'
        | 'section.models'
        | 'inheritPrimary'
        | 'followPrimary'
        | 'followSecondary'
        | 'followReasoning'
        | 'noMatchingModels'
        | 'noAvailableModels'
) => string

export const display = z.object({
    provider: z.object({ id: z.string(), label: z.string(), iconUrl: z.string().nullish().catch(undefined) }).nullish(),
    connectionName: z.string().nullish(),
    features: z.array(z.string()).nullish(),
    contextWindow: z.number().positive().nullish()
})
type Display = z.output<typeof display>
export type { Role } from './model-role'
export const roleLabels = {
    primary: 'followPrimary',
    secondary: 'followSecondary',
    reasoning: 'followReasoning'
} as const
type Option = {
    id: string
    label: string
    model?: string
    display?: Display
}

export type CatalogEntry = {
    defaultRoles?: Role[]
    id: string
    label: string
    model: string
    copilotId: string
    display: Display
}

export function distinguishConnections(items: CatalogEntry[], fallback: string) {
    // A provider can expose the same model through multiple unnamed connections.
    const rows = new Map<string, CatalogEntry[]>()
    for (const item of items) {
        const key = JSON.stringify([item.display.provider?.id, item.label, item.display.connectionName?.trim() || ''])
        const group = rows.get(key) ?? []
        group.push(item)
        rows.set(key, group)
    }
    for (const group of rows.values()) {
        if (group.length < 2) continue
        const connections = new Set(group.map((item) => item.copilotId))
        const uniquePrefixes = new Set([...connections].map((id) => id.slice(0, 8))).size === connections.size
        for (const item of group) {
            const name = item.display.connectionName?.trim() || fallback
            const suffix = uniquePrefixes ? item.copilotId.slice(0, 8) : item.copilotId
            const connectionName = connections.size > 1 ? [name, suffix].join(' · ') : name
            const detail = connections.size < group.length ? [connectionName, item.model].join(' / ') : connectionName
            item.display = { ...item.display, connectionName: detail }
        }
    }
    return items
}

function formatContext(value: number) {
    if (value >= 1_000_000) return Math.round(value / 100_000) / 10 + 'M'
    if (value >= 1_000) return Math.round(value / 1_000) + 'K'
    return String(value)
}

function ModelBadges({ details, t }: { details?: Display; t: Translate }) {
    const features = details?.features ?? []
    const tags = [
        {
            label: details?.contextWindow && t('modelContext').replace('{size}', formatContext(details.contextWindow)),
            icon: ScanText
        },
        { label: features.includes('vision') && t('modelVision'), icon: Eye },
        {
            label: features.includes('multi-tool-call')
                ? t('modelParallel')
                : features.includes('tool-call') && t('modelTools'),
            icon: Wrench
        },
        { label: features.includes('agent-thought') && t('modelReasoning'), icon: Brain },
        { label: features.includes('structured-output') && t('modelStructured'), icon: Code },
        { label: features.includes('video') && t('modelVideo'), icon: Video },
        { label: features.includes('stream-tool-call') && t('modelStreaming'), icon: Zap }
    ]
    if (!tags.some((item) => item.label)) return null
    return (
        <span className="flex flex-wrap gap-1">
            {tags.map(
                ({ label, icon: Icon }) =>
                    label && (
                        <Badge
                            key={label}
                            variant="outline"
                            className="h-auto gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-normal leading-4 text-muted-foreground"
                        >
                            <Icon aria-hidden className="size-3" />
                            {label}
                        </Badge>
                    )
            )}
        </span>
    )
}

export function ProviderIcon({ src, prominent = false }: { src?: string | null; prominent?: boolean }) {
    return (
        <Avatar
            className={
                prominent
                    ? 'size-9 overflow-hidden rounded-xl bg-background ring-1 ring-border/70 after:hidden'
                    : 'size-4.5 rounded-none after:hidden'
            }
            aria-hidden
        >
            {src && (
                <AvatarImage
                    src={src}
                    alt=""
                    referrerPolicy="no-referrer"
                    className={
                        prominent
                            ? 'rounded-none object-contain p-1.5 dark:bg-foreground'
                            : 'rounded-none object-contain dark:rounded-sm dark:bg-foreground dark:p-0.5'
                    }
                />
            )}
            <AvatarFallback className="rounded-none bg-transparent">
                <Boxes className="size-4" />
            </AvatarFallback>
        </Avatar>
    )
}

function FollowedModel({ option, role, t, origin }: { option?: Option; role: Role; t: Translate; origin?: string }) {
    const provider = option?.display?.provider
    const connection = option?.display?.connectionName
    const source = [origin, provider?.label, connection !== provider?.label && connection].filter(Boolean).join(' · ')
    return (
        <span className="@container flex min-w-0 flex-1 items-center gap-3">
            <ProviderIcon src={provider?.iconUrl} prominent />
            <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,max-content)_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @md:grid-cols-[minmax(0,1fr)_auto] @md:gap-x-3">
                <span
                    className="col-span-2 truncate text-sm font-semibold leading-5 text-foreground @md:col-span-1"
                    title={option?.label}
                >
                    {option?.label ?? t('unavailable')}
                </span>
                <Badge
                    variant="secondary"
                    className="h-auto max-w-full gap-1 rounded-md bg-foreground/[0.06] px-2.5 py-1 text-[11px] text-foreground dark:bg-foreground/10 @md:col-start-2 @md:row-start-1 @md:row-span-2 @md:px-3 @md:py-1.5 @md:text-xs"
                >
                    <Link aria-hidden className="text-muted-foreground" />
                    <span className="truncate">{t(roleLabels[role])}</span>
                </Badge>
                {source && (
                    <span
                        className="truncate text-xs leading-4 text-muted-foreground @md:col-start-1 @md:row-start-2"
                        title={source}
                    >
                        {source}
                    </span>
                )}
            </span>
        </span>
    )
}

function groupsFor(models: Option[], query: string, selected: string, fallback: string) {
    const groups = new Map<string, { id: string; label: string; iconUrl?: string | null; models: Option[] }>()
    const words = query.trim().toLocaleLowerCase().split(/\s+/)
    for (const model of models) {
        const provider = model.display?.provider
        const text = [model.label, model.model, provider?.id, provider?.label, model.display?.connectionName]
            .filter(Boolean)
            .join(' ')
            .toLocaleLowerCase()
        if (!words.every((word) => text.includes(word))) continue
        const id = provider?.id ?? ''
        const group = groups.get(id) ?? {
            id,
            label: provider?.label || fallback,
            models: []
        }
        group.iconUrl ||= provider?.iconUrl
        group.models.push(model)
        groups.set(id, group)
    }
    for (const group of groups.values()) {
        group.models.sort(
            (a, b) => Number(b.id === selected) - Number(a.id === selected) || a.label.localeCompare(b.label)
        )
    }
    return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label))
}

function ModelSummary({ option, trigger = false, t }: { option: Option; trigger?: boolean; t: Translate }) {
    const provider = option.display?.provider?.label
    const connection = option.display?.connectionName
    const secondary = trigger
        ? [provider, connection !== provider && connection].filter(Boolean).join(' / ')
        : connection
    return (
        <span className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
            <span className="font-medium leading-5 whitespace-normal wrap-anywhere">{option.label}</span>
            {secondary && (
                <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                    {trigger && <ProviderIcon src={option.display?.provider?.iconUrl} />}
                    <span className="truncate" title={secondary}>
                        {secondary}
                    </span>
                </span>
            )}
            <ModelBadges t={t} details={option.display} />
        </span>
    )
}

export function ModelCascader({
    t,
    required,
    title,
    models,
    value,
    set,
    actions,
    inherit,
    unavailableName,
    follow,
    unavailableRole
}: {
    follow?: { role?: Role; options: Partial<Record<Role, string>>; select: (role: Role) => void; origin?: string }
    unavailableRole?: { role: Role; origin?: string; reason: string }
    t: Translate
    required?: boolean
    title: string
    models: Option[]
    value: string
    set: (key: string) => void
    actions?: ReactNode
    inherit?: boolean
    unavailableName?: string
}) {
    const id = useId()
    const [open, setOpen] = useState(false)
    const [query, setQuery] = useState('')
    const [provider, setProvider] = useState<string | null>(null)
    const role = follow?.role
    const selected = models.find((m) => m.id === (role ? follow.options[role] : value))
    const groups = open ? groupsFor(models, query, value, t('otherModelProviders')) : []
    const count = groups.reduce((sum, group) => sum + group.models.length, 0)
    const visible = provider === null ? groups : groups.filter((group) => group.id === provider)
    function choose(key: string) {
        set(key)
        setOpen(false)
    }

    return (
        <div className="grid min-w-0 grid-cols-1 gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <Label id={id + '-label'} htmlFor={id} className="leading-normal">
                    {title}
                    {required && (
                        <span aria-hidden="true" className="text-destructive">
                            *
                        </span>
                    )}
                </Label>
                {actions}
            </div>
            <Popover
                modal
                open={open}
                onOpenChange={(next) => {
                    if (next) {
                        setQuery('')
                        setProvider(selected?.display?.provider?.id ?? null)
                    }
                    setOpen(next)
                }}
            >
                <PopoverTrigger asChild>
                    <Button
                        id={id}
                        type="button"
                        variant="outline"
                        aria-required={required}
                        aria-labelledby={id + '-label'}
                        aria-describedby={id + '-value'}
                        className="h-auto min-h-14 w-full justify-between gap-3 rounded-xl px-3 py-2.5 text-left font-normal aria-expanded:border-ring"
                    >
                        <span id={id + '-value'} className="flex min-w-0 flex-1">
                            {role ? (
                                <FollowedModel option={selected} role={role} t={t} origin={follow?.origin} />
                            ) : selected ? (
                                <ModelSummary t={t} option={selected} trigger />
                            ) : (
                                <span className="truncate text-muted-foreground">
                                    {value
                                        ? [unavailableName, t('unavailable')].filter(Boolean).join(' · ')
                                        : t(inherit ? 'inheritPrimary' : 'chooseModel')}
                                </span>
                            )}
                        </span>
                        <ChevronDown
                            aria-hidden
                            className="size-4 shrink-0 text-muted-foreground group-aria-expanded/button:rotate-180 motion-safe:transition-transform"
                        />
                    </Button>
                </PopoverTrigger>
                <PopoverContent
                    align="start"
                    sideOffset={6}
                    collisionPadding={12}
                    aria-label={t('chooseModel')}
                    className="max-h-[min(29rem,var(--radix-popover-content-available-height))] w-[min(38rem,calc(100vw-2rem))] overflow-hidden rounded-xl p-0"
                >
                    <Command shouldFilter={false} label={t('chooseModel')} className="min-h-0 gap-1">
                        <CommandInput
                            value={query}
                            aria-label={t('searchModels')}
                            placeholder={t('searchModels')}
                            onValueChange={(next) => {
                                setQuery(next)
                                setProvider(null)
                            }}
                        />
                        <div className="grid min-h-0 grid-rows-[auto_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_minmax(0,2.3fr)] sm:grid-rows-1">
                            <div
                                role="group"
                                aria-label={t('modelProviders')}
                                className="flex max-h-80 gap-1 overflow-auto overscroll-contain border-b bg-muted/30 p-1.5 sm:flex-col sm:border-r sm:border-b-0"
                            >
                                {[
                                    { id: null, label: t('allModelProviders'), count, iconUrl: undefined },
                                    ...groups.map(({ id, label, iconUrl, models }) => ({
                                        id,
                                        label,
                                        iconUrl,
                                        count: models.length
                                    }))
                                ].map((group) => {
                                    return (
                                        <Button
                                            key={group.id === null ? 'all' : 'provider-' + group.id}
                                            type="button"
                                            variant="ghost"
                                            aria-pressed={group.id === provider}
                                            onClick={() => setProvider(group.id)}
                                            onKeyDown={(event) => {
                                                if (event.key === 'ArrowRight') {
                                                    event.preventDefault()
                                                    event.currentTarget
                                                        .closest('[data-slot="command"]')
                                                        ?.querySelector<HTMLInputElement>('[data-slot="command-input"]')
                                                        ?.focus()
                                                }
                                            }}
                                            className="h-auto shrink-0 justify-start gap-1.5 rounded-lg px-2 py-2 text-left text-xs font-normal text-muted-foreground aria-pressed:bg-accent aria-pressed:font-medium aria-pressed:text-accent-foreground sm:py-2.5"
                                        >
                                            {group.id === null ? (
                                                <Layers aria-hidden className="size-4" />
                                            ) : (
                                                <ProviderIcon src={group.iconUrl} />
                                            )}
                                            <span className="min-w-0 flex-1 sm:whitespace-normal sm:wrap-anywhere">
                                                {group.label}
                                            </span>
                                            <span className="text-[11px] tabular-nums opacity-75">{group.count}</span>
                                            <ChevronRight aria-hidden className="hidden size-3 sm:block" />
                                        </Button>
                                    )
                                })}
                            </div>
                            <CommandList
                                aria-label={t('section.models')}
                                className="max-h-80 min-w-0 overscroll-contain p-1"
                            >
                                <CommandEmpty>
                                    {t(models.length ? 'noMatchingModels' : 'noAvailableModels')}
                                </CommandEmpty>
                                {inherit && !query.trim() && (
                                    <CommandItem
                                        value={id + '-inherit'}
                                        data-checked={!role && !value}
                                        onSelect={() => choose('')}
                                    >
                                        {t('inheritPrimary')}
                                    </CommandItem>
                                )}
                                {unavailableRole && !query.trim() && (
                                    <CommandItem
                                        disabled
                                        value={id + '-unavailable-' + unavailableRole.role}
                                        className="flex-col items-start gap-1 rounded-lg px-2 py-2 text-muted-foreground data-[disabled=true]:opacity-100"
                                    >
                                        <span className="flex flex-wrap items-center gap-1.5 font-medium">
                                            <Link aria-hidden />
                                            {t(roleLabels[unavailableRole.role])}
                                            <Badge variant="secondary">{t('unavailable')}</Badge>
                                        </span>
                                        <span className="text-xs leading-5">
                                            {[unavailableRole.origin, unavailableRole.reason]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </span>
                                    </CommandItem>
                                )}
                                {follow &&
                                    !query.trim() &&
                                    llmRole.options.map((key) => {
                                        const item = models.find((m) => m.id === follow.options[key])
                                        if (!item) return null
                                        return (
                                            <CommandItem
                                                key={key}
                                                value={id + '-follow-' + key}
                                                data-checked={role === key}
                                                className="cursor-pointer rounded-lg px-2 py-2"
                                                onSelect={() => {
                                                    follow.select(key)
                                                    setOpen(false)
                                                }}
                                            >
                                                <FollowedModel option={item} role={key} t={t} origin={follow.origin} />
                                            </CommandItem>
                                        )
                                    })}
                                {visible.map((group) => (
                                    <CommandGroup
                                        key={group.id}
                                        heading={
                                            <span className="flex items-center gap-1.5 wrap-anywhere">
                                                <ProviderIcon src={group.iconUrl} />
                                                {group.label}
                                            </span>
                                        }
                                    >
                                        {group.models.map((model) => (
                                            <CommandItem
                                                key={model.id}
                                                value={model.id}
                                                data-checked={!role && model.id === value}
                                                onSelect={() => choose(model.id)}
                                                className="cursor-pointer items-start rounded-lg px-2 py-2.5"
                                            >
                                                <ModelSummary t={t} option={model} />
                                            </CommandItem>
                                        ))}
                                    </CommandGroup>
                                ))}
                            </CommandList>
                        </div>
                    </Command>
                </PopoverContent>
            </Popover>
        </div>
    )
}
