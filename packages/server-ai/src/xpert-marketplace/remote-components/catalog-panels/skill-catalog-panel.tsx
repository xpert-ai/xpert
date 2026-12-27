import { LoaderCircle, Search } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'

export type SkillCatalogItem = {
    id: string
    name: string
    description?: string
    publisher?: string
    tags?: string[]
    installed?: boolean
}

export type SkillCatalogLabels = {
    loading: string
    retry: string
    empty: string
    noMatches: string
    install: string
    installed: string
    installing: string
    readOnly: string
    loadMore: string
}

export type SkillCatalogPanelProps = {
    items: SkillCatalogItem[]
    search?: string
    loading?: boolean
    loadingMore?: boolean
    error?: string
    canInstall?: boolean
    readOnly?: boolean
    installingId?: string
    total?: number
    labels: SkillCatalogLabels
    onInstall: (item: SkillCatalogItem) => void
    onRetry?: () => void
    onLoadMore?: () => void
}

export function SkillCatalogPanel({
    items,
    search = '',
    loading = false,
    loadingMore = false,
    error = '',
    canInstall = false,
    readOnly = false,
    installingId,
    total = items.length,
    labels,
    onInstall,
    onRetry,
    onLoadMore
}: SkillCatalogPanelProps) {
    const hasMatches = items.length > 0
    const hasMore = items.length < total

    return (
        <div className="w-full min-w-0 bg-muted/20 px-6 py-5 text-foreground">
            {error ? (
                <div role="alert" className="mb-3 flex items-center gap-2 text-sm text-destructive">
                    <span className="min-w-0 break-words">{error}</span>
                    {onRetry && (
                        <Button size="sm" variant="ghost" onClick={onRetry}>
                            {labels.retry}
                        </Button>
                    )}
                </div>
            ) : loading && !hasMatches ? (
                <div
                    role="status"
                    className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground"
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
                            <article
                                key={item.id}
                                className="flex min-w-0 flex-col gap-2 overflow-hidden rounded-xl border bg-background p-4"
                            >
                                <h3 className="text-base font-semibold" title={item.name}>
                                    {item.name}
                                </h3>
                                {item.description && (
                                    <p className="line-clamp-3 text-sm text-muted-foreground" title={item.description}>
                                        {item.description}
                                    </p>
                                )}
                                <div className="mt-auto flex min-w-0 items-center justify-between gap-2 pt-2">
                                    <span className="truncate text-xs text-muted-foreground" title={item.publisher}>
                                        {item.publisher || 'Xpert'}
                                    </span>
                                    {readOnly ? (
                                        <span className="text-xs text-muted-foreground">{labels.readOnly}</span>
                                    ) : (
                                        <Button
                                            size="sm"
                                            variant="outline"
                                            disabled={!canInstall || item.installed === true || !!installingId}
                                            onClick={() => onInstall(item)}
                                        >
                                            {item.installed
                                                ? labels.installed
                                                : installingId === item.id
                                                  ? labels.installing
                                                  : labels.install}
                                        </Button>
                                    )}
                                </div>
                            </article>
                        ))}
                    </div>
                    {hasMore && onLoadMore && (
                        <div className="mt-5 flex justify-center">
                            <Button
                                variant="outline"
                                size="sm"
                                disabled={loadingMore || !!installingId}
                                onClick={onLoadMore}
                            >
                                {loadingMore ? labels.loading : labels.loadMore}
                            </Button>
                        </div>
                    )}
                </>
            ) : (
                <div
                    role="status"
                    className="flex min-h-40 flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
                >
                    <Search className="size-7" />
                    {search.trim() ? labels.noMatches : labels.empty}
                </div>
            )}
        </div>
    )
}
