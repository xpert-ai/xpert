import { Badge, Button, Tabs, TabsContent, TabsList, TabsTrigger, cn } from '@xpert-ai/shadcn-ui'
import type { CSSProperties, ReactNode } from 'react'
import {
    CatalogToolbar,
    Pagination,
    QueryState,
    ResourceRow,
    StatusBadge,
    WorkspaceManagementResizeHandle
} from './workbench-ui'
import { useWorkbenchI18n } from './workbench-i18n'
import { resources, type Catalog, type RecordValue, type ResourceKey } from './workbench-model'
import { connectorStatus, displayName, numberText, statusOf, text } from './workbench-utils'
import { Sparkles, Wrench } from '@/icons/hugeicons'

export function WorkspaceManagementCatalogPanel({
    resource,
    visibleResources,
    catalogTab,
    toolsetTab,
    installed,
    available,
    attention,
    activeItems,
    catalog,
    toolsetsCatalog,
    managementCatalog,
    loading,
    error,
    searchInput,
    total,
    page,
    pages,
    selected,
    listWidth,
    onListWidthChange,
    onResourceChange,
    onSearchChange,
    onClearSearch,
    onCatalogTabChange,
    onToolsetTabChange,
    onRetry,
    onPageChange,
    onSelect,
    onInstallPreview,
    reviewWidth,
    children
}: {
    resource: ResourceKey
    visibleResources: string[]
    catalogTab: 'installed' | 'available' | 'attention'
    toolsetTab: 'all' | 'mcp' | 'command'
    installed: RecordValue[]
    available: RecordValue[]
    attention: RecordValue[]
    activeItems: RecordValue[]
    catalog: Catalog | null
    toolsetsCatalog: RecordValue | null
    managementCatalog: RecordValue | null
    loading: boolean
    error: string
    searchInput: string
    total: number
    page: number
    pages: number
    selected: RecordValue | null
    listWidth: number
    onListWidthChange(width: number): void
    onResourceChange(resource: ResourceKey): void
    onSearchChange(value: string): void
    onClearSearch(): void
    onCatalogTabChange(value: 'installed' | 'available' | 'attention'): void
    onToolsetTabChange(value: 'all' | 'mcp' | 'command'): void
    onRetry(): void
    onPageChange(page: number): void
    onSelect(item: RecordValue): void
    onInstallPreview(item: RecordValue): void
    reviewWidth: number
    children?: ReactNode
}) {
    const copy = useWorkbenchI18n()
    const currentResource = resources.find((entry) => entry.key === resource) ?? resources[0]
    const CurrentResourceIcon = currentResource.icon
    const pageProps = {
        page,
        pages,
        loading,
        onPageChange,
        pageLabel: copy.page,
        previousLabel: copy.previous,
        nextLabel: copy.next
    }

    return (
        <>
            <nav
                className="workspace-management-navigation shrink-0 overflow-x-auto border-b border-border px-3 py-2"
                aria-label={copy.resources}
            >
                <div className="workspace-management-navigation-list flex gap-1">
                    {resources.map((entry) => {
                        const enabled = visibleResources.includes(entry.key)
                        const ResourceIcon = entry.icon
                        return (
                            <Button
                                key={entry.key}
                                type="button"
                                variant={resource === entry.key ? 'secondary' : 'ghost'}
                                className="h-auto shrink-0 justify-start gap-2 px-2.5 py-2 text-left"
                                disabled={!enabled}
                                aria-current={resource === entry.key ? 'page' : undefined}
                                title={enabled ? undefined : copy.soon}
                                onClick={() => enabled && onResourceChange(entry.key)}
                            >
                                <ResourceIcon aria-hidden className={cn('size-4 shrink-0', entry.iconClassName)} />
                                <span className="min-w-0 flex-1 truncate text-xs font-medium">
                                    {copy.resourceLabel(entry.key)}
                                </span>
                                {!enabled && (
                                    <Badge variant="outline" className="px-1.5 text-[0.65rem]">
                                        {copy.soon}
                                    </Badge>
                                )}
                            </Button>
                        )
                    })}
                </div>
            </nav>
            <div
                className="workspace-management-grid grid min-h-0 flex-1"
                style={
                    {
                        '--workspace-list-width': `${listWidth}px`,
                        '--workspace-review-width': `${reviewWidth}px`
                    } as CSSProperties
                }
            >
                <aside className="workspace-management-list min-h-0 overflow-y-auto border-r border-border p-3 sm:p-4">
                    <div className="mb-3">
                        <div className="flex items-center gap-2 text-sm font-semibold">
                            <CurrentResourceIcon
                                aria-hidden
                                className={cn('size-4 shrink-0', currentResource.iconClassName)}
                            />
                            <span>{copy.resourceLabel(resource)}</span>
                        </div>
                        <div className="mt-1 text-xs text-muted-foreground">{copy.resourceDescription(resource)}</div>
                    </div>
                    <CatalogToolbar
                        className="-mx-3 border-y-0 px-0 py-0 sm:-mx-4 sm:px-0"
                        search={searchInput}
                        onSearchChange={onSearchChange}
                        placeholder={copy.searchPlaceholder(resource)}
                        count={total}
                        countLabel={copy.count(total)}
                        onClear={searchInput ? onClearSearch : undefined}
                        clearLabel={copy.clear}
                    />
                    {resource === 'skills' ? (
                        <Tabs
                            value={catalogTab}
                            onValueChange={(value) => onCatalogTabChange(value as typeof catalogTab)}
                            className="mt-4"
                        >
                            <TabsList className="grid w-full grid-cols-3">
                                <TabsTrigger value="installed">
                                    {copy.label('installed')} <Badge variant="secondary">{installed.length}</Badge>
                                </TabsTrigger>
                                <TabsTrigger value="available">
                                    {copy.label('catalog')} <Badge variant="secondary">{available.length}</Badge>
                                </TabsTrigger>
                                <TabsTrigger value="attention">
                                    {copy.label('attention')} <Badge variant="secondary">{attention.length}</Badge>
                                </TabsTrigger>
                            </TabsList>
                            <TabsContent value={catalogTab} className="mt-3">
                                <QueryState
                                    loading={loading && !catalog}
                                    error={error && !catalog ? error : undefined}
                                    onRetry={onRetry}
                                    icon={<Sparkles aria-hidden className="size-4 text-chart-5" />}
                                    errorTitle={copy.requestFailed}
                                    emptyDescription={copy.noMatchingResources('skills')}
                                    empty={
                                        !loading && !activeItems.length
                                            ? catalogTab === 'installed'
                                                ? copy.label('noInstalledSkills')
                                                : catalogTab === 'available'
                                                  ? copy.label('noCatalogSkills')
                                                  : copy.label('noAttentionSkills')
                                            : undefined
                                    }
                                    loadingLabel={copy.loadingResource('skills')}
                                    retryLabel={copy.retry}
                                >
                                    <div className="flex flex-col gap-2">
                                        {activeItems.map((item) => {
                                            const id = text(item, 'id')
                                            const installedItem = catalogTab === 'installed' || Boolean(item.installed)
                                            return (
                                                <ResourceRow
                                                    key={id || displayName(item)}
                                                    icon={
                                                        <Sparkles
                                                            aria-hidden
                                                            className="mt-0.5 size-4 shrink-0 text-chart-5"
                                                        />
                                                    }
                                                    title={displayName(item)}
                                                    description={text(item, 'description')}
                                                    metadata={`${text(item, 'version') || '—'} · ${text(item, 'source') || text(item, 'repository') || 'workspace'}`}
                                                    status={
                                                        <StatusBadge
                                                            status={
                                                                statusOf(item) === 'unknown'
                                                                    ? installedItem
                                                                        ? 'ready'
                                                                        : 'pending'
                                                                    : statusOf(item)
                                                            }
                                                            label={
                                                                installedItem
                                                                    ? copy.label('installed')
                                                                    : copy.label('previewStatus')
                                                            }
                                                        />
                                                    }
                                                    selected={id === text(selected, 'id')}
                                                    onSelect={() =>
                                                        installedItem ? onSelect(item) : onInstallPreview(item)
                                                    }
                                                />
                                            )
                                        })}
                                    </div>
                                </QueryState>
                                <Pagination {...pageProps} />
                            </TabsContent>
                        </Tabs>
                    ) : resource === 'toolsets' ? (
                        <Tabs
                            value={toolsetTab}
                            onValueChange={(value) => onToolsetTabChange(value as typeof toolsetTab)}
                            className="mt-4"
                        >
                            <TabsList className="grid w-full grid-cols-3">
                                <TabsTrigger value="all">
                                    {copy.label('all')} <Badge variant="secondary">{toolsetsCatalog?.total ?? 0}</Badge>
                                </TabsTrigger>
                                <TabsTrigger value="mcp">
                                    MCP{' '}
                                    <Badge variant="secondary">{toolsetTab === 'mcp' ? activeItems.length : '—'}</Badge>
                                </TabsTrigger>
                                <TabsTrigger value="command">
                                    {copy.label('command')}{' '}
                                    <Badge variant="secondary">
                                        {toolsetTab === 'command' ? activeItems.length : '—'}
                                    </Badge>
                                </TabsTrigger>
                            </TabsList>
                            <TabsContent value={toolsetTab} className="mt-3">
                                <QueryState
                                    loading={loading && !toolsetsCatalog}
                                    error={error && !toolsetsCatalog ? error : undefined}
                                    onRetry={onRetry}
                                    icon={<Wrench aria-hidden className="size-4 text-chart-2" />}
                                    errorTitle={copy.requestFailed}
                                    emptyDescription={copy.noMatchingResources('toolsets')}
                                    empty={!loading && !activeItems.length ? copy.noResources('toolsets') : undefined}
                                    loadingLabel={copy.loadingResource('toolsets')}
                                    retryLabel={copy.retry}
                                >
                                    <div className="flex flex-col gap-2">
                                        {activeItems.map((item) => {
                                            const id = text(item, 'id')
                                            const category = text(item, 'category') || text(item, 'type') || 'toolset'
                                            return (
                                                <ResourceRow
                                                    key={id || displayName(item, resource)}
                                                    icon={
                                                        <Wrench
                                                            aria-hidden
                                                            className="mt-0.5 size-4 shrink-0 text-chart-2"
                                                        />
                                                    }
                                                    title={displayName(item, resource)}
                                                    description={text(item, 'description')}
                                                    metadata={`${category} · ${numberText(item, 'toolCount') || '0'} ${copy.label('toolsCount')}`}
                                                    status={<StatusBadge status="ready" label={copy.label('ready')} />}
                                                    selected={id === text(selected, 'id')}
                                                    onSelect={() => onSelect(item)}
                                                />
                                            )
                                        })}
                                    </div>
                                </QueryState>
                                <Pagination {...pageProps} />
                            </TabsContent>
                        </Tabs>
                    ) : (
                        <div className="mt-4">
                            <QueryState
                                loading={loading && !managementCatalog}
                                error={error && !managementCatalog ? error : undefined}
                                onRetry={onRetry}
                                icon={
                                    <CurrentResourceIcon
                                        aria-hidden
                                        className={cn('size-4', currentResource.iconClassName)}
                                    />
                                }
                                errorTitle={copy.requestFailed}
                                emptyDescription={copy.noMatchingResources(resource)}
                                empty={!loading && !activeItems.length ? copy.noResources(resource) : undefined}
                                loadingLabel={copy.loadingResource(resource)}
                                retryLabel={copy.retry}
                            >
                                <div className="flex flex-col gap-2">
                                    {activeItems.map((item) => {
                                        const id = text(item, 'id')
                                        const ItemIcon = currentResource.icon
                                        const itemStatus =
                                            resource === 'connectors' ? connectorStatus(item) : statusOf(item)
                                        const metadata =
                                            resource === 'xperts'
                                                ? `${text(item, 'version') || '—'} · ${text(item, 'type') || 'assistant'}`
                                                : resource === 'databases'
                                                  ? `${text(item, 'type') || 'database'} · ${text(item, 'driver') || text(item, 'provider') || '—'}`
                                                  : resource === 'env'
                                                    ? `${text(item, 'variableCount') || numberText(item, 'variables') || '0'} ${copy.label('variablesCount')}`
                                                    : resource === 'knowledgebases'
                                                      ? `${text(item, 'documentCount') || numberText(item, 'documents') || '0'} ${copy.label('documentsCount')}`
                                                      : `${text(item, 'provider') || text(item, 'pluginName') || 'connector'} · ${text(item, 'version') || '—'}`
                                        return (
                                            <ResourceRow
                                                key={id || displayName(item, resource)}
                                                icon={
                                                    <ItemIcon
                                                        aria-hidden
                                                        className={cn(
                                                            'mt-0.5 size-4 shrink-0',
                                                            currentResource.iconClassName
                                                        )}
                                                    />
                                                }
                                                title={displayName(item, resource)}
                                                description={text(item, 'description') || text(item, 'summary')}
                                                metadata={metadata}
                                                status={
                                                    <StatusBadge
                                                        status={itemStatus === 'unknown' ? 'ready' : itemStatus}
                                                    />
                                                }
                                                selected={id === text(selected, 'id')}
                                                onSelect={() => onSelect(item)}
                                            />
                                        )
                                    })}
                                </div>
                            </QueryState>
                            <Pagination {...pageProps} />
                        </div>
                    )}
                </aside>
                <WorkspaceManagementResizeHandle
                    side="left"
                    value={listWidth}
                    min={240}
                    max={480}
                    label={copy.label('resizeList')}
                    onChange={onListWidthChange}
                />
                {children}
            </div>
        </>
    )
}
