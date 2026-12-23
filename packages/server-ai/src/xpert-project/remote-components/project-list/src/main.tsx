import { TreeContext, useTree } from './use-tree'
import type { TreeNode } from '../../../../chat-conversation/project-tree/schema'
import { parseTreeState } from '../../../../chat-conversation/project-tree/schema'
import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { ArrowDown, ArrowUpRight, Folder, RefreshCw, Search, UserRound } from '@/icons/hugeicons'
import {
    applyRemoteComponentTheme,
    Button,
    Input,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
    Tabs,
    TabsContent,
    TabsHeader,
    TabsList,
    TabsTrigger
} from '@xpert-ai/shadcn-ui'
import {
    WORKBENCH_ASSISTANT_PROJECT_TARGET,
    WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
    WORKBENCH_NAVIGATION_OPEN_COMMAND,
    type WorkbenchNavigationOpenPayload,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { connect, request, saveViewState, scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import {
    directory,
    directoryState,
    labels,
    typeKey,
    typeLabel,
    type Conversation,
    type Project,
    type ProjectType
} from './model'
import { ProjectRows } from './project-rows'
import { useConversations } from './use-conversations'

const pageSize = 25
const commandResult = z.object({ success: z.boolean(), message: z.string().optional() })

function Directory({
    locale,
    initialQuery,
    viewKey
}: {
    locale: string
    initialQuery?: XpertViewQuery
    viewKey?: string
}) {
    const initial = useRef(
        directoryState.parse(
            directoryState.partial().safeParse(initialQuery?.parameters).success ? initialQuery?.parameters : {}
        )
    ).current
    const t = labels(locale)
    const [tab, setTab] = useState(initial.manageableOnly ? 'manageable' : 'all')
    const [search, setSearch] = useState(initial.directorySearch)
    const [query, setQuery] = useState(initial.directorySearch)
    const [type, setType] = useState<ProjectType | null>(
        initial.applicationKey && initial.projectTypeKey
            ? { applicationKey: initial.applicationKey, projectTypeKey: initial.projectTypeKey }
            : initial.unclassified
              ? {}
              : null
    )
    const [page, setPage] = useState(initial.directoryPage)
    const [revision, setRevision] = useState(0)
    const [data, setData] = useState<z.infer<typeof directory>>()
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState('')
    const [opening, setOpening] = useState<string>()
    const [navigationError, setNavigationError] = useState('')

    const [expanded, setExpanded] = useState<string[]>(initial.expandedProjectIds)
    const { entries, load, invalidate } = useConversations(t.conversationsFailed)
    const tree = useTree(initial.treeState)
    const openingRef = useRef(false)

    useEffect(() => {
        if (search.trim() === query) return
        const timer = window.setTimeout(() => {
            setQuery(search.trim())
            setPage(1)
        }, 200)
        return () => window.clearTimeout(timer)
    }, [search, query])

    useEffect(() => {
        let current = true
        setLoading(true)
        setError('')
        setNavigationError('')
        const parameters = {
            manageableOnly: tab === 'manageable',
            ...(type &&
                (type.applicationKey && type.projectTypeKey
                    ? { applicationKey: type.applicationKey, projectTypeKey: type.projectTypeKey }
                    : { unclassified: true }))
        }
        request('requestData', { query: { page, pageSize, search: query, parameters } })
            .then((response) => {
                if (!current) return
                const next = directory.parse(response)
                const lastPage = Math.max(1, Math.ceil(next.total / pageSize))
                if (page > lastPage) setPage(lastPage)
                else setData(next)
            })
            .catch((reason) => {
                if (current) setError(reason instanceof Error ? reason.message : t.failed)
            })
            .finally(() => {
                if (current) setLoading(false)
            })
        return () => {
            current = false
        }
    }, [query, type, tab, page, revision, t])

    useEffect(() => {
        if (!loading && !error)
            for (const row of data?.items ?? []) {
                if (expanded.includes(row.id)) {
                    const entry = entries[row.id]
                    const targetPage = tree.state.projectPages[row.id] ?? 1
                    if (!entry) void load(row.id)
                    else if (
                        !entry.loading &&
                        !entry.error &&
                        entry.page < targetPage &&
                        entry.items.length < entry.total
                    )
                        void load(row.id, entry.page + 1)
                }
            }
    }, [data, expanded, loading, error, load, revision, entries, tree.state.projectPages])

    const filter = {
        manageableOnly: tab === 'manageable',
        ...(type &&
            (type.applicationKey && type.projectTypeKey
                ? { applicationKey: type.applicationKey, projectTypeKey: type.projectTypeKey }
                : { unclassified: true }))
    }
    async function navigate(
        id: string,
        payload: WorkbenchNavigationOpenPayload,
        fallback: string,
        send = scopedRequest()
    ) {
        if (openingRef.current) return false
        openingRef.current = true
        setOpening(id)
        setNavigationError('')
        try {
            const response = commandResult.parse(
                await send('invokeClientCommand', {
                    commandKey: WORKBENCH_NAVIGATION_OPEN_COMMAND,
                    payload
                })
            )
            if (!response.success) throw Error(response.message || fallback)
            return true
        } catch (reason) {
            setNavigationError(reason instanceof Error ? reason.message : fallback)
            return false
        } finally {
            openingRef.current = false
            setOpening(undefined)
        }
    }
    function open(project: Project, viewKey: string) {
        return navigate(
            project.id,
            { target: WORKBENCH_ASSISTANT_PROJECT_TARGET, projectId: project.id, viewKey },
            t.openFailed
        )
    }
    const savedParameters = {
        ...filter,
        directoryPage: page,
        directorySearch: query,
        expandedProjectIds: expanded.slice(-25).join(','),
        treeState: JSON.stringify({
            ...tree.state,
            pages: Object.fromEntries(
                Object.entries(tree.state.pages).filter(([key]) => tree.state.expanded.includes(key))
            ),
            projectPages: {
                ...Object.fromEntries(
                    Object.entries(tree.state.projectPages).filter(([id]) => expanded.slice(-25).includes(id))
                ),
                ...Object.fromEntries(
                    Object.entries(entries)
                        .filter(([id, entry]) => entry.page > 0 && expanded.slice(-25).includes(id))
                        .map(([id, entry]) => [id, entry.page])
                )
            }
        })
    }
    const serializedState = JSON.stringify(savedParameters)
    useEffect(() => {
        saveViewState(savedParameters)
    }, [serializedState])
    useEffect(() => {
        if (!initialQuery?.parameters) return
        const parsed = directoryState.safeParse(initialQuery.parameters)
        if (!parsed.success) return
        const next = parsed.data
        setExpanded(next.expandedProjectIds)
        tree.setState(parseTreeState(next.treeState))
        setPage(next.directoryPage)
        setSearch(next.directorySearch)
        setQuery(next.directorySearch)
        setTab(next.manageableOnly ? 'manageable' : 'all')
        setType((previous) => {
            const value = next.unclassified
                ? {}
                : next.applicationKey && next.projectTypeKey
                  ? { applicationKey: next.applicationKey, projectTypeKey: next.projectTypeKey }
                  : null
            return JSON.stringify(previous) === JSON.stringify(value) ? previous : value
        })
    }, [initialQuery])
    function openConversation(row: Conversation, projectId: string) {
        return navigate(
            row.id,
            {
                target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
                conversationId: row.id,
                projectId,
                threadId: row.threadId ?? undefined,
                preserveView: true,
                viewKey: viewKey ?? 'platform.project-list__list',
                parameters: savedParameters
            },
            t.conversationOpenFailed
        )
    }
    function preserveDirectory(send: ReturnType<typeof scopedRequest>) {
        return navigate(
            'directory-state',
            {
                target: 'workbench.view',
                viewKey: viewKey ?? 'platform.project-list__list',
                parameters: savedParameters
            },
            t.openFailed,
            send
        )
    }
    async function openTree(row: TreeNode, conversationId: string, projectId: string) {
        const send = scopedRequest()
        if (row.kind === 'task') {
            if (!(await preserveDirectory(send))) return
            await navigate(
                row.id,
                {
                    target: WORKBENCH_ASSISTANT_PROJECT_TARGET,
                    projectId,
                    viewKey: 'platform.project-tasks__timeline',
                    parameters: { initialTab: 'tree', taskId: row.id }
                },
                t.openFailed
            )
            return
        }
        if (row.kind === 'attempt') {
            if (openingRef.current) return
            openingRef.current = true
            setOpening(row.id)
            setNavigationError('')
            try {
                const target = z
                    .object({
                        item: z.object({
                            target: z.enum(['assistant.execution', 'assistant.project']),
                            projectId: z.string(),
                            xpertId: z.string().optional(),
                            conversationId: z.string().optional(),
                            threadId: z.string().optional(),
                            executionId: z.string().optional(),
                            viewKey: z.string().optional(),
                            selectionId: z.string().optional()
                        })
                    })
                    .parse(
                        await send('requestData', {
                            query: {
                                parameters: {
                                    operation: 'attempt-target',
                                    projectId,
                                    conversationId,
                                    attemptId: row.id
                                }
                            }
                        })
                    ).item
                openingRef.current = false
                if (!(await preserveDirectory(send))) return
                await navigate(
                    row.id,
                    target.target === 'assistant.execution'
                        ? {
                              ...target,
                              preserveView: true,
                              viewKey: viewKey ?? 'platform.project-list__list',
                              parameters: savedParameters
                          }
                        : target,
                    t.openFailed,
                    send
                )
            } catch (error) {
                setNavigationError(error instanceof Error ? error.message : t.openFailed)
            } finally {
                openingRef.current = false
                setOpening(undefined)
            }
            return
        }
        if (row.kind === 'execution' && !(await preserveDirectory(send))) return
        await navigate(
            row.id,
            {
                target: row.kind === 'execution' ? 'assistant.execution' : WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
                conversationId,
                projectId,
                threadId: row.threadId ?? undefined,
                executionId: row.executionId ?? undefined,
                messageId: row.kind === 'attention' ? undefined : (row.messageId ?? undefined),
                preserveView: true,
                viewKey: viewKey ?? 'platform.project-list__list',
                parameters: savedParameters
            },
            t.openFailed
        )
    }
    const refresh = () => {
        invalidate()
        tree.invalidate()
        setRevision((value) => value + 1)
    }

    const types = data?.summary.types ?? []
    const today = new Date(),
        yesterday = new Date(today)
    yesterday.setDate(today.getDate() - 1)
    const time = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' })
    const fullDate = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' })
    function updatedAt(iso: string) {
        const date = new Date(iso)
        if (date.toDateString() === today.toDateString()) return t.today + ' ' + time.format(date)
        if (date.toDateString() === yesterday.toDateString()) return t.yesterday + ' ' + time.format(date)
        return fullDate.format(date)
    }
    const options =
        type && !types.some((item) => typeKey(item) === typeKey(type))
            ? [...types, { ...type, title: undefined }]
            : types
    const column = 'px-3 py-2 text-left text-xs font-medium text-muted-foreground'
    return (
        <TreeContext.Provider value={tree}>
            <main className="flex h-full min-w-0 flex-col bg-background text-foreground">
                <header className="shrink-0 border-b bg-muted/20">
                    <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-5 sm:px-7">
                        <span className="flex size-11 shrink-0 items-center justify-center rounded-lg border bg-background">
                            <Folder aria-hidden="true" className="size-6" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">{t.title}</h1>
                            {data && (
                                <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                                    <UserRound className="size-3.5" />
                                    {data.summary.assistantName}
                                </p>
                            )}
                        </div>
                        <Button variant="ghost" size="sm" disabled={loading} onClick={refresh} aria-label={t.refresh}>
                            <RefreshCw />
                            <span className="hidden sm:inline">{t.refresh}</span>
                        </Button>
                    </div>
                </header>
                <Tabs
                    value={tab}
                    onValueChange={(value) => {
                        setTab(value)
                        setType(null)
                        setPage(1)
                    }}
                    className="min-h-0 flex-1 gap-0"
                >
                    <div className="shrink-0 border-b">
                        <TabsHeader className="mx-auto max-w-6xl border-0 px-4 sm:px-7">
                            <TabsList variant="line" aria-label={t.title}>
                                <TabsTrigger value="all">{t.all}</TabsTrigger>
                                <TabsTrigger value="manageable">{t.manageable}</TabsTrigger>
                            </TabsList>
                        </TabsHeader>
                    </div>
                    <TabsContent key={tab} value={tab} className="min-h-0 overflow-auto">
                        <div className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-7">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="relative min-w-40 flex-1 sm:max-w-md">
                                    <Search
                                        aria-hidden="true"
                                        className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-muted-foreground"
                                    />
                                    <Input
                                        type="search"
                                        value={search}
                                        aria-label={t.search}
                                        placeholder={t.search}
                                        onChange={(event) => setSearch(event.target.value)}
                                        className="pl-9"
                                    />
                                </div>
                                <Select
                                    value={type ? typeKey(type) : 'all'}
                                    onValueChange={(key) => {
                                        setType(options.find((option) => typeKey(option) === key) ?? null)
                                        setPage(1)
                                    }}
                                >
                                    <SelectTrigger aria-label={t.type} className="max-w-full sm:min-w-36">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="all">{t.types}</SelectItem>
                                        {options.map((item) => (
                                            <SelectItem key={typeKey(item)} value={typeKey(item)}>
                                                {typeLabel(item, item.title, locale)}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                            {navigationError && (
                                <p role="alert" className="text-sm text-destructive">
                                    {navigationError}
                                </p>
                            )}
                            {error ? (
                                <div role="alert" className="flex items-center gap-3 text-sm text-destructive">
                                    {error}
                                    <Button variant="outline" size="sm" onClick={refresh}>
                                        {t.retry}
                                    </Button>
                                </div>
                            ) : loading ? (
                                <p role="status" className="py-4 text-sm text-muted-foreground">
                                    {t.loading}
                                </p>
                            ) : !data?.items.length ? (
                                <p role="status" className="py-8 text-center text-sm text-muted-foreground">
                                    {query || type ? t.noMatch : tab === 'manageable' ? t.emptyManage : t.empty}
                                </p>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm">
                                        <thead className="bg-muted/50">
                                            <tr>
                                                <th className={column}>{t.name}</th>
                                                <th className={column + ' hidden md:table-cell'}>{t.type}</th>
                                                <th className={column + ' hidden sm:table-cell'}>{t.creator}</th>
                                                <th className={column + ' hidden lg:table-cell'}>{t.role}</th>
                                                <th aria-sort="descending" className={column + ' hidden xl:table-cell'}>
                                                    {t.updated} <ArrowDown className="inline size-3" />
                                                </th>
                                                <th className={column + ' text-right'}>{t.actions}</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {data.items.map((row) => (
                                                <ProjectRows
                                                    key={row.id}
                                                    project={row}
                                                    locale={locale}
                                                    expanded={expanded.includes(row.id)}
                                                    children={entries[row.id]}
                                                    busy={!!opening}
                                                    toggle={(next) =>
                                                        setExpanded((ids) =>
                                                            next
                                                                ? [...new Set([...ids, row.id])]
                                                                : ids.filter((id) => id !== row.id)
                                                        )
                                                    }
                                                    load={(page, retry) => void load(row.id, page, retry)}
                                                    openProject={(view) => void open(row, view)}
                                                    openConversation={(conversation) =>
                                                        void openConversation(conversation, row.id)
                                                    }
                                                    openTree={(row, conversationId, projectId) =>
                                                        void openTree(row, conversationId, projectId)
                                                    }
                                                    updatedAt={updatedAt}
                                                />
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                            {!loading && !error && data && data.total > pageSize && (
                                <nav aria-label={t.title} className="flex items-center justify-end gap-3 text-sm">
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={page === 1}
                                        onClick={() => setPage(page - 1)}
                                    >
                                        {t.prev}
                                    </Button>
                                    <span>
                                        {page} / {Math.ceil(data.total / pageSize)}
                                    </span>
                                    <Button
                                        size="sm"
                                        variant="outline"
                                        disabled={page * pageSize >= data.total}
                                        onClick={() => setPage(page + 1)}
                                    >
                                        {t.next}
                                    </Button>
                                </nav>
                            )}
                        </div>
                    </TabsContent>
                </Tabs>
            </main>
        </TreeContext.Provider>
    )
}

function App() {
    const [scope, setScope] = useState(0)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [viewKey, setViewKey] = useState<string>()
    const [ready, setReady] = useState(false)
    useEffect(() => {
        return connect(
            ({ locale, theme, initialQuery, viewKey, viewState }, changed) => {
                applyRemoteComponentTheme(locale, theme)
                setLocale(locale)
                setViewKey(viewKey)
                if (changed) {
                    const saved = directoryState.safeParse(viewState)
                    setInitialQuery({
                        ...initialQuery,
                        parameters: {
                            ...(saved.success
                                ? { ...saved.data, expandedProjectIds: saved.data.expandedProjectIds.join(',') }
                                : {}),
                            ...initialQuery?.parameters
                        }
                    })
                } else if (initialQuery) setInitialQuery(initialQuery)
                if (changed) {
                    setScope((value) => value + 1)
                }
                setReady(true)
            },
            () => setReady(false)
        )
    }, [])
    return ready ? <Directory key={scope} locale={locale} initialQuery={initialQuery} viewKey={viewKey} /> : null
}

createRoot(document.getElementById('root')!).render(<App />)
