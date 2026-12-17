import { FolderDialog } from './folder-dialog'
import * as React from 'react'
import { WORKBENCH_FILE_OPEN_COMMAND, type WorkbenchOpenFile } from '@xpert-ai/contracts'
import {
    Button,
    InputGroup,
    InputGroupAddon,
    InputGroupInput,
    ScrollArea,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    TooltipProvider,
    cn
} from '@xpert-ai/shadcn-ui'
import { Search } from '@/icons/hugeicons'
import {
    executeAction,
    executeFileAction,
    invokeClientCommand,
    notify,
    requestData,
    sendToHost,
    clearPendingRequests
} from './bridge'
import { DocumentListRow, sortDocumentRows } from './document-components'
import { KnowledgeGraphPanel } from './graph-components'
import { t } from './i18n'
import { DocumentToolbar, KnowledgebaseEmptyState, KnowledgebaseHeader } from './layout-components'
import { WorkbenchPreviewPanel } from './preview-components'
import { useDocumentSelection } from './use-document-selection'
import { useWorkbenchHost } from './use-workbench-host'
import type {
    DocumentPreview,
    DocumentRow,
    GraphEvidenceChunk,
    GraphNodeDetail,
    GraphSummary,
    KnowledgebaseRow
} from './types'
import { compact, normalizeFileSize, readError, type KnowledgeWorkbenchCitationTarget } from './utils'

declare const ReactDOM: any

// Keep the preview column as a percentage so it adapts to different workbench widths.
const DEFAULT_PREVIEW_WIDTH_PERCENT = 54
const MIN_PREVIEW_WIDTH_PERCENT = 28
const MAX_PREVIEW_WIDTH_PERCENT = 72
const MIN_WORKBENCH_COLUMN_WIDTH = 320
const RESIZE_HANDLE_WIDTH = 10

function App() {
    const host = useWorkbenchHost({ openCitation, resetContext })
    const ready = !!host
    const canSelectForChat = host?.canSelectForChat
    const [loading, setLoading] = React.useState(false)
    const [error, setError] = React.useState<string | null>(null)
    const [knowledgebases, setKnowledgebases] = React.useState<KnowledgebaseRow[]>([])
    const [activeKnowledgebaseId, setActiveKnowledgebaseId] = React.useState('')
    const [parentId, setParentId] = React.useState<string | null>(null)
    const [breadcrumb, setBreadcrumb] = React.useState<Array<{ id: string; name?: string }>>([])
    const [items, setItems] = React.useState<DocumentRow[]>([])
    const [total, setTotal] = React.useState(0)
    const [search, setSearch] = React.useState('')
    const [page, setPage] = React.useState(1)
    const [pageSize] = React.useState(20)
    const [preview, setPreview] = React.useState<DocumentPreview | null>(null)
    const [previewMode, setPreviewMode] = React.useState<'markdown' | 'text'>('markdown')
    const [viewMode, setViewMode] = React.useState<'documents' | 'graph'>('documents')
    const [graph, setGraph] = React.useState<GraphSummary | null>(null)
    const [graphLoading, setGraphLoading] = React.useState(false)
    const [graphSearch, setGraphSearch] = React.useState('')
    const [graphEntityType, setGraphEntityType] = React.useState('')
    const [graphRelationType, setGraphRelationType] = React.useState('')
    const [focusedGraphNodeId, setFocusedGraphNodeId] = React.useState<string | null>(null)
    const [focusedGraphNodeDetail, setFocusedGraphNodeDetail] = React.useState<GraphNodeDetail | null>(null)
    const [graphDetailLoading, setGraphDetailLoading] = React.useState(false)
    const [highlightedChunkId, setHighlightedChunkId] = React.useState<string | null>(null)
    const listRequest = React.useRef(0)
    const graphRequest = React.useRef(0)
    const detailRequest = React.useRef(0)
    const searchTimer = React.useRef<number | undefined>(undefined)
    const [saving, setSaving] = React.useState(false)
    const [sortMode, setSortMode] = React.useState<'updated' | 'name'>('updated')
    const [createFolderDialogOpen, setCreateFolderDialogOpen] = React.useState(false)
    const [folderNameInput, setFolderNameInput] = React.useState('')
    const [previewWidth, setPreviewWidth] = React.useState(DEFAULT_PREVIEW_WIDTH_PERCENT)
    const [isNarrowViewport, setIsNarrowViewport] = React.useState(isNarrowWorkbenchViewport)
    const layoutRef = React.useRef<HTMLElement | null>(null)
    const fileInputRef = React.useRef<HTMLInputElement | null>(null)

    const activeKnowledgebase = knowledgebases.find((item) => item.id === activeKnowledgebaseId) ?? null
    const { selected, toggleDocument } = useDocumentSelection(canSelectForChat ? activeKnowledgebase?.id : undefined)
    const visibleItems = React.useMemo(() => sortDocumentRows(items, sortMode), [items, sortMode])
    const graphSupported = activeKnowledgebase?.graphEnabled === true
    const graphNodes = graph?.nodes ?? []
    const graphEdges = graph?.edges ?? []
    const focusedGraphNode = graphNodes.find((node) => node.id === focusedGraphNodeId) ?? null
    const focusedGraphEdges = focusedGraphNode
        ? graphEdges.filter((edge) => edge.source === focusedGraphNode.id || edge.target === focusedGraphNode.id)
        : []

    const loadData = React.useCallback(
        async (
            options: {
                documentId?: string
                chunkId?: string
                nextSearch?: string
                nextPage?: number
                nextParentId?: string | null
                nextKbId?: string
            } = {}
        ) => {
            if (!ready) {
                return
            }
            const resolvedKbId = options.nextKbId ?? activeKnowledgebaseId
            const request = ++listRequest.current
            window.clearTimeout(searchTimer.current)
            setLoading(true)
            setError(null)
            try {
                const data = await requestData({
                    page: options.nextPage ?? page,
                    pageSize,
                    search: options.nextSearch ?? search,
                    parameters: compact({
                        knowledgebaseId: resolvedKbId,
                        parentId: options.nextParentId === undefined ? parentId : options.nextParentId,
                        documentId: options.documentId,
                        chunkId: options.chunkId
                    })
                })
                if (listRequest.current !== request) return
                const summary = data.summary ?? {}
                const nextKbs = summary.knowledgebases ?? []
                const nextKbId = summary.activeKnowledgebaseId ?? ''
                if (!nextKbId && resolvedKbId && nextKbs.length && !nextKbs.some((kb) => kb.id === resolvedKbId)) {
                    // A saved link may point to a library that has since been disconnected.
                    changeKnowledgebase(nextKbs[0].id)
                    return
                }
                setKnowledgebases(nextKbs)
                setActiveKnowledgebaseId(nextKbId)
                if (nextKbId !== activeKnowledgebaseId) {
                    setPreview(null)
                }
                setItems(data.items ?? [])
                setTotal(data.total ?? 0)
                setBreadcrumb(summary.breadcrumb ?? [])
                if (
                    summary.selectedDocument &&
                    (!summary.selectedDocument.document.knowledgebaseId ||
                        summary.selectedDocument.document.knowledgebaseId === nextKbId)
                ) {
                    setPreview(summary.selectedDocument)
                } else if (options.documentId) {
                    setPreview(null)
                }
            } catch (loadError) {
                if (request !== listRequest.current) return
                setError(readError(loadError))
                if (options.documentId) setPreview(null)
            } finally {
                if (listRequest.current === request) setLoading(false)
            }
        },
        [ready, activeKnowledgebaseId, page, pageSize, search, parentId]
    )

    const loadGraphData = React.useCallback(
        async (
            options: {
                nextKbId?: string
                nextSearch?: string
                nextEntityType?: string
                nextRelationType?: string
                nextFocusEntityId?: string | null
            } = {}
        ) => {
            if (!ready) {
                return
            }
            const resolvedKbId = options.nextKbId ?? activeKnowledgebaseId
            if (!resolvedKbId) {
                return
            }
            const request = ++graphRequest.current
            setGraphLoading(true)
            setError(null)
            try {
                const entityType = options.nextEntityType === undefined ? graphEntityType : options.nextEntityType
                const relationType =
                    options.nextRelationType === undefined ? graphRelationType : options.nextRelationType
                const focusEntityId =
                    options.nextFocusEntityId === undefined ? focusedGraphNodeId : options.nextFocusEntityId
                const data = await requestData({
                    page: 1,
                    pageSize: 1,
                    search: options.nextSearch ?? graphSearch,
                    parameters: compact({
                        table: 'graph',
                        knowledgebaseId: resolvedKbId,
                        entityType,
                        relationType,
                        focusEntityId,
                        take: 120
                    })
                })
                if (graphRequest.current !== request) return
                const summary = data.summary ?? {}
                if (summary.knowledgebases?.length) {
                    setKnowledgebases(summary.knowledgebases)
                }
                setGraph(summary.graph ?? null)
            } catch (graphError) {
                if (graphRequest.current !== request) return
                setError(readError(graphError))
                setGraph(null)
            } finally {
                if (graphRequest.current === request) setGraphLoading(false)
            }
        },
        [ready, activeKnowledgebaseId, graphSearch, graphEntityType, graphRelationType, focusedGraphNodeId]
    )

    const loadGraphNodeDetail = React.useCallback(
        async (entityId: string) => {
            if (!ready || !activeKnowledgebaseId) {
                return
            }
            const request = ++detailRequest.current
            setGraphDetailLoading(true)
            setError(null)
            try {
                const data = await requestData({
                    page: 1,
                    pageSize: 1,
                    parameters: compact({
                        table: 'graph-node-detail',
                        knowledgebaseId: activeKnowledgebaseId,
                        entityId,
                        neighborHops: 1,
                        take: 6,
                        mentionTake: 3
                    })
                })
                if (detailRequest.current !== request) return
                setFocusedGraphNodeDetail(data.summary?.graphNodeDetail ?? null)
            } catch (detailError) {
                if (detailRequest.current !== request) return
                setFocusedGraphNodeDetail(null)
                setError(readError(detailError))
            } finally {
                if (detailRequest.current === request) setGraphDetailLoading(false)
            }
        },
        [ready, activeKnowledgebaseId]
    )

    // The host resends init on theme or language changes. Only navigation should reset the reader.
    React.useEffect(() => {
        if (!host) return
        if (host.target) openCitation(host.target)
        else changeKnowledgebase(host.knowledgebaseId)
    }, [host?.knowledgebaseId, host?.target?.documentId, host?.target?.chunkId])

    React.useEffect(() => () => window.clearTimeout(searchTimer.current), [])

    function searchDocuments(value: string) {
        setSearch(value)
        setPage(1)
        window.clearTimeout(searchTimer.current)
        searchTimer.current = window.setTimeout(() => {
            void loadData({ nextPage: 1, nextSearch: value })
        }, 250)
    }

    React.useEffect(() => {
        if (!graphSupported && viewMode === 'graph') {
            setViewMode('documents')
            setFocusedGraphNodeId(null)
            setFocusedGraphNodeDetail(null)
        }
    }, [graphSupported, viewMode])

    React.useEffect(() => {
        if (viewMode !== 'graph' || !graphSupported) {
            setGraphLoading(false)
            return
        }
        const timer = window.setTimeout(() => {
            void loadGraphData()
        }, 250)
        return () => {
            window.clearTimeout(timer)
            graphRequest.current++
        }
    }, [
        viewMode,
        graphSupported,
        activeKnowledgebaseId,
        graphSearch,
        graphEntityType,
        graphRelationType,
        focusedGraphNodeId
    ])

    React.useEffect(() => {
        if (viewMode !== 'graph' || !graphSupported || !focusedGraphNodeId) {
            setFocusedGraphNodeDetail(null)
            setGraphDetailLoading(false)
            return
        }
        const timer = window.setTimeout(() => {
            void loadGraphNodeDetail(focusedGraphNodeId)
        }, 120)
        return () => {
            window.clearTimeout(timer)
            detailRequest.current++
        }
    }, [viewMode, graphSupported, focusedGraphNodeId, loadGraphNodeDetail])

    React.useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) {
            return
        }

        const media = window.matchMedia('(max-width: 760px)')
        const syncViewport = () => setIsNarrowViewport(media.matches)
        syncViewport()
        media.addEventListener?.('change', syncViewport)
        return () => media.removeEventListener?.('change', syncViewport)
    }, [])

    React.useEffect(() => {
        if (!ready) return
        const resize = () =>
            sendToHost('resize', {
                height: document.documentElement.scrollHeight,
                viewportBound: true
            })
        resize()
        const timer = window.setTimeout(resize, 60)
        return () => window.clearTimeout(timer)
    })

    function resetKnowledgebase(value: string) {
        setItems([])
        setBreadcrumb([])
        setTotal(0)
        setSearch('')
        setFolderNameInput('')
        setCreateFolderDialogOpen(false)
        setActiveKnowledgebaseId(value)
        setParentId(null)
        setPage(1)
        setPreview(null)
        setGraph(null)
        setGraphSearch('')
        setGraphEntityType('')
        setGraphRelationType('')
        setFocusedGraphNodeId(null)
        setFocusedGraphNodeDetail(null)
        setViewMode('documents')
        setHighlightedChunkId(null)
    }

    function changeKnowledgebase(value: string) {
        resetKnowledgebase(value)
        void loadData({ nextKbId: value, nextParentId: null, nextPage: 1, nextSearch: '' })
    }

    function openFolder(id: string | null) {
        setParentId(id)
        setSearch('')
        setPage(1)
        setPreview(null)
        setHighlightedChunkId(null)
        void loadData({ nextParentId: id, nextPage: 1, nextSearch: '' })
    }

    const previewDocument = (row: DocumentRow) => {
        setHighlightedChunkId(null)
        setPreviewMode('markdown')
        setPreview({ document: row, chunks: [], totalChunks: row.chunkNum ?? 0 })
        void loadData({ documentId: row.id })
    }

    const uploadFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files: File[] = Array.from(event.target.files ?? [])
        event.target.value = ''
        if (!files.length || !activeKnowledgebaseId) {
            return
        }
        const request = listRequest.current
        setSaving(true)
        try {
            for (const file of files) {
                const result = await executeFileAction(
                    'upload_document',
                    file,
                    compact({
                        knowledgebaseId: activeKnowledgebaseId,
                        parentId,
                        process: true
                    })
                )
                if (result?.success === false) throw new Error(t('uploadFailed'))
            }
            notify(t('uploadDone'))
            if (request === listRequest.current) await loadData()
        } catch (uploadError) {
            notify(readError(uploadError), 'error')
        } finally {
            setSaving(false)
        }
    }

    const createFolder = async () => {
        const name = folderNameInput.trim()
        if (!name || !activeKnowledgebaseId) {
            return
        }
        const request = listRequest.current
        setSaving(true)
        try {
            const result = await executeAction(
                'create_folder',
                compact({
                    name,
                    knowledgebaseId: activeKnowledgebaseId,
                    parentId
                })
            )
            if (result?.success === false) throw new Error(t('createFailed'))
            setCreateFolderDialogOpen(false)
            setFolderNameInput('')
            if (request === listRequest.current) await loadData()
        } catch (folderError) {
            notify(readError(folderError), 'error')
        } finally {
            setSaving(false)
        }
    }

    const openOriginal = async (row: DocumentRow) => {
        const url = row.fileUrl || preview?.originalFile?.url
        if (!url) {
            return
        }
        const file = {
            id: row.id,
            name: row.name || 'source-document',
            mimeType: row.mimeType || preview?.originalFile?.mimeType,
            size: normalizeFileSize(row.size ?? preview?.originalFile?.size),
            url,
            previewUrl: url
        } satisfies WorkbenchOpenFile
        await invokeClientCommand(WORKBENCH_FILE_OPEN_COMMAND, file).catch((error) => notify(readError(error), 'error'))
    }

    function openCitation(target: KnowledgeWorkbenchCitationTarget) {
        if (target.knowledgebaseId && target.knowledgebaseId !== activeKnowledgebaseId) {
            resetKnowledgebase(target.knowledgebaseId)
        }
        setViewMode('documents')
        setParentId(null)
        setPage(1)
        setSearch('')
        setPreview(null)
        setPreviewMode('markdown')
        setHighlightedChunkId(target.chunkId ?? null)
        void loadData({
            documentId: target.documentId,
            chunkId: target.chunkId,
            nextParentId: null,
            nextSearch: '',
            nextPage: 1,
            nextKbId: target.knowledgebaseId
        })
    }

    function openGraphEvidence(chunk: GraphEvidenceChunk) {
        if (chunk.documentId)
            openCitation({
                documentId: chunk.documentId,
                chunkId: chunk.chunkId,
                knowledgebaseId: chunk.knowledgebaseId
            })
    }

    const openKnowledgebaseDocuments = async () => {
        if (!activeKnowledgebaseId) {
            return
        }

        await invokeClientCommand('workbench.navigation.open', {
            target: 'knowledgebase.documents',
            knowledgebaseId: activeKnowledgebaseId
        }).catch((error) => notify(readError(error), 'error'))
    }

    const resolvePreviewWidth = React.useCallback(
        (clientX: number) => {
            const rect = layoutRef.current?.getBoundingClientRect()
            if (!rect?.width) {
                return previewWidth
            }
            // Pixel minimum wins on narrow containers so neither pane collapses below usable width.
            const minByPixels = (MIN_WORKBENCH_COLUMN_WIDTH / rect.width) * 100
            const minWidth = Math.max(MIN_PREVIEW_WIDTH_PERCENT, Math.min(45, minByPixels))
            const maxWidth = Math.min(MAX_PREVIEW_WIDTH_PERCENT, 100 - minWidth)
            return clampPreviewWidth(((rect.right - clientX) / rect.width) * 100, minWidth, maxWidth)
        },
        [previewWidth]
    )

    const handlePreviewResizeStart = React.useCallback(
        (event: React.PointerEvent<HTMLDivElement>) => {
            if (isNarrowViewport) {
                return
            }

            event.preventDefault()
            const previousCursor = document.body.style.cursor
            const previousUserSelect = document.body.style.userSelect
            document.body.style.cursor = 'col-resize'
            document.body.style.userSelect = 'none'

            // Capture movement on document so dragging remains smooth outside the narrow handle.
            const onPointerMove = (moveEvent: PointerEvent) => {
                setPreviewWidth(resolvePreviewWidth(moveEvent.clientX))
            }
            const onPointerUp = () => {
                document.removeEventListener('pointermove', onPointerMove)
                document.removeEventListener('pointerup', onPointerUp)
                document.removeEventListener('pointercancel', onPointerUp)
                document.body.style.cursor = previousCursor
                document.body.style.userSelect = previousUserSelect
            }

            document.addEventListener('pointermove', onPointerMove)
            document.addEventListener('pointerup', onPointerUp)
            document.addEventListener('pointercancel', onPointerUp)
        },
        [isNarrowViewport, resolvePreviewWidth]
    )

    const handlePreviewResizeKeyDown = React.useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') {
            return
        }
        event.preventDefault()
        setPreviewWidth((current) => clampPreviewWidth(current + (event.key === 'ArrowLeft' ? 2 : -2)))
    }, [])

    const resetPreviewWidth = React.useCallback(() => {
        setPreviewWidth(DEFAULT_PREVIEW_WIDTH_PERCENT)
    }, [])

    const layoutStyle = React.useMemo<React.CSSProperties | undefined>(
        () =>
            isNarrowViewport
                ? undefined
                : {
                      gridTemplateColumns: `minmax(${MIN_WORKBENCH_COLUMN_WIDTH}px, ${
                          100 - previewWidth
                      }fr) ${RESIZE_HANDLE_WIDTH}px minmax(${MIN_WORKBENCH_COLUMN_WIDTH}px, ${previewWidth}fr)`
                  },
        [isNarrowViewport, previewWidth]
    )

    const pageCount = Math.max(1, Math.ceil(total / pageSize))

    return (
        <TooltipProvider>
            <main className="flex h-screen min-h-0 flex-col bg-background px-3 pb-3 font-sans text-sm text-foreground max-sm:px-2">
                {activeKnowledgebase || error ? (
                    <KnowledgebaseHeader
                        knowledgebases={knowledgebases}
                        current={activeKnowledgebase}
                        loading={loading || graphLoading || saving}
                        saving={saving}
                        onChange={changeKnowledgebase}
                        onManage={() => void openKnowledgebaseDocuments()}
                        onRefresh={() => void (viewMode === 'graph' ? loadGraphData() : loadData())}
                        onUpload={() => fileInputRef.current?.click()}
                    />
                ) : null}
                <input ref={fileInputRef} hidden multiple type="file" onChange={uploadFiles} />
                {error ? (
                    <div
                        role="alert"
                        className="my-2 max-h-24 overflow-auto break-words rounded-md border border-destructive/30 bg-destructive/10 p-2 text-destructive"
                    >
                        {error}
                    </div>
                ) : null}
                {!activeKnowledgebase ? (
                    <div role="status" className="grid flex-1 place-items-center text-muted-foreground">
                        {!ready || loading ? (
                            t('loading')
                        ) : error ? null : (
                            <KnowledgebaseEmptyState onRefresh={() => changeKnowledgebase('')} />
                        )}
                    </div>
                ) : (
                    <section
                        ref={layoutRef}
                        className={cn(
                            'grid min-h-0 flex-1 grid-cols-1 gap-0 pt-3 max-[760px]:gap-3',
                            viewMode === 'graph' || preview
                                ? 'max-[760px]:grid-rows-[minmax(0,0.92fr)_minmax(0,1.08fr)]'
                                : 'max-[760px]:grid-rows-1'
                        )}
                        style={layoutStyle}
                    >
                        <section className="flex min-h-0 min-w-0 flex-col overflow-hidden pr-2 max-[760px]:pr-0">
                            <DocumentToolbar
                                graphSupported={graphSupported}
                                viewMode={viewMode}
                                onModeChange={setViewMode}
                                search={search}
                                onSearch={searchDocuments}
                                sortMode={sortMode}
                                onSort={() => setSortMode((value) => (value === 'updated' ? 'name' : 'updated'))}
                                onNewFolder={() => setCreateFolderDialogOpen(true)}
                                loading={saving || loading}
                                breadcrumb={breadcrumb}
                                onNavigate={openFolder}
                                selectedCount={Object.keys(selected).length}
                                page={page}
                                pageCount={pageCount}
                                onPageChange={(nextPage) => {
                                    setPage(nextPage)
                                    void loadData({ nextPage })
                                }}
                            />
                            {viewMode === 'graph' ? (
                                <div className="flex flex-wrap items-center gap-1 py-2">
                                    <InputGroup className="min-w-28 flex-1">
                                        <InputGroupAddon>
                                            <Search aria-hidden />
                                        </InputGroupAddon>
                                        <InputGroupInput
                                            value={graphSearch}
                                            aria-label={t('searchEntities')}
                                            placeholder={t('searchEntities')}
                                            onChange={(event) => {
                                                setFocusedGraphNodeId(null)
                                                setFocusedGraphNodeDetail(null)
                                                setGraphSearch(event.target.value)
                                            }}
                                        />
                                    </InputGroup>
                                    <Select
                                        value={graphEntityType || '__all'}
                                        onValueChange={(value) => {
                                            setFocusedGraphNodeId(null)
                                            setFocusedGraphNodeDetail(null)
                                            setGraphEntityType(value === '__all' ? '' : value)
                                        }}
                                        disabled={!graph?.entityTypes?.length}
                                    >
                                        <SelectTrigger aria-label={t('entityType')} className="min-w-24 flex-1">
                                            <SelectValue placeholder={t('entityType')} />
                                        </SelectTrigger>
                                        <SelectContent position="popper">
                                            <SelectItem value="__all">{t('allTypes')}</SelectItem>
                                            {(graph?.entityTypes ?? []).map((type) => (
                                                <SelectItem key={type} value={type}>
                                                    {type}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    <Select
                                        value={graphRelationType || '__all'}
                                        onValueChange={(value) => {
                                            setFocusedGraphNodeId(null)
                                            setFocusedGraphNodeDetail(null)
                                            setGraphRelationType(value === '__all' ? '' : value)
                                        }}
                                        disabled={!graph?.relationTypes?.length}
                                    >
                                        <SelectTrigger className="min-w-24 flex-1">
                                            <SelectValue placeholder={t('relationType')} />
                                        </SelectTrigger>
                                        <SelectContent position="popper">
                                            <SelectItem value="__all">{t('allRelations')}</SelectItem>
                                            {(graph?.relationTypes ?? []).map((type) => (
                                                <SelectItem key={type} value={type}>
                                                    {type}
                                                </SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                    {focusedGraphNodeId ? (
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => {
                                                setFocusedGraphNodeId(null)
                                                setFocusedGraphNodeDetail(null)
                                            }}
                                        >
                                            {t('clearFocus')}
                                        </Button>
                                    ) : null}
                                </div>
                            ) : null}
                            {viewMode === 'graph' ? (
                                <KnowledgeGraphPanel
                                    graph={graph}
                                    loading={graphLoading}
                                    searchTerm={graphSearch}
                                    focusedNodeId={focusedGraphNodeId}
                                    onFocusNode={(nodeId) => {
                                        setFocusedGraphNodeId(nodeId)
                                        setFocusedGraphNodeDetail(null)
                                    }}
                                    onClearFocus={() => {
                                        setFocusedGraphNodeId(null)
                                        setFocusedGraphNodeDetail(null)
                                    }}
                                />
                            ) : (
                                <div className="flex min-h-0 flex-1 flex-col">
                                    <ScrollArea className="min-h-0 flex-1 [&_[data-slot=scroll-area-viewport]>div]:!block">
                                        <div className="pb-16 max-[760px]:pb-2">
                                            <div className="space-y-1">
                                                {visibleItems.map((row) => (
                                                    <DocumentListRow
                                                        key={row.id}
                                                        row={row}
                                                        active={preview?.document.id === row.id}
                                                        selected={Boolean(selected[row.id])}
                                                        onOpen={() =>
                                                            row.isFolder ? openFolder(row.id) : previewDocument(row)
                                                        }
                                                        onToggle={
                                                            canSelectForChat ? () => toggleDocument(row) : undefined
                                                        }
                                                    />
                                                ))}
                                            </div>
                                            {!visibleItems.length ? (
                                                <div
                                                    role="status"
                                                    className="grid min-h-24 place-items-center text-muted-foreground"
                                                >
                                                    {loading
                                                        ? t('loading')
                                                        : search
                                                          ? t('noResults')
                                                          : t('noDocuments')}
                                                </div>
                                            ) : null}
                                        </div>
                                    </ScrollArea>
                                </div>
                            )}
                        </section>

                        <div
                            role="separator"
                            aria-label={t('resizePreview')}
                            aria-orientation="vertical"
                            aria-valuenow={Math.round(100 - previewWidth)}
                            aria-valuemin={100 - MAX_PREVIEW_WIDTH_PERCENT}
                            aria-valuemax={100 - MIN_PREVIEW_WIDTH_PERCENT}
                            tabIndex={0}
                            className="group relative flex touch-none cursor-col-resize items-stretch justify-center outline-none max-[760px]:hidden"
                            onPointerDown={handlePreviewResizeStart}
                            onKeyDown={handlePreviewResizeKeyDown}
                            onDoubleClick={resetPreviewWidth}
                        >
                            <span className="w-px bg-border transition-colors group-hover:bg-primary group-focus-visible:bg-primary" />
                            <span className="absolute top-1/2 h-4 w-1 rounded-full border-x border-muted-foreground/60 bg-background" />
                        </div>

                        <div
                            className={cn(
                                'grid min-h-0 min-w-0 grid-rows-1 pl-2 max-[760px]:pl-0',
                                !preview && viewMode === 'documents' && 'max-[760px]:hidden'
                            )}
                        >
                            <WorkbenchPreviewPanel
                                loading={loading}
                                viewMode={viewMode}
                                graph={graph}
                                focusedGraphNode={focusedGraphNode}
                                focusedGraphNodeDetail={focusedGraphNodeDetail}
                                focusedGraphEdges={focusedGraphEdges}
                                graphLoading={graphLoading}
                                graphDetailLoading={graphDetailLoading}
                                preview={preview}
                                previewMode={previewMode}
                                selected={selected}
                                highlightedChunkId={highlightedChunkId}
                                onFocusGraphNode={(nodeId) => {
                                    setFocusedGraphNodeId(nodeId)
                                    setFocusedGraphNodeDetail(null)
                                }}
                                onFilterGraphEntityType={(type) => {
                                    setFocusedGraphNodeId(null)
                                    setFocusedGraphNodeDetail(null)
                                    setGraphEntityType(type)
                                }}
                                onFilterGraphRelationType={(type) => {
                                    setFocusedGraphNodeId(null)
                                    setFocusedGraphNodeDetail(null)
                                    setGraphRelationType(type)
                                }}
                                onOpenGraphEvidence={openGraphEvidence}
                                onPreviewModeChange={setPreviewMode}
                                onOpenOriginal={(row) => {
                                    void openOriginal(row)
                                }}
                                onToggleDocument={canSelectForChat ? toggleDocument : undefined}
                            />
                        </div>
                    </section>
                )}

                <FolderDialog
                    open={createFolderDialogOpen}
                    onOpenChange={setCreateFolderDialogOpen}
                    name={folderNameInput}
                    onNameChange={setFolderNameInput}
                    loading={saving}
                    onCreate={createFolder}
                />
            </main>
        </TooltipProvider>
    )
}

function clampPreviewWidth(value: number, min = MIN_PREVIEW_WIDTH_PERCENT, max = MAX_PREVIEW_WIDTH_PERCENT) {
    return Math.min(Math.max(value, min), max)
}

function isNarrowWorkbenchViewport() {
    return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches
}

const root = ReactDOM.createRoot(document.getElementById('root'))
let contextRevision = 0
function resetContext() {
    clearPendingRequests()
    root.render(<App key={++contextRevision} />)
}
root.render(<App />)
