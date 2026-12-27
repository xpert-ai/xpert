import { useMemo } from 'react'
import { ArrowUpRight, LoaderCircle, Search } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'

export type ExpertCatalogAccess = 'owned' | 'accessible' | 'approved' | 'requested' | 'not_requested' | 'rejected'

export type ExpertCatalogItem = {
    id: string
    name: string
    description: string
    publisher: string
    avatarUrl?: string | null
    avatarEmoji?: { id?: string | null; unified?: string | null } | null
    avatarBackground?: string | null
    businessArea?: { id: string; name: string } | null
    categories: string[]
    tags: string[]
    access: ExpertCatalogAccess
}

export type ExpertCatalogOption = { id: string; label: string }

export type ExpertCatalogLabels = {
    all: string
    businessDomains: string
    marketplaceCategories: string
    loading: string
    loadingMore: string
    retry: string
    digitalExperts: string
    noMatchingResults: string
    noContent: string
    clearFilters: string
    useNow: string
    requestAccess: string
    awaitingApproval: string
    availableNow: string
    approvalPending: string
    canRequestAgain: string
    accessRequired: string
    publisherFallback: string
    exploreFallback: string
}

export type ExpertCatalogPanelProps = {
    items: ExpertCatalogItem[]
    search?: string
    category?: string
    businessAreaId?: string | null
    businessAreas?: ExpertCatalogOption[]
    categories?: ExpertCatalogOption[]
    loading?: boolean
    busy?: boolean
    error?: string
    labels: ExpertCatalogLabels
    categoryLabel?: (value: string) => string
    onCategoryChange?: (value: string) => void
    onBusinessAreaChange?: (value: string | null) => void
    onClearFilters?: () => void
    onOpen: (item: ExpertCatalogItem) => void
    onRequest: (item: ExpertCatalogItem) => void
    onRetry?: () => void
    total?: number
    loadingMore?: boolean
    onLoadMore?: () => void
}

function accessLabel(item: ExpertCatalogItem, labels: ExpertCatalogLabels) {
    if (['owned', 'accessible', 'approved'].includes(item.access)) return labels.availableNow
    if (item.access === 'requested') return labels.approvalPending
    if (item.access === 'rejected') return labels.canRequestAgain
    return labels.accessRequired
}

function canUse(item: ExpertCatalogItem) {
    return ['owned', 'accessible', 'approved'].includes(item.access)
}

function actionLabel(item: ExpertCatalogItem, labels: ExpertCatalogLabels) {
    return canUse(item) ? labels.useNow : item.access === 'requested' ? labels.awaitingApproval : labels.requestAccess
}

function ExpertAvatar({ item }: { item: ExpertCatalogItem }) {
    const unified = item.avatarEmoji?.unified
        ?.split('-')
        .map((value) => Number.parseInt(value, 16))
        .filter((value) => Number.isFinite(value))
    const validUnified =
        unified &&
        unified.length <= 16 &&
        unified.every(
            (point) => Number.isInteger(point) && point >= 0 && point <= 0x10ffff && (point < 0xd800 || point > 0xdfff)
        )
    const emoji = validUnified ? String.fromCodePoint(...unified) : item.avatarEmoji?.id?.replace(/_/g, ' ')
    const fallback = emoji || item.name.slice(0, 1) || '?'
    return (
        <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary/10 text-xl text-accent-foreground"
            style={{ background: item.avatarBackground || undefined }}
        >
            {item.avatarUrl ? <img src={item.avatarUrl} alt="" className="size-full object-cover" /> : fallback}
        </span>
    )
}

export function ExpertCatalogPanel({
    items,
    search = '',
    category = 'all',
    businessAreaId = null,
    businessAreas = [],
    categories = [],
    loading = false,
    busy = false,
    error = '',
    labels,
    categoryLabel = (value) => value,
    onCategoryChange,
    onBusinessAreaChange,
    onClearFilters,
    onOpen,
    onRequest,
    onRetry,
    total = items.length,
    loadingMore = false,
    onLoadMore
}: ExpertCatalogPanelProps) {
    const filtered = useMemo(() => {
        const needle = search.trim().toLowerCase()
        return items.filter((item) => {
            if (businessAreaId && item.businessArea?.id !== businessAreaId) return false
            if (category !== 'all' && !item.categories.includes(category)) return false
            if (!needle) return true
            return `${item.name} ${item.description} ${item.publisher} ${item.tags.map(categoryLabel).join(' ')}`
                .toLowerCase()
                .includes(needle)
        })
    }, [businessAreaId, category, categoryLabel, items, search])

    const hasFilters = Boolean(search.trim() || category !== 'all' || businessAreaId)

    return (
        <div className="min-w-0 w-full bg-muted/20 px-6 py-5">
            <div
                role="group"
                aria-label={labels.marketplaceCategories}
                className="mb-5 flex items-center gap-1 overflow-x-auto pb-1"
            >
                <Button
                    variant="ghost"
                    size="sm"
                    aria-pressed={category === 'all' && !businessAreaId}
                    className={`shrink-0 ${category === 'all' && !businessAreaId ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'}`}
                    onClick={() => {
                        onBusinessAreaChange?.(null)
                        onCategoryChange?.('all')
                    }}
                >
                    {labels.all}
                </Button>
                {businessAreas.map((area) => (
                    <Button
                        key={area.id}
                        variant="ghost"
                        size="sm"
                        title={`${labels.businessDomains}: ${area.label}`}
                        aria-pressed={businessAreaId === area.id}
                        className={`shrink-0 ${businessAreaId === area.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'}`}
                        onClick={() => onBusinessAreaChange?.(businessAreaId === area.id ? null : area.id)}
                    >
                        {area.label}
                    </Button>
                ))}
                {categories.map((entry) => (
                    <Button
                        key={entry.id}
                        variant="ghost"
                        size="sm"
                        title={`${labels.marketplaceCategories}: ${entry.label}`}
                        aria-pressed={category === entry.id}
                        className={`shrink-0 ${category === entry.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'}`}
                        onClick={() => onCategoryChange?.(category === entry.id ? 'all' : entry.id)}
                    >
                        {entry.label}
                    </Button>
                ))}
            </div>

            {error ? (
                <div
                    role="alert"
                    className="mb-4 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive"
                >
                    {error}
                    {onRetry && (
                        <Button size="sm" variant="outline" className="ml-3" onClick={onRetry}>
                            {labels.retry}
                        </Button>
                    )}
                </div>
            ) : loading && !items.length ? (
                <div
                    role="status"
                    className="flex h-56 items-center justify-center gap-2 text-sm text-muted-foreground"
                >
                    <LoaderCircle className="size-5 animate-spin" />
                    {labels.loading}
                </div>
            ) : filtered.length ? (
                <div
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4"
                    aria-busy={loading}
                >
                    {filtered.map((item) => {
                        const usable = canUse(item)
                        return (
                            <article
                                key={item.id}
                                tabIndex={0}
                                aria-label={item.name}
                                className="group/catalog relative isolate flex h-44 flex-col overflow-hidden rounded-xl border bg-background p-4 outline-none transition-shadow hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
                            >
                                <div className="mb-2 flex shrink-0 items-start gap-3">
                                    <ExpertAvatar item={item} />
                                    <div className="min-w-0 flex-1">
                                        <h3
                                            className="line-clamp-2 text-base leading-5 font-semibold"
                                            title={item.name}
                                        >
                                            {item.name}
                                        </h3>
                                        <p
                                            className="mt-1 truncate text-xs text-muted-foreground"
                                            title={item.publisher}
                                        >
                                            {item.publisher || labels.publisherFallback}
                                        </p>
                                    </div>
                                </div>
                                <p className="mb-2 line-clamp-2 shrink-0 text-sm leading-5 text-muted-foreground">
                                    {item.description || labels.exploreFallback}
                                </p>
                                <div className="mt-auto flex shrink-0 flex-nowrap gap-1.5 overflow-hidden">
                                    {item.tags.slice(0, 3).map((tag) => (
                                        <span
                                            key={tag}
                                            title={categoryLabel(tag)}
                                            className="min-w-0 truncate rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
                                        >
                                            {categoryLabel(tag)}
                                        </span>
                                    ))}
                                </div>
                                <div className="pointer-events-none absolute bottom-0 left-0 flex w-full translate-y-2 items-center justify-between gap-2 border-t bg-background px-4 py-3 opacity-0 transition-[opacity,transform] duration-150 group-hover/catalog:pointer-events-auto group-hover/catalog:translate-y-0 group-hover/catalog:opacity-100 group-focus-within/catalog:pointer-events-auto group-focus-within/catalog:translate-y-0 group-focus-within/catalog:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100">
                                    <span className="text-xs text-muted-foreground">{accessLabel(item, labels)}</span>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        className="shrink-0 hover:border-primary/50 hover:text-accent-foreground"
                                        disabled={busy || item.access === 'requested'}
                                        onClick={() => (usable ? onOpen(item) : onRequest(item))}
                                    >
                                        {actionLabel(item, labels)}
                                        <ArrowUpRight className="size-3.5" />
                                    </Button>
                                </div>
                            </article>
                        )
                    })}
                </div>
            ) : (
                <div className="flex h-56 flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
                    <Search className="size-7" />
                    <p>{hasFilters ? labels.noMatchingResults : labels.noContent}</p>
                    {hasFilters && (
                        <Button variant="outline" size="sm" onClick={onClearFilters}>
                            {labels.clearFilters}
                        </Button>
                    )}
                </div>
            )}
            {onLoadMore && items.length < total && !error && (
                <div className="mt-4 flex justify-center">
                    <Button variant="ghost" onClick={onLoadMore} disabled={loadingMore}>
                        {loadingMore ? <LoaderCircle className="size-4 animate-spin" /> : null}
                        {labels.loadingMore}
                    </Button>
                </div>
            )}
        </div>
    )
}
