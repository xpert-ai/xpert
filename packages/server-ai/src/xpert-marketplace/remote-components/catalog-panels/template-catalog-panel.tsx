import { useState } from 'react'
import { ArrowUpRight, LoaderCircle, Search } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'

export type TemplateCatalogItem = {
    id: string
    title: string
    description?: string
    publisher?: string
    category?: string
    source?: string
    sourceLabel?: string
    avatarUrl?: string | null
    avatarEmoji?: string | null
    avatarBackground?: string | null
    tags?: string[]
}

export type TemplateCatalogLabels = {
    loading: string
    retry: string
    empty: string
    noMatches: string
    use: string
    loadMore: string
    all: string
    installToWorkspace: string
}

export type TemplateCatalogPanelProps = {
    items: TemplateCatalogItem[]
    search?: string
    loading?: boolean
    loadingMore?: boolean
    error?: string
    total?: number
    allCount?: number
    labels: TemplateCatalogLabels
    onUse: (item: TemplateCatalogItem) => void
    onRetry?: () => void
    onLoadMore?: () => void
    categories?: { id: string; label: string; count?: number }[]
    category?: string
    onCategoryChange?: (value: string) => void
    sources?: { id: string; label: string; count?: number }[]
    source?: string
    onSourceChange?: (value: string) => void
    embedded?: boolean
}

export function TemplateCatalogPanel({
    items,
    search = '',
    loading = false,
    loadingMore = false,
    error = '',
    total = items.length,
    allCount = total,
    labels,
    onUse,
    onRetry,
    onLoadMore,
    categories = [],
    category = 'all',
    onCategoryChange,
    sources = [],
    source = 'all',
    onSourceChange,
    embedded = false
}: TemplateCatalogPanelProps) {
    const hasMatches = items.length > 0
    const hasMore = items.length < total
    return (
        <div
            className={
                embedded ? 'w-full min-w-0 text-foreground' : 'w-full min-w-0 bg-muted/20 px-6 py-5 text-foreground'
            }
        >
            {sources.length > 0 && (
                <div className="mb-4 flex min-w-0 flex-wrap gap-2" role="group" aria-label={labels.all}>
                    {onSourceChange && (
                        <Button
                            size="sm"
                            variant="outline"
                            aria-pressed={source === 'all'}
                            className={source === 'all' ? 'bg-accent text-accent-foreground' : ''}
                            onClick={() => onSourceChange('all')}
                        >
                            {labels.all} {allCount}
                        </Button>
                    )}
                    {sources.map((entry) => (
                        <Button
                            key={`source:${entry.id}`}
                            size="sm"
                            variant="outline"
                            aria-pressed={source === entry.id}
                            className={source === entry.id ? 'bg-accent text-accent-foreground' : ''}
                            onClick={() => onSourceChange?.(source === entry.id ? 'all' : entry.id)}
                        >
                            {entry.label}
                            {entry.count === undefined ? '' : ` ${entry.count}`}
                        </Button>
                    ))}
                </div>
            )}
            {categories.length > 0 && (
                <div
                    className="mb-5 flex min-w-0 items-center gap-1 overflow-x-auto pb-1"
                    role="group"
                    aria-label={labels.all}
                >
                    {onCategoryChange && (
                        <Button
                            size="sm"
                            variant="ghost"
                            aria-pressed={category === 'all'}
                            className={`shrink-0 ${category === 'all' ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'}`}
                            onClick={() => onCategoryChange('all')}
                        >
                            {labels.all}
                        </Button>
                    )}
                    {categories.map((entry) => (
                        <Button
                            key={`category:${entry.id}`}
                            size="sm"
                            variant="ghost"
                            aria-pressed={category === entry.id}
                            className={`shrink-0 ${category === entry.id ? 'bg-accent text-accent-foreground' : 'text-muted-foreground'}`}
                            onClick={() => onCategoryChange?.(category === entry.id ? 'all' : entry.id)}
                        >
                            {entry.label}
                            {entry.count === undefined ? '' : ` ${entry.count}`}
                        </Button>
                    ))}
                </div>
            )}
            {error ? (
                <div
                    role="alert"
                    className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
                >
                    <span className="min-w-0 break-words">{error}</span>
                    {onRetry && (
                        <Button variant="outline" size="sm" onClick={onRetry}>
                            {labels.retry}
                        </Button>
                    )}
                </div>
            ) : loading && !hasMatches ? (
                <div
                    role="status"
                    className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground"
                >
                    <LoaderCircle className="size-5 animate-spin" />
                    {labels.loading}
                </div>
            ) : hasMatches ? (
                <>
                    <div
                        className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4"
                        aria-busy={loading}
                    >
                        {items.map((item) => (
                            <TemplateCatalogCard key={item.id} item={item} labels={labels} onUse={onUse} />
                        ))}
                    </div>
                    {hasMore && onLoadMore && (
                        <div className="mt-5 flex justify-center">
                            <Button variant="outline" size="sm" disabled={loadingMore} onClick={onLoadMore}>
                                {loadingMore ? labels.loading : labels.loadMore}
                            </Button>
                        </div>
                    )}
                </>
            ) : (
                <div
                    role="status"
                    className="flex min-h-56 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
                >
                    <Search className="size-7" />
                    {search.trim() ? labels.noMatches : labels.empty}
                </div>
            )}
        </div>
    )
}

function TemplateCatalogCard({
    item,
    labels,
    onUse
}: {
    item: TemplateCatalogItem
    labels: TemplateCatalogLabels
    onUse: (item: TemplateCatalogItem) => void
}) {
    const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null)
    const avatarUrl = item.avatarUrl && item.avatarUrl !== failedAvatarUrl ? item.avatarUrl : null

    return (
        <article
            tabIndex={0}
            aria-label={item.title}
            className="group/catalog relative isolate flex h-44 min-w-0 flex-col overflow-hidden rounded-xl border bg-background p-4 outline-none transition-shadow hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
        >
            <div className="flex min-w-0 items-start gap-3">
                <span
                    className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-primary/10 text-xl font-semibold text-accent-foreground"
                    style={item.avatarBackground ? { background: item.avatarBackground } : undefined}
                    aria-hidden="true"
                >
                    {avatarUrl ? (
                        <img
                            src={avatarUrl}
                            alt=""
                            className="size-full object-cover"
                            onError={() => setFailedAvatarUrl(avatarUrl)}
                        />
                    ) : (
                        item.avatarEmoji || (item.title || '?').slice(0, 1).toUpperCase()
                    )}
                </span>
                <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-base leading-5 font-semibold" title={item.title}>
                        {item.title}
                    </h3>
                    <p className="mt-1 truncate text-xs text-muted-foreground" title={item.publisher}>
                        {item.publisher || 'Xpert'}
                        {item.sourceLabel || item.source ? ` · ${item.sourceLabel || item.source}` : ''}
                    </p>
                </div>
            </div>
            <p className="mb-2 line-clamp-2 shrink-0 text-sm leading-5 text-muted-foreground">
                {item.description || labels.empty}
            </p>
            {item.tags?.length ? (
                <div className="flex min-w-0 flex-nowrap gap-1.5 overflow-hidden">
                    {item.tags.slice(0, 3).map((tag) => (
                        <span
                            key={tag}
                            className="min-w-0 truncate rounded-md bg-muted px-2 py-1 text-xs text-muted-foreground"
                        >
                            {tag}
                        </span>
                    ))}
                </div>
            ) : null}
            <div className="pointer-events-none absolute bottom-0 left-0 flex w-full translate-y-2 items-center justify-between gap-2 border-t bg-background px-4 py-3 opacity-0 transition-[opacity,transform] duration-150 group-hover/catalog:pointer-events-auto group-hover/catalog:translate-y-0 group-hover/catalog:opacity-100 group-focus-within/catalog:pointer-events-auto group-focus-within/catalog:translate-y-0 group-focus-within/catalog:opacity-100 [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100">
                <span className="text-xs text-muted-foreground">{labels.installToWorkspace}</span>
                <Button
                    size="sm"
                    variant="outline"
                    className="shrink-0 hover:border-primary/50 hover:text-accent-foreground"
                    onClick={() => onUse(item)}
                >
                    {labels.use}
                    <ArrowUpRight className="size-3.5" />
                </Button>
            </div>
        </article>
    )
}
