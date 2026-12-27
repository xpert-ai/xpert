import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { applyRemoteComponentTheme } from '@xpert-ai/shadcn-ui'
import { SkillCatalogPanel, type SkillCatalogItem } from '../../catalog-panels/skill-catalog-panel'
import { connect, request, resize } from '@xpert-ai/plugin-sdk/remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const itemSchema = z.object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    publisher: z.string().optional(),
    tags: z.array(z.string()).optional(),
    installed: z.boolean().default(false)
})

const pageSchema = z.object({
    items: z.array(itemSchema),
    total: z.number().default(0),
    canInstall: z.boolean().default(false),
    readOnly: z.boolean().default(false),
    installedCount: z.number().int().min(0).default(0)
})

type Page = z.infer<typeof pageSchema>

function labels(locale: string) {
    const zh = locale.toLowerCase().startsWith('zh')
    return {
        loading: zh ? '加载技能中' : 'Loading skills',
        retry: zh ? '重试' : 'Retry',
        empty: zh ? '当前没有可用技能' : 'No skills available',
        noMatches: zh ? '没有匹配的技能' : 'No matching skills',
        install: zh ? '安装技能' : 'Install skill',
        installed: zh ? '已安装' : 'Installed',
        installing: zh ? '安装中…' : 'Installing…',
        readOnly: zh ? '只读' : 'Read only',
        loadMore: zh ? '加载更多' : 'Load more'
    }
}

function App() {
    const [ready, setReady] = useState(false)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [page, setPage] = useState<Page>()
    const [search, setSearch] = useState('')
    const [workspaceId, setWorkspaceId] = useState('')
    const [offset, setOffset] = useState(0)
    const [loading, setLoading] = useState(false)
    const [loadingMore, setLoadingMore] = useState(false)
    const [installingId, setInstallingId] = useState('')
    const [error, setError] = useState('')
    const version = useRef(0)
    const t = labels(locale)

    const load = async (append = false) => {
        const current = ++version.current
        if (append) setLoadingMore(true)
        else setLoading(true)
        setError('')
        try {
            const result = await request('requestData', {
                query: {
                    search: search.trim() || undefined,
                    parameters: {
                        ...(workspaceId ? { workspaceId } : {}),
                        skip: append ? offset : 0,
                        take: 60
                    }
                }
            })
            const next = pageSchema.parse(result)
            if (current === version.current) {
                setPage((previous) =>
                    append && previous ? { ...next, items: [...previous.items, ...next.items] } : next
                )
                setOffset((append ? offset : 0) + next.items.length)
                void request('invokeClientCommand', {
                    commandKey: 'installed-count',
                    payload: { count: next.installedCount }
                })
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
        const parameters = initialQuery.parameters ?? {}
        const nextWorkspace = parameters.workspaceId
        setWorkspaceId(typeof nextWorkspace === 'string' ? nextWorkspace : '')
        setSearch(initialQuery.search ?? '')
    }, [initialQuery])

    useEffect(() => {
        if (!ready) return
        setOffset(0)
        setPage(undefined)
        void load(false)
    }, [ready, workspaceId, search])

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
    }, [ready, page, loading, loadingMore, error])

    const items = useMemo<SkillCatalogItem[]>(() => page?.items ?? [], [page])
    if (!ready) return null
    return (
        <main className="flex min-h-0 min-w-0 w-full flex-1 flex-col bg-background text-foreground">
            <SkillCatalogPanel
                items={items}
                search={search}
                loading={loading}
                loadingMore={loadingMore}
                error={error}
                canInstall={page?.canInstall ?? false}
                readOnly={page?.readOnly ?? false}
                installingId={installingId}
                total={page?.total ?? items.length}
                labels={t}
                onRetry={() => void load(false)}
                onLoadMore={() => void load(true)}
                onInstall={(item) => {
                    if (!workspaceId || installingId) return
                    setInstallingId(item.id)
                    void request('executeAction', {
                        actionKey: 'install',
                        input: { workspaceId, indexId: item.id }
                    })
                        .then(() => load(false))
                        .catch((reason) => setError(reason instanceof Error ? reason.message : t.empty))
                        .finally(() => setInstallingId(''))
                }}
            />
        </main>
    )
}

const root = document.getElementById('root')
if (!root) throw new Error('Remote component root element is missing')
createRoot(root).render(<App />)
