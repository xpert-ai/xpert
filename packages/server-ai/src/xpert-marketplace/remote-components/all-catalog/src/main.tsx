import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { applyRemoteComponentTheme } from '@xpert-ai/shadcn-ui'
import { connect, request, resize } from '@xpert-ai/plugin-sdk/remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'
import { AllCatalogPanel, type AllCatalogItem, type AllCatalogLabels } from '../../catalog-panels/all-catalog-panel'

const itemSchema = z.object({
    id: z.string(),
    kind: z.enum(['experts', 'applications', 'templates', 'skills', 'connectors']),
    title: z.string(),
    subtitle: z.string().optional(),
    description: z.string().optional(),
    publisher: z.string().optional(),
    action: z.enum(['open', 'request', 'create', 'details']),
    disabled: z.boolean().optional(),
    tags: z.array(z.string()).optional(),
    avatarUrl: z.string().nullable().optional(),
    avatarEmoji: z.string().nullable().optional(),
    avatarBackground: z.string().nullable().optional(),
    icon: z.object({ type: z.string(), value: z.string(), color: z.string().optional() }).nullable().optional(),
    payload: z.record(z.string(), z.string())
})

const pageSchema = z.object({
    items: z.array(itemSchema),
    total: z.number().int().nonnegative().default(0),
    hasMore: z.boolean().default(false),
    partial: z.boolean().default(false)
})

const parametersSchema = z.object({
    workspaceId: z.string().uuid().optional(),
    sort: z.enum(['match', 'name']).optional()
})

type Page = z.infer<typeof pageSchema>

function labels(locale: string): AllCatalogLabels {
    const zh = locale.toLowerCase().startsWith('zh')
    return {
        showing: (count) => (zh ? `已显示 ${count} 项` : `Showing ${count}`),
        count: (count) => (zh ? `${count} 项` : `${count} items`),
        loading: zh ? '加载资源中' : 'Loading resources',
        retry: zh ? '重试' : 'Retry',
        partial: zh ? '部分资源加载失败' : 'Some resources could not be loaded',
        empty: zh ? '暂无可用资源' : 'No resources available',
        noMatches: zh ? '没有匹配的资源' : 'No matching resources',
        more: zh ? '加载更多' : 'Load more',
        sortMatch: zh ? '综合排序' : 'Relevance',
        sortName: zh ? '名称排序' : 'Name',
        start: zh ? '开始使用' : 'Open',
        request: zh ? '申请访问' : 'Request access',
        create: zh ? '创建' : 'Create',
        details: zh ? '查看详情' : 'View details'
    }
}

function App() {
    const [ready, setReady] = useState(false)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [page, setPage] = useState<Page>()
    const [search, setSearch] = useState('')
    const [workspaceId, setWorkspaceId] = useState('')
    const [sort, setSort] = useState<'match' | 'name'>('match')
    const [loading, setLoading] = useState(false)
    const [loadingMore, setLoadingMore] = useState(false)
    const [error, setError] = useState('')
    const version = useRef(0)
    const t = labels(locale)

    const load = async (append = false) => {
        const current = ++version.current
        if (append) setLoadingMore(true)
        else setLoading(true)
        setError('')
        try {
            const response = await request('requestData', {
                query: {
                    search: search.trim() || undefined,
                    parameters: {
                        ...(workspaceId ? { workspaceId } : {}),
                        sort,
                        skip: append ? (page?.items.length ?? 0) : 0,
                        take: 12
                    }
                }
            })
            const next = pageSchema.parse(response)
            if (current === version.current) {
                setPage((previous) =>
                    append && previous ? { ...next, items: [...previous.items, ...next.items] } : next
                )
            }
        } catch (reason) {
            if (current === version.current) setError(reason instanceof Error ? reason.message : t.empty)
        } finally {
            if (current === version.current) {
                setLoading(false)
                setLoadingMore(false)
            }
        }
    }

    useEffect(() => {
        return connect(
            ({ locale: nextLocale, theme, initialQuery: nextQuery }) => {
                applyRemoteComponentTheme(nextLocale, theme)
                setLocale(nextLocale)
                setInitialQuery(nextQuery)
                setReady(true)
            },
            () => setReady(false)
        )
    }, [])

    useEffect(() => {
        if (!initialQuery) return
        setSearch(initialQuery.search ?? '')
        const parsed = parametersSchema.safeParse(initialQuery.parameters ?? {})
        if (parsed.success) {
            setWorkspaceId(parsed.data.workspaceId ?? '')
            if (parsed.data.sort) setSort(parsed.data.sort)
        }
    }, [initialQuery])

    useEffect(() => {
        if (!ready) return
        setPage(undefined)
        void load(false)
    }, [ready, workspaceId, search, sort])

    useEffect(() => {
        if (!ready) return
        const root = document.getElementById('root')
        if (!root) return
        const reportHeight = () => resize(root.scrollHeight)
        reportHeight()
        const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reportHeight)
        observer?.observe(root)
        const timer = window.setTimeout(reportHeight, 60)
        return () => {
            observer?.disconnect()
            window.clearTimeout(timer)
        }
    }, [ready, page, loading, loadingMore, error, search])

    if (!ready) return null
    return (
        <main className="flex min-w-0 w-full flex-col bg-background text-foreground">
            <AllCatalogPanel
                items={(page?.items ?? []) as AllCatalogItem[]}
                total={page?.total ?? 0}
                search={search}
                loading={loading}
                loadingMore={loadingMore}
                error={error || (page?.partial ? t.partial : '')}
                sort={sort}
                labels={t}
                onSortChange={setSort}
                onRetry={() => void load(false)}
                onLoadMore={() => void load(true)}
                onAction={(item) => {
                    void request('invokeClientCommand', {
                        commandKey: item.action === 'request' ? 'request-access' : 'open',
                        payload: { kind: item.kind, ...item.payload }
                    })
                }}
            />
        </main>
    )
}

const root = document.getElementById('root')
if (!root) throw new Error('Remote component root element is missing')
createRoot(root).render(<App />)
