import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { applyRemoteComponentTheme } from '@xpert-ai/shadcn-ui'
import {
    ConnectorCatalogPanel,
    type ConnectorCatalogIcon,
    type ConnectorCatalogItem
} from '../../catalog-panels/connector-catalog-panel'
import { connect, request, resize } from '@xpert-ai/plugin-sdk/remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const iconSchema = z.object({ type: z.string(), value: z.string(), color: z.string().optional() }).nullable().optional()
const itemSchema = z.object({
    provider: z.string(),
    label: z.unknown().optional(),
    description: z.unknown().optional(),
    icon: iconSchema,
    unavailable: z.string().nullable().optional(),
    status: z.enum(['active', 'pending', 'expired', 'error', 'disconnected']),
    profile: z.string().nullable().optional(),
    canConfigure: z.boolean().default(false)
})
const pageSchema = z.object({
    items: z.array(itemSchema),
    total: z.number().default(0),
    canManage: z.boolean().default(false)
})
type Page = z.infer<typeof pageSchema>

function text(value: unknown, locale: string) {
    if (typeof value === 'string') return value
    if (!value || typeof value !== 'object') return ''
    const record = value as Record<string, unknown>
    const keys = locale.toLowerCase().startsWith('zh')
        ? ['zh_Hans', 'zh-Hans', 'zh_CN', 'zh-CN', 'en_US', 'en-US', 'en']
        : ['en_US', 'en-US', 'en', 'zh_Hans', 'zh-Hans']
    return keys.map((key) => record[key]).find((entry): entry is string => typeof entry === 'string') ?? ''
}

function labels(locale: string) {
    const zh = locale.toLowerCase().startsWith('zh')
    return {
        loading: zh ? '加载中' : 'Loading connectors',
        retry: zh ? '重试' : 'Retry',
        empty: zh ? '当前工作空间没有可用连接器' : 'No connectors available in this workspace.',
        noMatches: zh ? '没有匹配的连接器' : 'No matching connectors',
        configure: zh ? '配置连接器' : 'Configure connector',
        connected: zh ? '已连接' : 'Connected',
        disconnected: zh ? '未连接' : 'Disconnected',
        pending: zh ? '等待授权' : 'Pending',
        expired: zh ? '已过期' : 'Expired',
        error: zh ? '连接失败' : 'Connection failed',
        unavailable: zh ? '不可用' : 'Unavailable',
        search: zh ? '搜索连接器' : 'Search connectors',
        refresh: zh ? '刷新' : 'Refresh',
        custom: zh ? '自定义连接器' : 'Custom connector'
    }
}

function toItem(item: Page['items'][number], locale: string): ConnectorCatalogItem {
    return {
        provider: item.provider,
        name: text(item.label, locale) || item.provider,
        description: text(item.description, locale),
        icon: item.icon as ConnectorCatalogIcon | null | undefined,
        status: item.status,
        available: !item.unavailable,
        canConfigure: item.canConfigure,
        profile: item.profile
    }
}

function App() {
    const [ready, setReady] = useState(false)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [page, setPage] = useState<Page>()
    const [search, setSearch] = useState('')
    const [workspaceId, setWorkspaceId] = useState('')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const version = useRef(0)
    const t = labels(locale)

    const load = async () => {
        const current = ++version.current
        setLoading(true)
        setError('')
        try {
            const result = await request('requestData', {
                query: { search: search.trim() || undefined, parameters: { workspaceId } }
            })
            const next = pageSchema.parse(result)
            if (current === version.current) setPage(next)
        } catch (reason) {
            if (current === version.current) setError(reason instanceof Error ? reason.message : t.empty)
        } finally {
            if (current === version.current) setLoading(false)
        }
    }

    useEffect(() => {
        return connect(
            ({ locale: nextLocale, theme, initialQuery: nextQuery }, changed) => {
                applyRemoteComponentTheme(nextLocale, theme)
                setLocale(nextLocale)
                if (changed && nextQuery) setInitialQuery(nextQuery)
                else if (nextQuery) setInitialQuery(nextQuery)
                setReady(true)
            },
            () => setReady(false)
        )
    }, [])

    useEffect(() => {
        if (!initialQuery) return
        const parameters = initialQuery.parameters ?? {}
        const nextWorkspace = parameters.workspaceId
        if (typeof nextWorkspace === 'string') setWorkspaceId(nextWorkspace)
        setSearch(initialQuery.search ?? '')
    }, [initialQuery])

    useEffect(() => {
        if (!ready || !workspaceId) return
        void load()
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
    }, [ready, page, loading, error, search])

    const items = useMemo(() => (page?.items ?? []).map((item) => toItem(item, locale)), [page, locale])
    if (!ready) return null
    return (
        <main className="flex min-w-0 w-full flex-col bg-background text-foreground">
            <ConnectorCatalogPanel
                items={items}
                search={search}
                loading={loading}
                error={error}
                labels={t}
                onRetry={() => void load()}
                onCustom={() => {
                    void request('invokeClientCommand', { commandKey: 'custom', payload: {} })
                }}
                onConfigure={(item) => {
                    void request('invokeClientCommand', {
                        commandKey: 'configure',
                        payload: { provider: item.provider }
                    })
                }}
            />
        </main>
    )
}

const root = document.getElementById('root')
if (!root) throw new Error('Remote component root element is missing')
createRoot(root).render(<App />)
