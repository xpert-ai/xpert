import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import {
    applyRemoteComponentTheme,
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
    Textarea
} from '@xpert-ai/shadcn-ui'
import { ExpertCatalogPanel, type ExpertCatalogItem } from '../../catalog-panels/expert-catalog-panel'
import { connect, request, resize } from '@xpert-ai/plugin-sdk/remote-component'
import type { XpertViewQuery } from '@xpert-ai/contracts'

const avatar = z
    .object({
        // The marketplace service keeps the avatar object stable and uses null
        // for fields that are not configured. Keep the remote boundary aligned
        // with that payload instead of rejecting an otherwise valid catalogue.
        url: z.string().nullable().optional(),
        background: z.string().nullable().optional(),
        emoji: z
            .object({ id: z.string().nullable().optional(), unified: z.string().nullable().optional() })
            .nullable()
            .optional()
    })
    .nullable()
    .optional()

const item = z.object({
    xpert: z.object({
        id: z.string(),
        slug: z.string(),
        name: z.string().optional(),
        title: z.string().nullable().optional(),
        titleCN: z.string().nullable().optional(),
        description: z.unknown().optional(),
        updatedAt: z.union([z.string(), z.date()]).optional(),
        avatar,
        createdBy: z
            .object({
                firstName: z.string().nullable().optional(),
                lastName: z.string().nullable().optional(),
                username: z.string().nullable().optional(),
                email: z.string().nullable().optional()
            })
            .optional(),
        businessArea: z.object({ id: z.string(), name: z.string() }).nullable().optional()
    }),
    marketplace: z
        .object({
            summary: z.unknown().optional(),
            capabilityTags: z.array(z.string()).optional(),
            businessCategories: z.array(z.string()).optional(),
            featured: z.boolean().optional(),
            technical: z
                .object({ categories: z.array(z.string()).optional(), agentCount: z.number().optional() })
                .optional()
        })
        .nullable()
        .default({}),
    accessStatus: z.enum(['not_requested', 'requested', 'approved', 'rejected', 'accessible', 'owned']),
    canReview: z.boolean().optional()
})

const pageSchema = z.object({
    items: z.array(item),
    total: z.number().default(0),
    reviewableCount: z.number().default(0),
    businessAreas: z.array(z.object({ id: z.string(), name: z.string() })).default([])
})

type Expert = z.infer<typeof item>
type Page = z.infer<typeof pageSchema>

const businessCategories = [
    'featured',
    'business-operations',
    'communication',
    'creativity',
    'data-analytics',
    'developer-tools',
    'education-research',
    'finance',
    'productivity',
    'research',
    'security',
    'travel',
    'sales',
    'other'
] as const

const categoryNames: Record<string, { zh: string; en: string }> = {
    featured: { zh: '精选', en: 'Featured' },
    sales: { zh: '销售', en: 'Sales' },
    'business-operations': { zh: '业务与运营', en: 'Business & operations' },
    communication: { zh: '通信', en: 'Communication' },
    creativity: { zh: '创意设计', en: 'Creative design' },
    'data-analytics': { zh: '数据分析', en: 'Data analysis' },
    'developer-tools': { zh: '开发者工具', en: 'Developer tools' },
    'education-research': { zh: '教育与研究', en: 'Education & research' },
    finance: { zh: '金融', en: 'Finance' },
    productivity: { zh: '效率工具', en: 'Productivity' },
    research: { zh: '研究', en: 'Research' },
    security: { zh: '安全', en: 'Security' },
    travel: { zh: '旅行', en: 'Travel' },
    other: { zh: '其他', en: 'Other' },
    workflow: { zh: '工作流', en: 'Workflow' },
    'tool-calling': { zh: '工具调用', en: 'Tool calling' },
    'knowledge-retrieval': { zh: '知识检索', en: 'Knowledge retrieval' }
}

const categoryLabel = (value: string, locale: string) => {
    const entry = categoryNames[value]
    return entry ? (locale.toLowerCase().startsWith('zh') ? entry.zh : entry.en) : value
}

const textValue = (value: unknown, locale: string) => {
    if (typeof value === 'string') return value
    if (!value || typeof value !== 'object' || Array.isArray(value)) return ''
    const record = value as Record<string, unknown>
    const keys = locale.toLowerCase().startsWith('zh')
        ? ['zh_Hans', 'zh-Hans', 'zh_CN', 'zh-CN', 'en_US', 'en-US', 'en']
        : ['en_US', 'en-US', 'en', 'zh_Hans', 'zh-Hans']
    return keys.map((key) => record[key]).find((entry): entry is string => typeof entry === 'string') ?? ''
}

const labels = (locale: string) => {
    const zh = locale.toLowerCase().startsWith('zh')
    return {
        title: zh ? '数字专家' : 'Experts',
        search: zh ? '搜索专家' : 'Search experts',
        allScenes: zh ? '全部场景' : 'All scenes',
        allCapabilities: zh ? '全部能力' : 'All capabilities',
        allAreas: zh ? '全部业务领域' : 'All business areas',
        sortMatch: zh ? '综合排序' : 'Recommended',
        sortUpdated: zh ? '更新时间' : 'Recently updated',
        recommended: zh ? '推荐专家' : 'Recommended experts',
        more: zh ? '更多专家' : 'More experts',
        use: zh ? '立即使用' : 'Use now',
        request: zh ? '申请访问' : 'Request access',
        pending: zh ? '等待审批' : 'Pending approval',
        available: zh ? '可使用' : 'Available',
        protected: zh ? '需要访问权限' : 'Access required',
        updated: zh ? '更新于' : 'Updated',
        loadMore: zh ? '加载更多' : 'Load more',
        next: zh ? '换一批' : 'Next',
        empty: zh ? '暂无可用数字专家' : 'No experts found',
        noMatches: zh ? '没有匹配的数字专家' : 'No matching experts',
        reset: zh ? '重置筛选' : 'Reset filters',
        review: zh ? '审批申请' : 'Review requests',
        reason: zh ? '申请理由' : 'Reason',
        cancel: zh ? '取消' : 'Cancel',
        submit: zh ? '提交申请' : 'Submit request',
        failed: zh ? '加载失败，请重试' : 'Unable to load experts. Try again.',
        loading: zh ? '加载中' : 'Loading'
    }
}

function identity(expert: Expert, locale: string) {
    const title =
        (locale.toLowerCase().startsWith('zh') ? expert.xpert.titleCN : '') ||
        expert.xpert.title ||
        expert.xpert.name ||
        expert.xpert.slug
    const creator = expert.xpert.createdBy
    const fullName = [creator?.firstName, creator?.lastName].filter(Boolean).join(' ')
    const marketplace = expert.marketplace ?? {}
    return {
        title,
        creator:
            fullName ||
            creator?.username ||
            creator?.email ||
            (locale.toLowerCase().startsWith('zh') ? '组织数字专家' : 'Organization expert'),
        summary: textValue(marketplace.summary, locale) || textValue(expert.xpert.description, locale),
        area: expert.xpert.businessArea?.name,
        tags: [...new Set(marketplace.technical?.categories ?? [])]
    }
}

function catalogItem(expert: Expert, locale: string): ExpertCatalogItem {
    const info = identity(expert, locale)
    return {
        id: expert.xpert.id,
        name: info.title,
        description: info.summary,
        publisher: info.creator,
        avatarUrl: expert.xpert.avatar?.url,
        avatarBackground: expert.xpert.avatar?.background,
        avatarEmoji: expert.xpert.avatar?.emoji,
        businessArea: expert.xpert.businessArea,
        categories: [
            ...(expert.marketplace?.businessCategories ?? []),
            ...(expert.marketplace?.featured ? ['featured'] : [])
        ],
        tags: info.tags,
        access: expert.accessStatus
    }
}

function App() {
    const [ready, setReady] = useState(false)
    const [locale, setLocale] = useState('en-US')
    const [initialQuery, setInitialQuery] = useState<XpertViewQuery>()
    const [page, setPage] = useState<Page>()
    const [search, setSearch] = useState('')
    const [area, setArea] = useState('')
    const [business, setBusiness] = useState('all')
    const [loading, setLoading] = useState(false)
    const [error, setError] = useState('')
    const [requesting, setRequesting] = useState<Expert>()
    const [reason, setReason] = useState('')
    const requestVersion = useRef(0)
    const t = labels(locale)

    const query = useMemo(
        () => ({
            search: search.trim() || undefined,
            businessAreaIds: area ? [area] : undefined,
            businessCategories: business !== 'all' ? [business] : undefined,
            sort: 'match' as const,
            skip: 0,
            take: 60
        }),
        [search, area, business]
    )

    const load = async (nextQuery = query, append = false) => {
        const version = ++requestVersion.current
        setLoading(true)
        setError('')
        try {
            const skip = append ? (page?.items.length ?? 0) : 0
            const response = await request('requestData', {
                query: { search: nextQuery.search, parameters: { ...nextQuery, skip, take: 60 } }
            })
            const next = pageSchema.parse(response)
            if (version === requestVersion.current) {
                setPage((current) =>
                    append && current
                        ? {
                              ...next,
                              items: [...current.items, ...next.items],
                              businessAreas: next.businessAreas.length ? next.businessAreas : current.businessAreas
                          }
                        : next
                )
            }
        } catch (reasonValue) {
            if (version === requestVersion.current)
                setError(reasonValue instanceof Error ? reasonValue.message : t.failed)
        } finally {
            if (version === requestVersion.current) setLoading(false)
        }
    }

    useEffect(() => {
        if (!ready) return
        void load()
    }, [ready, search, area, business])

    useEffect(() => {
        if (initialQuery) setSearch(initialQuery.search ?? '')
    }, [initialQuery])

    const clear = () => {
        setArea('')
        setBusiness('all')
    }

    const open = async (expert: Expert) => {
        const result = await request('invokeClientCommand', {
            commandKey: 'open',
            payload: { slug: expert.xpert.slug }
        })
        if (!z.object({ success: z.literal(true) }).safeParse(result).success) setError(t.failed)
    }

    const submitRequest = async () => {
        if (!requesting) return
        setLoading(true)
        try {
            await request('executeAction', {
                actionKey: 'request-access',
                input: { id: requesting.xpert.id, reason: reason.trim() || undefined }
            })
            setRequesting(undefined)
            setReason('')
            await load()
        } catch (reasonValue) {
            setError(reasonValue instanceof Error ? reasonValue.message : t.failed)
            setLoading(false)
        }
    }

    useEffect(() => {
        return connect(
            ({ locale: nextLocale, theme, initialQuery: nextQuery }, changed) => {
                applyRemoteComponentTheme(nextLocale, theme)
                setLocale(nextLocale)
                if (changed) setInitialQuery(nextQuery)
                else if (nextQuery) setInitialQuery(nextQuery)
                setReady(true)
            },
            () => setReady(false)
        )
    }, [])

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
    }, [ready, page, search, area, business, loading])

    if (!ready) return null
    const catalogItems = (page?.items ?? []).map((item) => catalogItem(item, locale))
    const catalogBusinessAreas = (page?.businessAreas ?? []).map((item) => ({ id: item.id, label: item.name }))
    const catalogCategories = businessCategories.map((value) => ({ id: value, label: categoryLabel(value, locale) }))
    const selectedRaw = (item: ExpertCatalogItem) => page?.items.find((value) => value.xpert.id === item.id)
    return (
        <main className="flex min-w-0 w-full flex-col bg-background text-foreground">
            <ExpertCatalogPanel
                items={catalogItems}
                search={search}
                category={business}
                businessAreaId={area || null}
                businessAreas={catalogBusinessAreas}
                categories={catalogCategories}
                loading={loading}
                busy={loading}
                error={error ? t.failed : ''}
                total={page?.total ?? 0}
                labels={{
                    all: locale.toLowerCase().startsWith('zh') ? '全部' : 'All',
                    businessDomains: t.allAreas,
                    marketplaceCategories: t.allScenes,
                    loading: t.loading,
                    loadingMore: t.loadMore,
                    retry: t.reset,
                    digitalExperts: t.title,
                    noMatchingResults: t.noMatches,
                    noContent: t.empty,
                    clearFilters: t.reset,
                    useNow: t.use,
                    requestAccess: t.request,
                    awaitingApproval: t.pending,
                    availableNow: t.available,
                    approvalPending: t.pending,
                    canRequestAgain: t.request,
                    accessRequired: t.protected,
                    publisherFallback: 'Xpert',
                    exploreFallback: t.empty
                }}
                categoryLabel={(value) => categoryLabel(value, locale)}
                onCategoryChange={(value) => setBusiness(value)}
                onBusinessAreaChange={(value) => setArea(value ?? '')}
                onClearFilters={clear}
                onRetry={() => void load()}
                onLoadMore={() => void load(query, true)}
                onOpen={(item) => {
                    const raw = selectedRaw(item)
                    if (raw) void open(raw)
                }}
                onRequest={(item) => {
                    const raw = selectedRaw(item)
                    if (raw) setRequesting(raw)
                }}
            />
            <Dialog
                open={!!requesting}
                onOpenChange={(openValue) => {
                    if (!openValue) {
                        setRequesting(undefined)
                        setReason('')
                    }
                }}
            >
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{t.request}</DialogTitle>
                        <DialogDescription>{requesting ? identity(requesting, locale).title : ''}</DialogDescription>
                    </DialogHeader>
                    <Textarea
                        required
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder={t.reason}
                        maxLength={500}
                    />
                    <DialogFooter>
                        <Button variant="outline" onClick={() => setRequesting(undefined)}>
                            {t.cancel}
                        </Button>
                        <Button onClick={() => void submitRequest()} disabled={loading || !reason.trim()}>
                            {t.submit}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </main>
    )
}

const root = document.getElementById('root')
if (!root) throw new Error('Remote component root element is missing')
createRoot(root).render(<App />)
