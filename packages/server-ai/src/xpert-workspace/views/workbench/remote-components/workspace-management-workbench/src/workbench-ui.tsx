import { useRef } from 'react'
import type { ButtonHTMLAttributes, HTMLAttributes, PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import {
    Alert,
    AlertAction,
    AlertDescription,
    AlertTitle,
    Badge,
    Button,
    Empty,
    EmptyContent,
    EmptyDescription,
    EmptyHeader,
    EmptyMedia,
    EmptyTitle,
    Input,
    Separator,
    Skeleton,
    Spinner,
    cn
} from '@xpert-ai/shadcn-ui'
import { CircleAlert, CircleCheck, CircleX, Clock3, GripVertical, Info } from '@/icons/hugeicons'
import { useWorkbenchI18n } from './workbench-i18n'

export type WorkspaceManagementStatus =
    | 'ready'
    | 'ok'
    | 'healthy'
    | 'success'
    | 'running'
    | 'pending'
    | 'pending_auth'
    | 'needs_confirmation'
    | 'conflict'
    | 'blocked'
    | 'failed'
    | 'error'
    | 'unavailable'
    | 'unknown'
    | 'archived'
    | 'disconnected'

type StatusIcon = typeof CircleCheck

const statusPresentation: Record<WorkspaceManagementStatus, { label: string; className: string; icon: StatusIcon }> = {
    ready: { label: 'Ready', className: 'text-primary', icon: CircleCheck },
    ok: { label: 'Ready', className: 'text-primary', icon: CircleCheck },
    healthy: { label: 'Healthy', className: 'text-primary', icon: CircleCheck },
    success: { label: 'Success', className: 'text-primary', icon: CircleCheck },
    running: { label: 'Running', className: 'text-primary', icon: Clock3 },
    pending: { label: 'Pending', className: 'text-muted-foreground', icon: Clock3 },
    pending_auth: { label: 'Pending authorization', className: 'text-foreground', icon: Clock3 },
    needs_confirmation: { label: 'Needs confirmation', className: 'text-foreground', icon: Info },
    conflict: { label: 'Conflict', className: 'text-foreground', icon: CircleAlert },
    blocked: { label: 'Blocked', className: 'text-destructive', icon: CircleX },
    failed: { label: 'Failed', className: 'text-destructive', icon: CircleX },
    error: { label: 'Error', className: 'text-destructive', icon: CircleX },
    unavailable: { label: 'Unavailable', className: 'text-destructive', icon: CircleX },
    disconnected: { label: 'Disconnected', className: 'text-destructive', icon: CircleX },
    unknown: { label: 'Unknown', className: 'text-muted-foreground', icon: Info },
    archived: { label: 'Archived', className: 'text-muted-foreground', icon: Info }
}

export function StatusBadge({
    status,
    label,
    className
}: {
    status?: string | null
    label?: string
    className?: string
}) {
    const copy = useWorkbenchI18n()
    const normalized = (status ?? 'unknown').toLowerCase() as WorkspaceManagementStatus
    const presentation = statusPresentation[normalized] ?? statusPresentation.unknown
    const Icon = presentation.icon
    return (
        <Badge variant="outline" className={cn('inline-flex items-center gap-1.5 font-normal', className)}>
            <Icon aria-hidden className={cn('size-3.5 shrink-0', presentation.className)} />
            <span>{label ?? (copy.status(normalized) || presentation.label)}</span>
        </Badge>
    )
}

export function MetricCard({
    label,
    value,
    description,
    status,
    className
}: {
    label: ReactNode
    value: ReactNode
    description?: ReactNode
    status?: ReactNode
    className?: string
}) {
    return (
        <div className={cn('rounded-lg border border-border bg-card p-3', className)}>
            <div className="text-xs text-muted-foreground">{label}</div>
            <div className="mt-1 flex min-w-0 items-center gap-2 text-lg font-semibold">
                <span className="min-w-0 truncate">{value}</span>
                {status}
            </div>
            {description && <div className="mt-1 text-xs text-muted-foreground">{description}</div>}
        </div>
    )
}

export function ResultBanner({
    status,
    title,
    description,
    actions,
    className
}: {
    status: WorkspaceManagementStatus | string
    title: ReactNode
    description?: ReactNode
    actions?: ReactNode
    className?: string
}) {
    const normalized = (status || 'unknown').toLowerCase()
    const negative = ['blocked', 'failed', 'error', 'unavailable', 'disconnected'].includes(normalized)
    const tone = negative ? 'border-destructive/30 bg-destructive/5' : 'border-border bg-muted/40'
    return (
        <Alert
            className={cn('items-start', tone, className)}
            variant={negative ? 'destructive' : 'default'}
            role={negative ? 'alert' : 'status'}
        >
            <StatusBadge status={status} />
            <AlertTitle className="flex min-w-0 flex-wrap items-center gap-2">
                <span>{title}</span>
            </AlertTitle>
            {description && <AlertDescription>{description}</AlertDescription>}
            {actions && <AlertAction>{actions}</AlertAction>}
        </Alert>
    )
}

export function WorkspaceManagementShell({
    title,
    description,
    scope,
    actions,
    children,
    className,
    ...props
}: HTMLAttributes<HTMLElement> & {
    title: ReactNode
    description?: ReactNode
    scope?: ReactNode
    actions?: ReactNode
}) {
    return (
        <main
            {...props}
            className={cn(
                'flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground',
                className
            )}
        >
            <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 px-4 py-3 sm:px-6">
                <div className="min-w-0 flex-1">
                    <h1 className="truncate text-lg font-semibold tracking-tight">{title}</h1>
                    {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
                </div>
                <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
                    {scope}
                    {actions}
                </div>
            </header>
            <Separator />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
        </main>
    )
}

/**
 * A keyboard and pointer accessible vertical divider for the workbench grid.
 * Width changes stay in the shell so each resource view shares the same layout
 * affordance without exposing a new host or plugin contract.
 */
export function WorkspaceManagementResizeHandle({
    value,
    min,
    max,
    onChange,
    label,
    side,
    className
}: {
    value: number
    min: number
    max: number
    onChange(value: number): void
    label: string
    side: 'left' | 'right'
    className?: string
}) {
    const dragRef = useRef<{ pointerId: number; clientX: number; value: number } | null>(null)
    const bodyStyleRef = useRef<{ cursor: string; userSelect: string } | null>(null)

    const clamp = (next: number) => Math.min(max, Math.max(min, Math.round(next)))
    const stopDragging = (event?: ReactPointerEvent<HTMLDivElement>) => {
        if (
            event &&
            dragRef.current?.pointerId === event.pointerId &&
            event.currentTarget.hasPointerCapture(event.pointerId)
        ) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        dragRef.current = null
        if (bodyStyleRef.current) {
            document.body.style.cursor = bodyStyleRef.current.cursor
            document.body.style.userSelect = bodyStyleRef.current.userSelect
            bodyStyleRef.current = null
        }
    }

    const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
        if (event.button !== 0) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        dragRef.current = { pointerId: event.pointerId, clientX: event.clientX, value }
        bodyStyleRef.current = { cursor: document.body.style.cursor, userSelect: document.body.style.userSelect }
        document.body.style.cursor = 'col-resize'
        document.body.style.userSelect = 'none'
    }

    const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
        const drag = dragRef.current
        if (!drag || drag.pointerId !== event.pointerId) return
        const delta = event.clientX - drag.clientX
        onChange(clamp(drag.value + (side === 'left' ? delta : -delta)))
    }

    const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
        const step = event.shiftKey ? 32 : 8
        let next: number | undefined
        if (event.key === 'ArrowLeft') next = side === 'left' ? value - step : value + step
        if (event.key === 'ArrowRight') next = side === 'left' ? value + step : value - step
        if (event.key === 'Home') next = min
        if (event.key === 'End') next = max
        if (next === undefined) return
        event.preventDefault()
        onChange(clamp(next))
    }

    return (
        <div
            role="separator"
            aria-orientation="vertical"
            aria-label={label}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={Math.round(value)}
            tabIndex={0}
            className={cn(
                'workspace-management-resize-handle group relative flex min-h-0 w-2 shrink-0 cursor-col-resize touch-none items-center justify-center bg-transparent outline-none transition-colors hover:bg-primary/10 focus-visible:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                side === 'left'
                    ? 'workspace-management-resize-handle-left'
                    : 'workspace-management-resize-handle-right',
                className
            )}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={stopDragging}
            onPointerCancel={stopDragging}
            onKeyDown={onKeyDown}
        >
            <span
                aria-hidden
                className="h-full w-px bg-border transition-colors group-hover:bg-primary/50 group-focus-visible:bg-primary"
            />
            <GripVertical
                aria-hidden
                className="pointer-events-none absolute size-4 rounded-sm bg-background text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
            />
        </div>
    )
}

export function CatalogToolbar({
    search,
    onSearchChange,
    placeholder,
    filters,
    count,
    countLabel,
    onClear,
    clearLabel,
    updatedAt,
    className
}: {
    search: string
    onSearchChange(value: string): void
    placeholder: string
    filters?: ReactNode
    count?: number
    countLabel?: ReactNode
    onClear?(): void
    updatedAt?: ReactNode
    clearLabel?: ReactNode
    className?: string
}) {
    const hasFilters = Boolean(search || filters)
    return (
        <div
            className={cn(
                'flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-6',
                className
            )}
        >
            <div className="min-w-48 flex-1 sm:max-w-md">
                <Input
                    value={search}
                    onChange={(event) => onSearchChange(event.target.value)}
                    placeholder={placeholder}
                    aria-label={placeholder}
                    className="h-9"
                />
            </div>
            {filters}
            {onClear && hasFilters && (
                <Button type="button" variant="ghost" size="sm" onClick={onClear}>
                    {clearLabel ?? 'Clear'}
                </Button>
            )}
            <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground" aria-live="polite">
                {count !== undefined && <Badge variant="secondary">{countLabel ?? count}</Badge>}
                {updatedAt && <span className="hidden sm:inline">{updatedAt}</span>}
            </div>
        </div>
    )
}

export function ResourceRow({
    title,
    description,
    metadata,
    status,
    selected = false,
    onSelect,
    icon,
    className,
    ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onSelect'> & {
    title: ReactNode
    description?: ReactNode
    metadata?: ReactNode
    status?: ReactNode
    selected?: boolean
    onSelect?(): void
    icon?: ReactNode
}) {
    return (
        <button
            {...props}
            type="button"
            aria-selected={selected}
            onClick={onSelect}
            className={cn(
                'group flex w-full cursor-pointer items-start gap-3 rounded-lg border border-border bg-background px-3 py-3 text-left transition-colors duration-150 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                selected && 'border-primary bg-muted',
                className
            )}
        >
            {icon && <span className="mt-0.5 shrink-0 text-muted-foreground">{icon}</span>}
            <span className="min-w-0 flex-1">
                <span className="flex min-w-0 items-start justify-between gap-2">
                    <span className="min-w-0 truncate text-sm font-medium">{title}</span>
                    {status && <span className="shrink-0">{status}</span>}
                </span>
                {description && (
                    <span className="mt-1 block truncate text-xs text-muted-foreground">{description}</span>
                )}
                {metadata && <span className="mt-2 block text-xs text-muted-foreground">{metadata}</span>}
            </span>
        </button>
    )
}

export function QueryState({
    loading,
    error,
    onRetry,
    empty,
    emptyAction,
    icon,
    loadingLabel,
    retryLabel,
    children,
    className,
    skeletonRows = 4,
    errorTitle,
    emptyDescription
}: {
    loading?: boolean
    error?: ReactNode
    onRetry?(): void
    empty?: ReactNode
    emptyAction?: ReactNode
    icon?: ReactNode
    children?: ReactNode
    className?: string
    skeletonRows?: number
    loadingLabel?: string
    retryLabel?: ReactNode
    errorTitle?: ReactNode
    emptyDescription?: ReactNode
}) {
    const copy = useWorkbenchI18n()
    if (loading) {
        return (
            <div
                className={cn('flex flex-col gap-3', className)}
                role="status"
                aria-live="polite"
                aria-busy="true"
                aria-label={loadingLabel ?? copy.loading}
            >
                <div className="flex items-center gap-2 px-1 text-xs font-medium text-muted-foreground">
                    <Spinner aria-label={loadingLabel ?? copy.loading} className="text-primary" />
                    <span>{loadingLabel ?? copy.loading}</span>
                </div>
                {Array.from({ length: skeletonRows }, (_, index) => (
                    <Skeleton key={index} className="h-[4.5rem] w-full rounded-lg" />
                ))}
            </div>
        )
    }
    if (error) {
        return (
            <Alert
                className={cn('items-start border-destructive/30 bg-destructive/5', className)}
                variant="destructive"
                aria-live="assertive"
            >
                <CircleAlert aria-hidden />
                <AlertTitle>{errorTitle ?? copy.requestFailed}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
                {onRetry && (
                    <AlertAction>
                        <Button type="button" variant="outline" size="sm" onClick={onRetry}>
                            {retryLabel ?? copy.retry}
                        </Button>
                    </AlertAction>
                )}
            </Alert>
        )
    }
    if (empty) {
        return (
            <Empty
                className={cn(
                    'min-h-32 rounded-lg border border-dashed border-border bg-muted/20 text-muted-foreground',
                    className
                )}
                role="status"
                aria-live="polite"
            >
                <EmptyHeader>
                    <EmptyMedia variant="icon">{icon ?? <Info aria-hidden />}</EmptyMedia>
                    <EmptyTitle>{empty}</EmptyTitle>
                    <EmptyDescription>
                        {emptyDescription ?? 'No matching workspace resources were found.'}
                    </EmptyDescription>
                </EmptyHeader>
                {emptyAction && <EmptyContent>{emptyAction}</EmptyContent>}
            </Empty>
        )
    }
    return <>{children}</>
}

export function DetailHeader({
    title,
    description,
    status,
    revision,
    actions,
    className
}: {
    title: ReactNode
    description?: ReactNode
    status?: ReactNode
    revision?: ReactNode
    actions?: ReactNode
    className?: string
}) {
    return (
        <div className={cn('flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4', className)}>
            <div className="min-w-0 flex-1">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h2 className="min-w-0 truncate text-base font-semibold">{title}</h2>
                    {status}
                </div>
                {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
                {revision && <p className="mt-2 text-xs text-muted-foreground">{revision}</p>}
            </div>
            {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
    )
}

export function Pagination({
    page,
    pages,
    onPageChange,
    pageLabel,
    previousLabel,
    nextLabel,
    loading = false,
    className
}: {
    page: number
    pages: number
    onPageChange(page: number): void
    loading?: boolean
    pageLabel?: (page: number, pages: number) => ReactNode
    previousLabel?: ReactNode
    nextLabel?: ReactNode
    className?: string
}) {
    const copy = useWorkbenchI18n()
    if (pages <= 1) return null
    return (
        <nav
            className={cn('flex items-center justify-between gap-2 pt-3 text-xs text-muted-foreground', className)}
            aria-label={copy.page(page, pages)}
        >
            <span>{pageLabel ? pageLabel(page, pages) : `Page ${page} of ${pages}`}</span>
            <span className="flex gap-2">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading || page <= 1}
                    onClick={() => onPageChange(page - 1)}
                >
                    {previousLabel ?? copy.previous}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={loading || page >= pages}
                    onClick={() => onPageChange(page + 1)}
                >
                    {nextLabel ?? copy.next}
                </Button>
            </span>
        </nav>
    )
}
