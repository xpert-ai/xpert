import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { applyRemoteComponentTheme, Button } from '@xpert-ai/shadcn-ui'
import { connect, request } from '@xpert-ai/plugin-sdk/remote-component'
import { WorkspaceManagementResizeHandle, WorkspaceManagementShell } from './workbench-ui'
import { WorkspaceManagementTargetSelector, useWorkspaceManagementTargetSelection } from './workbench-target'
import { WorkspaceManagementCatalogPanel } from './workbench-catalog-panel'
import { WorkspaceManagementDetailPanel } from './workbench-detail-panel'
import { WorkspaceManagementReviewPanel } from './workbench-review-panel'
import { WorkbenchI18nProvider, getWorkbenchI18n } from './workbench-i18n'
import {
    catalogResponse,
    managementResponse,
    resources,
    toolsetsCatalogResponse,
    type Catalog,
    type RecordValue,
    type ResourceKey
} from './workbench-model'
import { connectorStatus, displayName, filePaths, isRecord, resourceId, statusOf, text } from './workbench-utils'

function App() {
    const [locale, setLocale] = useState('en-US')
    const [catalog, setCatalog] = useState<Catalog | null>(null)
    const [searchInput, setSearchInput] = useState('')
    const [search, setSearch] = useState('')
    const [catalogTab, setCatalogTab] = useState<'installed' | 'available' | 'attention'>('installed')
    const [toolsetTab, setToolsetTab] = useState<'all' | 'mcp' | 'command'>('all')
    const [toolsetsCatalog, setToolsetsCatalog] = useState<RecordValue | null>(null)
    const [managementCatalog, setManagementCatalog] = useState<RecordValue | null>(null)
    const [catalogResource, setCatalogResource] = useState<ResourceKey | null>(null)
    const [page, setPage] = useState(1)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [selected, setSelected] = useState<RecordValue | null>(null)
    const [inspection, setInspection] = useState<RecordValue | null>(null)
    const [file, setFile] = useState<RecordValue | null>(null)
    const [preview, setPreview] = useState<RecordValue | null>(null)
    const [capabilities, setCapabilities] = useState<RecordValue | null>(null)
    const [bindingPreview, setBindingPreview] = useState<RecordValue | null>(null)
    const [resourceOperation, setResourceOperation] = useState<RecordValue | null>(null)
    const [detailTab, setDetailTab] = useState<'overview' | 'files' | 'revision' | 'tools' | 'capabilities'>('overview')
    const [resource, setResource] = useState<ResourceKey>('skills')
    const [listWidth, setListWidth] = useState(304)
    const [reviewWidth, setReviewWidth] = useState(272)
    const [connected, setConnected] = useState(false)
    const [detailLoading, setDetailLoading] = useState(false)
    const [actionLoading, setActionLoading] = useState<string | null>(null)
    const [contextRevision, setContextRevision] = useState(0)
    const requestRevision = useRef(0)
    const initializedContext = useRef(false)
    const {
        targets,
        projectId,
        setProjectId,
        runtimeProjectId,
        targetsLoading,
        targetError,
        enabledResources,
        refreshTargets
    } = useWorkspaceManagementTargetSelection(connected, locale, contextRevision)
    const copy = getWorkbenchI18n(locale)
    const installed = catalog?.installed?.items ?? []
    const available = catalog?.available?.items ?? []
    const attention = useMemo(
        () =>
            [...installed, ...available].filter((item) =>
                ['failed', 'error', 'conflict', 'pending_auth', 'needs_confirmation'].includes(statusOf(item))
            ),
        [installed, available]
    )
    const activeItems =
        resource === 'skills'
            ? catalogResource === 'skills'
                ? catalogTab === 'installed'
                    ? installed
                    : catalogTab === 'available'
                      ? available
                      : attention
                : []
            : catalogResource === resource
              ? Array.isArray((resource === 'toolsets' ? toolsetsCatalog : managementCatalog)?.items)
                  ? ((resource === 'toolsets' ? toolsetsCatalog : managementCatalog)!.items as RecordValue[])
                  : []
              : []

    const resetSelection = () => {
        setSelected(null)
        setInspection(null)
        setFile(null)
        setPreview(null)
        setCapabilities(null)
        setBindingPreview(null)
        setResourceOperation(null)
        setDetailTab('overview')
        setDetailLoading(false)
        setActionLoading(null)
    }

    const load = async () => {
        const currentRequest = ++requestRevision.current
        if (!connected || !projectId || (enabledResources.length > 0 && !enabledResources.includes(resource))) {
            setCatalog(null)
            setToolsetsCatalog(null)
            setManagementCatalog(null)
            setCatalogResource(null)
            setLoading(false)
            return
        }
        // A unified workbench shares one list surface across resources. Clear the
        // active resource snapshot before loading so a slow or failed request
        // cannot leave the previous tab's rows visible under the new heading.
        setCatalogResource(null)
        if (resource === 'skills') setCatalog(null)
        else if (resource === 'toolsets') setToolsetsCatalog(null)
        else setManagementCatalog(null)
        setLoading(true)
        setError('')
        try {
            const result = await request('requestData', {
                query: {
                    search,
                    page,
                    pageSize: 20,
                    parameters: {
                        projectId,
                        resource,
                        ...(resource === 'toolsets' && toolsetTab !== 'all' ? { category: toolsetTab } : {})
                    }
                }
            })
            if (currentRequest !== requestRevision.current) return
            if (resource === 'toolsets') {
                setToolsetsCatalog(toolsetsCatalogResponse.parse(result).item)
                setCatalogResource('toolsets')
                setCatalog(null)
                setManagementCatalog(null)
            } else if (resource === 'skills') {
                setCatalog(catalogResponse.parse(result).item)
                setCatalogResource('skills')
                setToolsetsCatalog(null)
                setManagementCatalog(null)
            } else {
                setManagementCatalog(toolsetsCatalogResponse.parse(result).item)
                setCatalogResource(resource)
                setCatalog(null)
                setToolsetsCatalog(null)
            }
        } catch (cause) {
            if (currentRequest !== requestRevision.current) return
            setError(cause instanceof Error ? cause.message : copy.label('loadWorkspaceFailed'))
        } finally {
            if (currentRequest === requestRevision.current) setLoading(false)
        }
    }

    const inspect = async (item: RecordValue) => {
        const id = resourceId(item, resource)
        if (!id) return
        setSelected(item)
        setInspection(null)
        setFile(null)
        setPreview(null)
        setCapabilities(null)
        setBindingPreview(null)
        setResourceOperation(null)
        setDetailTab('overview')
        setDetailLoading(true)
        setError('')
        // Database health is an explicit detail action. Selecting a catalog row
        // should remain available even when the configured connection is down.
        // The catalog snapshot is sufficient for the initial detail surface and
        // avoids turning a real health failure into a Workbench request error.
        if (resource === 'databases') {
            setInspection({
                ...item,
                status: 'unknown',
                summary: text(item, 'summary') || copy.label('databaseCatalogLoaded')
            })
            setDetailLoading(false)
            return
        }
        // Knowledgebase catalog rows already include the bounded revision and
        // index summary. Keep that snapshot as a stable fallback while the
        // explicit index-status action can refresh live embedding/graph state.
        if (resource === 'knowledgebases') {
            setInspection({
                ...item,
                status: statusOf(item) === 'unknown' ? 'ok' : statusOf(item),
                summary:
                    text(item, 'summary') || `Knowledgebase ${displayName(item, resource)} is available in the catalog.`
            })
            setDetailLoading(false)
            return
        }
        if (resource === 'connectors' && !isRecord(item.connector)) {
            const status = connectorStatus(item)
            setInspection({
                status,
                summary: copy.label('connectorNotBound'),
                provider: text(item, 'provider'),
                available: item.available !== false,
                installed: false,
                health: isRecord(item.health)
                    ? item.health
                    : { status, healthy: false, hasError: status === 'unavailable' }
            })
            setDetailLoading(false)
            return
        }
        try {
            const result = managementResponse.parse(
                await request('requestData', {
                    query: {
                        parameters:
                            resource === 'toolsets'
                                ? { operation: 'inspect', resource, toolsetId: id, projectId }
                                : resource === 'skills'
                                  ? { operation: 'inspect', resource, skillId: id, projectId }
                                  : resource === 'xperts'
                                    ? {
                                          operation: 'inspect',
                                          resource,
                                          xpertId: id,
                                          expectedRevision: text(item, 'revision') || undefined,
                                          projectId
                                      }
                                    : resource === 'databases'
                                      ? { operation: 'health', resource, databaseId: id, projectId }
                                      : resource === 'env'
                                        ? {
                                              operation: 'inspect',
                                              resource,
                                              environmentId: id,
                                              expectedRevision: text(item, 'revision') || undefined,
                                              projectId
                                          }
                                        : resource === 'knowledgebases'
                                          ? {
                                                operation: 'index_status',
                                                resource,
                                                knowledgebaseId: id,
                                                expectedRevision: text(item, 'revision') || undefined,
                                                projectId
                                            }
                                          : {
                                                operation: 'health',
                                                resource,
                                                ...(resource === 'connectors' &&
                                                !text(item, 'id') &&
                                                !isRecord(item?.connector)
                                                    ? { connectorProvider: id }
                                                    : isRecord(item?.connector) && text(item?.connector, 'id')
                                                      ? { connectorId: text(item?.connector, 'id') }
                                                      : { connectorId: id }),
                                                expectedRevision: text(item, 'revision') || undefined,
                                                projectId
                                            }
                    }
                })
            )
            setInspection(result.item)
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('inspectSkillFailed'))
        } finally {
            setDetailLoading(false)
        }
    }

    const readFile = async (path: string) => {
        if (!selected) return
        setActionLoading('read')
        setError('')
        try {
            const result = managementResponse.parse(
                await request('requestData', {
                    query: {
                        parameters: {
                            operation: 'read',
                            resource: 'skills',
                            skillId: text(selected, 'id'),
                            path,
                            expectedRevision: text(inspection, 'revision'),
                            projectId
                        }
                    }
                })
            )
            setFile(result.item)
            if (statusOf(result.item) !== 'ok') setError(text(result.item, 'summary'))
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('readSkillFileFailed'))
        } finally {
            setActionLoading(null)
        }
    }

    const loadCapabilities = async () => {
        if (!selected || resource !== 'toolsets') return
        const toolsetId = text(selected, 'id')
        if (!toolsetId) return
        setActionLoading('capabilities')
        setError('')
        try {
            const result = managementResponse.parse(
                await request('requestData', {
                    query: {
                        parameters: {
                            operation: 'capabilities',
                            resource: 'toolsets',
                            toolsetId,
                            expectedRevision: text(inspection, 'revision'),
                            projectId
                        }
                    }
                })
            )
            setCapabilities(result.item)
            if (statusOf(result.item) !== 'ok') setError(text(result.item, 'summary'))
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('mcpCapabilitiesFailed'))
        } finally {
            setActionLoading(null)
        }
    }

    const installPreview = async (item: RecordValue) => {
        setSelected(item)
        setInspection(null)
        setFile(null)
        setPreview(null)
        setDetailTab('revision')
        setDetailLoading(true)
        setError('')
        try {
            const result = managementResponse.parse(
                await request('requestData', {
                    query: {
                        parameters: {
                            operation: 'install-preview',
                            resource: 'skills',
                            indexId: text(item, 'id'),
                            expectedRevision: text(item, 'revision'),
                            projectId
                        }
                    }
                })
            )
            setPreview(result.item)
            if (statusOf(result.item) !== 'ok') setError(text(result.item, 'summary'))
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('installPreviewFailed'))
        } finally {
            setDetailLoading(false)
        }
    }

    const previewBinding = async () => {
        if (!selected || resource !== 'toolsets') return
        const toolsetId = text(selected, 'id')
        if (!toolsetId) return
        setActionLoading('binding-preview')
        setError('')
        try {
            const result = managementResponse.parse(
                await request('requestData', {
                    query: {
                        parameters: {
                            operation: 'binding-preview',
                            resource: 'toolsets',
                            toolsetId,
                            expectedRevision: text(inspection, 'revision'),
                            projectId
                        }
                    }
                })
            )
            setBindingPreview(result.item)
            if (statusOf(result.item) !== 'ok') setError(text(result.item, 'summary'))
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('bindingPreviewFailed'))
        } finally {
            setActionLoading(null)
        }
    }

    const runResourceOperation = async (operation: string) => {
        if (!selected) return
        const id = text(selected, 'id')
        if (!id) return
        setActionLoading(operation)
        setError('')
        setResourceOperation(null)
        // Detail actions have operation-specific revisions. Database schema/table
        // metadata and knowledgebase document/index status do not share the
        // catalog revision, so let the service calculate a fresh revision.
        const expectedRevision =
            resource === 'databases' || resource === 'knowledgebases'
                ? undefined
                : text(inspection, 'revision') || text(selected, 'revision') || undefined
        const parameters =
            resource === 'xperts'
                ? { operation, resource, xpertId: id, expectedRevision, maxChanges: 50, projectId }
                : resource === 'databases'
                  ? { operation, resource, databaseId: id, expectedRevision, page: 1, pageSize: 50, projectId }
                  : resource === 'env'
                    ? { operation, resource, expectedRevision, projectId }
                    : resource === 'knowledgebases'
                      ? { operation, resource, knowledgebaseId: id, expectedRevision, page: 1, pageSize: 50, projectId }
                      : {
                            operation,
                            resource,
                            pluginName: text(selected, 'pluginName') || undefined,
                            page: 1,
                            pageSize: 50,
                            projectId
                        }
        try {
            const result = managementResponse.parse(await request('requestData', { query: { parameters } }))
            setResourceOperation(result.item)
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : copy.label('resourceStatusFailed'))
        } finally {
            setActionLoading(null)
        }
    }

    // Keep Skills usable while the host context is loading. Once the target
    // response arrives, only resources explicitly enabled for this Assistant
    // remain selectable. This prevents a transient click from issuing an
    // unsupported Toolsets request.
    const visibleResources = enabledResources.length
        ? enabledResources
        : targetsLoading
          ? ['skills']
          : ['skills', 'toolsets']

    useEffect(() => {
        return connect(
            ({ locale: nextLocale, theme }, changed) => {
                applyRemoteComponentTheme(nextLocale, theme)
                setLocale(nextLocale)
                setConnected(true)
                if (changed && initializedContext.current) setContextRevision((revision) => revision + 1)
                initializedContext.current = true
            },
            () => {
                setCatalog(null)
                setCatalogResource(null)
                resetSelection()
                setError('')
            }
        )
    }, [])

    useEffect(() => {
        if (!enabledResources.length || visibleResources.includes(resource)) return
        const next = visibleResources.find((entry): entry is ResourceKey =>
            resources.some((item) => item.key === entry)
        )
        if (next) {
            setResource(next)
            setPage(1)
            setSearchInput('')
            setSearch('')
            resetSelection()
        }
    }, [enabledResources, resource])

    useEffect(() => {
        resetSelection()
        if (
            connected &&
            resources.some((entry) => entry.key === resource) &&
            (!enabledResources.length || enabledResources.includes(resource))
        )
            void load()
    }, [connected, contextRevision, projectId, search, page, resource, toolsetTab, enabledResources])

    useEffect(() => {
        const timer = window.setTimeout(() => {
            setSearch(searchInput)
            setPage(1)
        }, 250)
        return () => window.clearTimeout(timer)
    }, [searchInput])

    const currentResource = resources.find((entry) => entry.key === resource) ?? resources[0]
    const selectedStatus = text(inspection ?? selected, 'status') || (inspection ? 'ok' : '')
    const fileList = useMemo(() => filePaths(inspection?.files), [inspection])
    const total =
        resource === 'skills'
            ? catalogTab === 'installed'
                ? (catalog?.installed?.total ?? 0)
                : catalogTab === 'available'
                  ? (catalog?.available?.total ?? 0)
                  : attention.length
            : Number((resource === 'toolsets' ? toolsetsCatalog : managementCatalog)?.total ?? activeItems.length)
    const pages = Math.max(1, Math.ceil(total / 20))
    return (
        <WorkbenchI18nProvider locale={locale}>
            <WorkspaceManagementShell
                className="workspace-management-workbench"
                title={copy.shellTitle}
                description={copy.shellDescription}
                scope={
                    <WorkspaceManagementTargetSelector
                        connected={connected}
                        projectId={projectId}
                        runtimeProjectId={runtimeProjectId}
                        targets={targets}
                        targetsLoading={targetsLoading}
                        targetError={targetError}
                        onProjectChange={setProjectId}
                        onRefresh={refreshTargets}
                    />
                }
                actions={
                    <Button variant="outline" size="sm" disabled={!connected || loading} onClick={() => void load()}>
                        {copy.refresh}
                    </Button>
                }
            >
                <div className="flex min-h-0 flex-1 flex-col">
                    <WorkspaceManagementCatalogPanel
                        resource={resource}
                        visibleResources={visibleResources}
                        catalogTab={catalogTab}
                        toolsetTab={toolsetTab}
                        installed={installed}
                        available={available}
                        attention={attention}
                        activeItems={activeItems}
                        catalog={catalog}
                        toolsetsCatalog={toolsetsCatalog}
                        managementCatalog={managementCatalog}
                        loading={loading}
                        error={error}
                        searchInput={searchInput}
                        total={total}
                        page={page}
                        pages={pages}
                        selected={selected}
                        listWidth={listWidth}
                        reviewWidth={reviewWidth}
                        onListWidthChange={setListWidth}
                        onResourceChange={(nextResource) => {
                            setResource(nextResource)
                            setPage(1)
                            setSearchInput('')
                            setSearch('')
                            if (nextResource === 'toolsets') setToolsetTab('all')
                        }}
                        onSearchChange={setSearchInput}
                        onClearSearch={() => {
                            setSearchInput('')
                            setSearch('')
                            setPage(1)
                        }}
                        onCatalogTabChange={(value) => {
                            setCatalogTab(value)
                            setPage(1)
                            resetSelection()
                        }}
                        onToolsetTabChange={(value) => {
                            setToolsetTab(value)
                            setPage(1)
                            resetSelection()
                        }}
                        onRetry={() => void load()}
                        onPageChange={setPage}
                        onSelect={(item) => void inspect(item)}
                        onInstallPreview={(item) => void installPreview(item)}
                    >
                        <WorkspaceManagementDetailPanel
                            error={error}
                            catalog={catalog}
                            toolsetsCatalog={toolsetsCatalog}
                            managementCatalog={managementCatalog}
                            selected={selected}
                            detailLoading={detailLoading}
                            actionLoading={actionLoading}
                            resource={resource}
                            currentResource={currentResource}
                            selectedStatus={selectedStatus}
                            fileList={fileList}
                            inspection={inspection}
                            preview={preview}
                            file={file}
                            capabilities={capabilities}
                            resourceOperation={resourceOperation}
                            detailTab={detailTab}
                            setDetailTab={(value) => setDetailTab(value)}
                            readFile={(path) => void readFile(path)}
                            loadCapabilities={() => void loadCapabilities()}
                            previewBinding={() => void previewBinding()}
                            runResourceOperation={(operation) => void runResourceOperation(operation)}
                        />
                        <WorkspaceManagementResizeHandle
                            side="right"
                            value={reviewWidth}
                            min={224}
                            max={420}
                            label={copy.label('resizeReview')}
                            onChange={setReviewWidth}
                        />

                        <WorkspaceManagementReviewPanel
                            resource={resource}
                            selectedStatus={selectedStatus}
                            inspection={inspection}
                            preview={preview}
                            bindingPreview={bindingPreview}
                            projectId={projectId}
                        />
                    </WorkspaceManagementCatalogPanel>
                </div>
            </WorkspaceManagementShell>
        </WorkbenchI18nProvider>
    )
}

createRoot(document.getElementById('root')!).render(<App />)
