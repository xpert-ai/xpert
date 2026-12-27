import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { applyRemoteComponentTheme } from '@xpert-ai/shadcn-ui'
import { TemplateCatalogPanel, type TemplateCatalogItem } from '../../catalog-panels/template-catalog-panel'
import { connect, request, resize } from '@xpert-ai/plugin-sdk/remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const itemSchema = z.object({
    id: z.string(),
    title: z.string(),
    description: z.string().optional(),
    publisher: z.string().optional(),
    category: z.string().optional(),
    source: z.string().optional(),
    sourceLabel: z.string().optional(),
    avatarUrl: z.string().nullable().optional(),
    avatarEmoji: z.string().nullable().optional(),
    avatarBackground: z.string().nullable().optional(),
    tags: z.array(z.string()).optional()
})

const pageSchema = z.object({
    items: z.array(itemSchema),
    total: z.number().default(0),
    offset: z.number().default(0),
    limit: z.number().default(60),
    categories: z.array(z.string()).default([]),
    sources: z.array(z.string()).default([])
})

type Page = z.infer<typeof pageSchema>

const templateSources = ['agent-plugin', 'plugin', 'builtin', 'shared', 'other'] as const
type TemplateSource = (typeof templateSources)[number]

function normalizeSource(value: string | undefined): TemplateSource {
    return templateSources.includes(value as TemplateSource) ? (value as TemplateSource) : 'other'
}

function labels(locale: string) {
    const zh = locale.toLowerCase().startsWith('zh')
    return {
        loading: zh ? '加载模板中' : 'Loading templates',
        retry: zh ? '重试' : 'Retry',
        empty: zh ? '当前没有可用模板' : 'No templates available',
        noMatches: zh ? '没有匹配的模板' : 'No matching templates',
        use: zh ? '使用模板' : 'Use template',
        loadMore: zh ? '加载更多' : 'Load more',
        all: zh ? '全部' : 'All',
        installToWorkspace: zh ? '安装到工作空间' : 'Install to workspace'
    }
}

function sourceLabel(source: string, locale: string) {
    const zh = locale.toLowerCase().startsWith('zh')
    return (
        {
            builtin: zh ? '系统内置' : 'Built-in templates',
            plugin: zh ? 'Xpert插件' : 'Xpert plugins',
            'agent-plugin': zh ? '智能体插件' : 'Agent plugins',
            shared: zh ? '共享模板' : 'Shared templates',
            other: zh ? '其他来源' : 'Other sources'
        }[source] ?? source
    )
}

const categoryLabels: Record<string, [string, string]> = {
    Analysis: ['数据分析', 'Data analysis'],
    Writing: ['写作', 'Writing'],
    Workflow: ['工作流', 'Workflow'],
    Agent: ['智能体', 'Agent'],
    Assistant: ['助手', 'Assistant'],
    Productivity: ['效率工具', 'Productivity'],
    Xpert: ['Xpert', 'Xpert'],
    'tool-calling': ['工具调用', 'Tool calling'],
    workflow: ['工作流', 'Workflow'],
    'file-understanding': ['文件理解', 'File understanding'],
    sandbox: ['沙盒', 'Sandbox'],
    'knowledge-retrieval': ['知识检索', 'Knowledge retrieval'],
    'external-xpert': ['专家协作', 'Expert collaboration'],
    trigger: ['触发器', 'Triggers'],
    http: ['HTTP', 'HTTP'],
    code: ['代码', 'Code'],
    database: ['数据库', 'Database'],
    'structured-output': ['结构化输出', 'Structured output']
}

function categoryLabel(category: string, locale: string) {
    const value = categoryLabels[category]
    if (!value) return category
    return locale.toLowerCase().startsWith('zh') ? value[0] : value[1]
}

function App() {
    const [ready, setReady] = useState(false)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [page, setPage] = useState<Page>()
    const [search, setSearch] = useState('')
    const [category, setCategory] = useState('all')
    const [source, setSource] = useState('all')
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
                        skip: append ? (page?.items.length ?? 0) : 0,
                        take: 60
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
    }, [initialQuery])

    useEffect(() => {
        if (!ready) return
        setPage(undefined)
        void load(false)
    }, [ready, search])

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
    }, [ready, page, loading, loadingMore, error, source])

    const allItems = useMemo<TemplateCatalogItem[]>(
        () =>
            (page?.items ?? []).map((item) => {
                const source = normalizeSource(item.source ?? 'builtin')
                return {
                    ...item,
                    source,
                    sourceLabel: sourceLabel(source, locale),
                    tags: item.tags?.map((tag) => categoryLabel(tag, locale))
                }
            }),
        [page, locale]
    )
    const sourceFilteredItems = useMemo(
        () => allItems.filter((item) => source === 'all' || item.source === source),
        [allItems, source]
    )
    const sourceItems = useMemo(
        () => sourceFilteredItems.filter((item) => category === 'all' || item.category === category),
        [category, sourceFilteredItems]
    )
    const categories = useMemo(
        () =>
            (page?.categories ?? []).map((value) => ({
                id: value,
                label: categoryLabel(value, locale),
                count: sourceFilteredItems.filter((item) => item.category === value).length
            })),
        [locale, page?.categories, sourceFilteredItems]
    )
    const sources = useMemo(() => {
        const reported = (page?.sources ?? []).filter((value): value is TemplateSource =>
            templateSources.includes(value as TemplateSource)
        )
        const values = [
            ...new Set([
                ...reported,
                ...allItems.map((item) => item.source).filter((value): value is string => !!value)
            ])
        ].sort(
            (left, right) =>
                templateSources.indexOf(left as TemplateSource) - templateSources.indexOf(right as TemplateSource)
        )
        return values.map((value) => ({
            id: value,
            label: sourceLabel(value, locale),
            count: allItems.filter((item) => item.source === value).length
        }))
    }, [allItems, locale, page?.sources])
    if (!ready) return null
    return (
        <main className="flex min-w-0 w-full flex-col bg-muted/20 px-6 py-5 text-foreground">
            <TemplateCatalogPanel
                items={sourceItems}
                search={search}
                loading={loading}
                loadingMore={loadingMore}
                error={error ? t.empty : ''}
                total={
                    source === 'all' && category === 'all' ? (page?.total ?? sourceItems.length) : sourceItems.length
                }
                allCount={page?.total ?? allItems.length}
                labels={t}
                category={category}
                categories={categories}
                onCategoryChange={setCategory}
                source={source}
                sources={sources}
                onSourceChange={(value) => {
                    setSource(value)
                    setCategory('all')
                }}
                onRetry={() => void load(false)}
                onLoadMore={() => void load(true)}
                embedded
                onUse={(item) => {
                    void request('invokeClientCommand', { commandKey: 'open', payload: { id: item.id } })
                }}
            />
        </main>
    )
}

const root = document.getElementById('root')
if (!root) throw new Error('Remote component root element is missing')
createRoot(root).render(<App />)
