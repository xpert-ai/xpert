import { useMemo } from 'react'
import { Cable, LoaderCircle, Plug, RefreshCw, Search } from '@/icons/hugeicons'
import { Button } from '@xpert-ai/shadcn-ui'

export type ConnectorCatalogStatus = 'active' | 'pending' | 'expired' | 'error' | 'disconnected'

export type ConnectorCatalogIcon = {
    type: string
    value: string
    color?: string
}

export type ConnectorCatalogItem = {
    provider: string
    name: string
    description?: string
    icon?: ConnectorCatalogIcon | null
    status: ConnectorCatalogStatus
    available: boolean
    canConfigure: boolean
    profile?: string | null
}

export type ConnectorCatalogLabels = {
    loading: string
    retry: string
    empty: string
    noMatches: string
    configure: string
    connected: string
    disconnected: string
    pending: string
    expired: string
    error: string
    unavailable: string
    search: string
    refresh?: string
    custom?: string
}

export type ConnectorCatalogPanelProps = {
    items: ConnectorCatalogItem[]
    search?: string
    loading?: boolean
    error?: string
    labels: ConnectorCatalogLabels
    onConfigure: (item: ConnectorCatalogItem) => void
    onRetry?: () => void
    onCustom?: () => void
}

function statusLabel(status: ConnectorCatalogStatus, labels: ConnectorCatalogLabels) {
    if (status === 'active') return labels.connected
    return labels[status]
}

function ConnectorIcon({ item }: { item: ConnectorCatalogItem }) {
    const icon = item.icon
    if (icon?.type === 'image' && icon.value) {
        return <img src={icon.value} alt="" className="size-10 rounded-lg object-contain" />
    }
    if (icon?.type === 'emoji' && icon.value) {
        return (
            <span aria-hidden="true" className="flex size-10 items-center justify-center rounded-lg bg-muted text-2xl">
                {icon.value}
            </span>
        )
    }
    return <Cable className="size-6 text-muted-foreground" />
}

export function ConnectorCatalogPanel({
    items,
    search = '',
    loading = false,
    error = '',
    labels,
    onConfigure,
    onRetry,
    onCustom
}: ConnectorCatalogPanelProps) {
    const filtered = useMemo(() => {
        const needle = search.trim().toLowerCase()
        if (!needle) return items
        return items.filter((item) =>
            `${item.provider} ${item.name} ${item.description ?? ''}`.toLowerCase().includes(needle)
        )
    }, [items, search])

    return (
        <div className="w-full min-w-0 bg-background px-6 py-5 text-foreground">
            {(onRetry || onCustom) && (
                <div className="mb-4 flex min-w-0 items-center justify-end gap-2">
                    {onRetry && (
                        <Button variant="ghost" size="sm" onClick={onRetry} disabled={loading}>
                            <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
                            {labels.refresh ?? labels.retry}
                        </Button>
                    )}
                    {onCustom && (
                        <Button variant="outline" size="sm" onClick={onCustom}>
                            {labels.custom ?? labels.configure}
                        </Button>
                    )}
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
            ) : loading && !items.length ? (
                <div
                    role="status"
                    className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground"
                >
                    <LoaderCircle className="size-5 animate-spin" />
                    {labels.loading}
                </div>
            ) : filtered.length ? (
                <div
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,280px),1fr))] gap-4"
                    aria-busy={loading}
                >
                    {filtered.map((item) => (
                        <article
                            key={item.provider}
                            className="flex min-h-44 min-w-0 flex-col gap-3 overflow-hidden rounded-xl border bg-background p-4"
                        >
                            <div className="flex min-w-0 items-center gap-3">
                                <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted/60">
                                    <ConnectorIcon item={item} />
                                </span>
                                <div className="min-w-0 flex-1">
                                    <h3 className="truncate font-semibold" title={item.name}>
                                        {item.name}
                                    </h3>
                                    <p className="truncate text-xs text-muted-foreground" title={item.provider}>
                                        {item.provider}
                                    </p>
                                </div>
                            </div>
                            {item.description && (
                                <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
                                    {item.description}
                                </p>
                            )}
                            <div className="mt-auto flex min-w-0 items-center justify-between gap-2 border-t pt-3">
                                <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                    <span
                                        aria-hidden="true"
                                        className={`size-1.5 shrink-0 rounded-full ${item.status === 'active' ? 'bg-green-500' : item.status === 'error' ? 'bg-destructive' : item.status === 'pending' || item.status === 'expired' ? 'bg-amber-500' : 'bg-muted-foreground/50'}`}
                                    />
                                    <span className="truncate">{item.profile || statusLabel(item.status, labels)}</span>
                                </span>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    disabled={!item.available || !item.canConfigure}
                                    onClick={() => onConfigure(item)}
                                >
                                    {item.status === 'active' ? <Plug className="size-3.5" /> : null}
                                    {item.status === 'active' ? labels.connected : labels.configure}
                                </Button>
                            </div>
                        </article>
                    ))}
                </div>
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
