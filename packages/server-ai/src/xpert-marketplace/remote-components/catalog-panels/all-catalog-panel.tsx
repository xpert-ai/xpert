import { useMemo, useState } from 'react'
import { Cable, FileText, Layers, LoaderCircle, Plug, Search, UserRound } from '@/icons/hugeicons'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@xpert-ai/shadcn-ui'

export type AllCatalogKind = 'experts' | 'applications' | 'templates' | 'skills' | 'connectors'

export type AllCatalogIcon = { type: string; value: string; color?: string }

export type AllCatalogItem = {
    id: string
    kind: AllCatalogKind
    title: string
    subtitle?: string
    description?: string
    publisher?: string
    action: 'open' | 'request' | 'create' | 'details'
    disabled?: boolean
    tags?: string[]
    avatarUrl?: string | null
    avatarEmoji?: string | null
    avatarBackground?: string | null
    icon?: AllCatalogIcon | null
    payload: Record<string, string>
}

export type AllCatalogLabels = {
    showing: (count: number) => string
    count: (count: number) => string
    loading: string
    retry: string
    partial: string
    empty: string
    noMatches: string
    more: string
    sortMatch: string
    sortName: string
    start: string
    request: string
    create: string
    details: string
}

export type AllCatalogPanelProps = {
    items: AllCatalogItem[]
    total: number
    search?: string
    loading?: boolean
    loadingMore?: boolean
    error?: string
    sort?: 'match' | 'name'
    labels: AllCatalogLabels
    onSortChange?: (value: 'match' | 'name') => void
    onRetry?: () => void
    onLoadMore?: () => void
    onAction: (item: AllCatalogItem) => void
}

function kindIcon(kind: AllCatalogKind) {
    if (kind === 'experts') return UserRound
    if (kind === 'applications') return Layers
    if (kind === 'templates') return FileText
    if (kind === 'connectors') return Plug
    return Cable
}

function actionLabel(item: AllCatalogItem, labels: AllCatalogLabels) {
    if (item.action === 'open') return labels.start
    if (item.action === 'request') return labels.request
    if (item.action === 'create') return labels.create
    return labels.details
}

function avatarText(item: AllCatalogItem) {
    const emoji = emojiFromUnified(item.avatarEmoji)
    return emoji || item.title.slice(0, 1).toUpperCase() || '?'
}

function emojiFromUnified(unified?: string | null) {
    if (!unified) return null
    const codePoints = unified
        .split('-')
        .map((value) => Number.parseInt(value, 16))
        .filter((value) => Number.isFinite(value))
    if (
        !codePoints.length ||
        codePoints.length > 16 ||
        codePoints.some(
            (point) => !Number.isInteger(point) || point < 0 || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)
        )
    ) {
        return null
    }
    return String.fromCodePoint(...codePoints)
}

function CatalogIcon({ item }: { item: AllCatalogItem }) {
    const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
    if (item.avatarUrl && item.avatarUrl !== failedAvatarUrl) {
        return (
            <img
                src={item.avatarUrl}
                alt=""
                className="size-full object-cover"
                onError={() => setFailedAvatarUrl(item.avatarUrl ?? null)}
            />
        )
    }
    if (item.icon?.type === 'image' && item.icon.value) {
        return <img src={item.icon.value} alt="" className="size-full object-contain p-1" />
    }
    if (item.icon?.type === 'emoji' && item.icon.value) return <span aria-hidden="true">{item.icon.value}</span>
    const Icon = kindIcon(item.kind)
    return item.avatarEmoji ? <span aria-hidden="true">{avatarText(item)}</span> : <Icon className="size-5" />
}

export function AllCatalogPanel({
    items,
    total,
    search = '',
    loading = false,
    loadingMore = false,
    error = '',
    sort = 'match',
    labels,
    onSortChange,
    onRetry,
    onLoadMore,
    onAction
}: AllCatalogPanelProps) {
    const visible = useMemo(() => {
        const needle = search.trim().toLowerCase()
        if (!needle) return items
        return items.filter((item) =>
            `${item.title} ${item.subtitle ?? ''} ${item.description ?? ''} ${item.publisher ?? ''} ${(item.tags ?? []).join(' ')}`
                .toLowerCase()
                .includes(needle)
        )
    }, [items, search])

    return (
        <div className="w-full min-w-0 px-5 py-4 text-foreground">
            <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm text-muted-foreground" role="status">
                    {total > items.length ? labels.showing(items.length) : labels.count(total)}
                </span>
                {onSortChange && (
                    <Select value={sort} onValueChange={(value) => onSortChange(value === 'name' ? 'name' : 'match')}>
                        <SelectTrigger className="w-36" aria-label={labels.sortMatch}>
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            <SelectItem value="match">{labels.sortMatch}</SelectItem>
                            <SelectItem value="name">{labels.sortName}</SelectItem>
                        </SelectContent>
                    </Select>
                )}
            </header>
            {error ? (
                <div
                    role="alert"
                    className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-border px-4 py-3 text-sm"
                >
                    <span className="min-w-0 break-words">{error}</span>
                    {onRetry && (
                        <Button variant="outline" size="sm" onClick={onRetry}>
                            {labels.retry}
                        </Button>
                    )}
                </div>
            ) : loading && !items.length ? (
                <div
                    role="status"
                    className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground"
                >
                    <LoaderCircle className="size-5 animate-spin" />
                    {labels.loading}
                </div>
            ) : visible.length ? (
                <ul className="divide-y divide-border border-b border-border" aria-busy={loading}>
                    {visible.map((item) => (
                        <li
                            key={item.id}
                            className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-1 py-4 transition-colors hover:bg-muted/40 sm:grid-cols-[32%_minmax(0,1fr)_auto] sm:px-2 lg:gap-x-5"
                        >
                            <div className="flex min-w-0 items-center gap-3">
                                <span
                                    aria-hidden="true"
                                    className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted text-lg"
                                    style={{ background: item.avatarBackground || undefined }}
                                >
                                    <CatalogIcon item={item} />
                                </span>
                                <div className="min-w-0">
                                    <div className="truncate text-base font-semibold" title={item.title}>
                                        {item.title}
                                    </div>
                                    <div
                                        className="mt-0.5 truncate text-xs text-muted-foreground"
                                        title={item.subtitle || item.publisher}
                                    >
                                        {item.subtitle || item.publisher || item.kind}
                                    </div>
                                </div>
                            </div>
                            <div className="col-span-full row-start-2 line-clamp-2 min-w-0 break-words text-sm leading-relaxed text-foreground/75 sm:col-auto sm:row-auto">
                                {item.description}
                            </div>
                            <Button
                                size="sm"
                                variant="link"
                                disabled={item.disabled}
                                className="col-start-2 row-start-1 h-auto min-h-9 max-w-32 justify-self-end whitespace-normal px-0 text-right text-accent-foreground sm:col-auto sm:row-auto"
                                onClick={() => onAction(item)}
                            >
                                {actionLabel(item, labels)}
                                <span aria-hidden="true">›</span>
                            </Button>
                        </li>
                    ))}
                </ul>
            ) : (
                <div
                    role="status"
                    className="flex min-h-56 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
                >
                    <Search className="size-7" />
                    {search.trim() ? labels.noMatches : labels.empty}
                </div>
            )}
            {!error && items.length < total && onLoadMore && (
                <div className="mt-5 flex justify-center">
                    <Button variant="ghost" disabled={loadingMore} onClick={onLoadMore}>
                        {loadingMore ? <LoaderCircle className="size-4 animate-spin" /> : null}
                        {labels.more}
                    </Button>
                </div>
            )}
        </div>
    )
}
