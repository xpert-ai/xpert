import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod/v3'
import { connect } from '@xpert-ai/plugin-sdk/remote-component'
import { ArrowLeft, ChevronRight, Copy, Plus, RefreshCw, Search, Send } from '@/icons/hugeicons'
import { applyRemoteComponentTheme, Button, Input } from '@xpert-ai/shadcn-ui'
import { RuleEditor } from './editor'
import { act, data, entry, home, Locale, log, receipt, useCopy, type Channels, type Entry } from './model'

type Home = z.infer<typeof home>
type Tab = 'types' | 'records'
type Editor = { item?: Entry; duplicate: boolean }
const records = z.object({ items: z.array(log), nextCursor: z.string().nullish() })
const types = z.object({ items: z.array(entry) })
const filters = {
    types: ['active', 'draft', 'disabled', 'archived'],
    records: ['pending', 'success', 'partial', 'failed', 'unknown', 'cancelled']
}
function State({ value }: { value: string }) {
    const { status } = useCopy()
    const color = ['active', 'success', 'delivered', 'accepted'].includes(value)
        ? 'bg-emerald-500'
        : ['unknown', 'failed', 'blocked'].includes(value)
          ? 'bg-destructive'
          : ['partial', 'pending'].includes(value)
            ? 'bg-amber-500'
            : 'bg-muted-foreground/50'
    return (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-xs">
            <span className={'size-1.5 rounded-full ' + color} />
            {status(value)}
        </span>
    )
}
function Detail({
    id,
    channels,
    back,
    refresh
}: {
    id: string
    channels: Channels
    back: () => void
    refresh: () => void
}) {
    const { t, date, channel } = useCopy()
    const [item, setItem] = useState<z.infer<typeof receipt>>()
    const [error, setError] = useState(false)
    const [confirm, setConfirm] = useState<string>()
    const [busy, setBusy] = useState(false)
    useEffect(() => {
        let active = true
        void data(z.object({ item: receipt }), 'receipt', { id })
            .then((r) => {
                if (active) setItem(r.item)
            })
            .catch(() => {
                if (active) setError(true)
            })
        return () => {
            active = false
        }
    }, [id])
    async function retry(deliveryId: string, attemptId: string) {
        setBusy(true)
        try {
            await act('retry', { sendId: id, deliveryId, attemptId })
            refresh()
        } catch {
            setError(true)
        } finally {
            setBusy(false)
        }
    }
    return (
        <aside className="min-w-0 overflow-y-auto px-4 lg:border-l">
            <div className="sticky top-0 flex items-center gap-2 border-b bg-background py-2">
                <Button size="icon" variant="ghost" aria-label={t('返回', 'Back')} onClick={back}>
                    <ArrowLeft />
                </Button>
                <h2 className="font-semibold">{t('投递详情', 'Delivery details')}</h2>
            </div>
            {error ? (
                <p className="py-5" role="alert">
                    {t('无法确认状态，请刷新后再试。', 'Status unavailable. Refresh to try again.')}
                </p>
            ) : !item ? (
                <p className="py-5" role="status">
                    {t('加载中…', 'Loading…')}
                </p>
            ) : (
                <>
                    <div className="space-y-1 py-4">
                        <h3 className="break-words text-base font-semibold">
                            {item.test && t('测试 · ', 'Test · ')}
                            {item.version ? item.name : t('个人提醒', 'Personal reminder')}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                            {date(item.createdAt)} ·{' '}
                            {item.version ? 'v' + item.version : t('个人提醒', 'Personal reminder')}
                        </p>
                        {item.actorId && (
                            <p>
                                {t('触发人', 'Sender')} · {item.actorName ?? item.actorId.slice(0, 8)}
                            </p>
                        )}
                        <p className="break-all text-xs text-muted-foreground">
                            {t('发送编号', 'Send ID')} · {id}
                        </p>
                        {item.executionId && (
                            <p className="break-all text-xs text-muted-foreground">
                                {t('执行编号', 'Execution')} · {item.executionId}
                            </p>
                        )}
                    </div>
                    <p className="border-b pb-3 text-xs text-muted-foreground">
                        {t(
                            '渠道接收不代表已读。回执待核对时请勿重发。',
                            'Acceptance does not imply a read. Check unconfirmed deliveries before sending again.'
                        )}
                    </p>
                    <ul className="divide-y">
                        {item.attempts.map((a, i) => (
                            <li className="space-y-1 py-3" key={a.id ?? i}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="break-all font-medium">
                                        {a.userId
                                            ? (a.userName ?? a.userId.slice(0, 8)) +
                                              ' · ' +
                                              (a.channel ? channel(channels, a.channel) : t('无可用渠道', 'No channel'))
                                            : t('投递项 ', 'Delivery ') + (i + 1)}
                                    </span>
                                    <State value={a.state ?? 'cancelled'} />
                                </div>
                                <div className="space-y-1 break-all text-xs text-muted-foreground">
                                    {a.state === 'pending' && a.availableAt && (
                                        <p>
                                            {t('最早投递', 'Earliest delivery')} · {date(a.availableAt)}
                                        </p>
                                    )}
                                    {a.attemptedAt && (
                                        <p>
                                            {t('尝试时间', 'Attempted')} · {date(a.attemptedAt)}
                                        </p>
                                    )}
                                    {a.readAt && (
                                        <p>
                                            {t('已读', 'Read')} · {date(a.readAt)}
                                        </p>
                                    )}
                                    {a.reason && (
                                        <p>
                                            {t('原因', 'Reason')} · {a.reason}
                                        </p>
                                    )}
                                    {a.attemptId && (
                                        <p>
                                            {t('尝试编号', 'Attempt')} · {a.attemptId}
                                        </p>
                                    )}
                                </div>
                                {a.retry &&
                                    a.id &&
                                    a.attemptId &&
                                    (confirm === a.id ? (
                                        <div className="flex gap-2">
                                            <Button
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => {
                                                    if (a.id && a.attemptId) void retry(a.id, a.attemptId)
                                                }}
                                            >
                                                {t('确认重试此项', 'Confirm retry')}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy}
                                                onClick={() => setConfirm(undefined)}
                                            >
                                                {t('取消', 'Cancel')}
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setConfirm(a.id ?? undefined)}
                                        >
                                            {t('重新尝试', 'Retry')}
                                        </Button>
                                    ))}
                            </li>
                        ))}
                    </ul>
                </>
            )}
        </aside>
    )
}

function Outbox({ info }: { info: Home }) {
    const { t, date, status } = useCopy()
    const [tab, setTab] = useState<Tab>(info.admin ? 'types' : 'records')
    const [search, setSearch] = useState('')
    const [filter, setFilter] = useState('')
    const [days, setDays] = useState(90)
    const [editor, setEditor] = useState<Editor>()
    const [selected, setSelected] = useState<string>()
    const [rules, setRules] = useState<Entry[]>([])
    const [sends, setSends] = useState<z.infer<typeof records>>({ items: [] })
    const [cursor, setCursor] = useState<string>()
    const [tick, setTick] = useState(0)
    const [loading, setLoading] = useState(true)
    const [error, setError] = useState(false)
    const [message, setMessage] = useState<string>()
    const configuring = tab === 'types'
    function refresh() {
        setCursor(undefined)
        setTick((n) => n + 1)
    }
    function change() {
        setMessage(undefined)
        setSelected(undefined)
        setCursor(undefined)
    }
    useEffect(() => {
        let active = true
        setLoading(true)
        setError(false)
        const timer = setTimeout(
            async () => {
                try {
                    if (configuring) {
                        const r = await data(types, 'types', { search, state: filter || undefined })
                        if (active) setRules(r.items)
                    } else {
                        const r = await data(records, 'records', {
                            search,
                            status: filter || undefined,
                            cursor,
                            since: new Date(Date.now() - days * 86400000).toISOString()
                        })
                        if (active) setSends((prev) => (cursor ? { ...r, items: prev.items.concat(r.items) } : r))
                    }
                } catch {
                    if (active) setError(true)
                } finally {
                    if (active) setLoading(false)
                }
            },
            search ? 200 : 0
        )
        return () => {
            clearTimeout(timer)
            active = false
        }
    }, [tab, search, filter, tick, cursor, days])
    async function edit(id: string, duplicate = false) {
        setError(false)
        try {
            const { item } = await data(z.object({ item: entry }), 'types', { id })
            setEditor({ item, duplicate })
        } catch {
            setError(true)
        }
    }
    if (editor)
        return (
            <RuleEditor
                {...editor}
                channels={info.channels}
                close={(notice) => {
                    setEditor(undefined)
                    setMessage(notice)
                    if (notice) {
                        setFilter('')
                        setSearch('')
                        refresh()
                    }
                }}
            />
        )
    const selectClass = 'h-9 rounded-md border bg-background px-2 text-sm'
    const builtin =
        configuring &&
        (!filter || filter === 'active') &&
        [t('个人提醒', 'Personal reminder'), 'self'].some((n) => n.toLowerCase().includes(search.toLowerCase()))
    return (
        <main className="flex h-full flex-col bg-background text-sm text-foreground">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 sm:px-6">
                <nav aria-label={t('发件箱', 'Outbox')} className="flex gap-5">
                    {(['types', 'records'] as const)
                        .filter((k) => info.admin || k === 'records')
                        .map((k) => (
                            <button
                                key={k}
                                aria-current={k === tab ? 'page' : undefined}
                                className="border-b-2 border-transparent py-4 font-medium text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground"
                                onClick={() => {
                                    if (k !== tab) {
                                        change()
                                        setFilter('')
                                        setSearch('')
                                        setTab(k)
                                    }
                                }}
                            >
                                {k === 'types'
                                    ? t('通知类型', 'Notification types')
                                    : info.admin
                                      ? t('发送记录', 'Send history')
                                      : t('我的发送记录', 'My send history')}
                            </button>
                        ))}
                </nav>
                <div className="flex shrink-0 items-center gap-1">
                    <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('刷新', 'Refresh')}
                        onClick={() => {
                            setMessage(undefined)
                            refresh()
                        }}
                    >
                        <RefreshCw />
                    </Button>
                    {configuring && (
                        <Button size="sm" onClick={() => setEditor({ duplicate: false })}>
                            <Plus />
                            {t('新建类型', 'New type')}
                        </Button>
                    )}
                </div>
            </header>
            {message && (
                <p role="status" className="bg-muted px-5 py-2">
                    {message}
                </p>
            )}
            <div
                className={'grid min-h-0 flex-1 ' + (selected ? 'lg:grid-cols-[minmax(0,1fr)_minmax(22rem,36%)]' : '')}
            >
                <section className={'min-w-0 overflow-y-auto px-4 pb-5 sm:px-6 ' + (selected ? 'hidden lg:block' : '')}>
                    <div className="sticky top-0 z-10 flex flex-wrap gap-2 bg-background py-4">
                        <label className="relative min-w-[min(9rem,100%)] flex-1">
                            <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                            <Input
                                type="search"
                                className="h-9 pl-9"
                                maxLength={100}
                                placeholder={
                                    configuring
                                        ? t('搜索类型名称或标识', 'Search name or key')
                                        : t('搜索通知类型', 'Search by type')
                                }
                                aria-label={t('搜索', 'Search')}
                                value={search}
                                onChange={(e) => {
                                    change()
                                    setSearch(e.target.value)
                                }}
                            />
                        </label>
                        <select
                            aria-label={t('状态', 'Status')}
                            className={selectClass}
                            value={filter}
                            onChange={(e) => {
                                change()
                                setFilter(e.target.value)
                            }}
                        >
                            <option value="">{t('所有状态', 'All statuses')}</option>
                            {filters[tab].map((k) => (
                                <option key={k} value={k}>
                                    {status(k)}
                                </option>
                            ))}
                        </select>
                        {!configuring && (
                            <select
                                aria-label={t('时间', 'Period')}
                                className={selectClass}
                                value={days}
                                onChange={(e) => {
                                    change()
                                    setDays(Number(e.target.value))
                                }}
                            >
                                {[7, 30, 90].map((n) => (
                                    <option key={n} value={n}>
                                        {t('近 ' + n + ' 天', 'Last ' + n + ' days')}
                                    </option>
                                ))}
                            </select>
                        )}
                    </div>
                    {error ? (
                        <p role="alert">
                            {t('没有查看权限或暂时无法读取，请刷新。', 'Access denied or unavailable. Try refreshing.')}
                        </p>
                    ) : loading && !cursor ? (
                        <p role="status">{t('加载中…', 'Loading…')}</p>
                    ) : configuring ? (
                        <div className="divide-y border-y">
                            {builtin && (
                                <div className="flex items-center justify-between gap-3 py-4">
                                    <div>
                                        <h3 className="font-medium">
                                            {t('个人提醒', 'Personal reminder')}{' '}
                                            <code className="ml-1 text-xs text-muted-foreground">self</code>
                                        </h3>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t(
                                                '仅发送给当前执行人，遵循个人通知偏好。',
                                                'Only the current user, following personal preferences.'
                                            )}
                                        </p>
                                    </div>
                                    <span className="text-xs text-muted-foreground">{t('内置', 'Built-in')}</span>
                                </div>
                            )}
                            {rules.map((item) => (
                                <div className="flex items-center gap-2 hover:bg-muted/40" key={item.id}>
                                    <button
                                        className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2 py-4 text-left"
                                        onClick={() => void edit(item.id)}
                                    >
                                        <div className="min-w-0 flex-1 basis-40">
                                            <h3 className="truncate font-medium">
                                                {item.rule.name}{' '}
                                                <code className="ml-1 text-xs text-muted-foreground">{item.key}</code>
                                            </h3>
                                            <p className="mt-1 truncate text-xs text-muted-foreground">
                                                {item.rule.description}
                                            </p>
                                            <p className="mt-1 text-xs text-muted-foreground">
                                                {item.rule.triggers.length}
                                                {t(' 条触发规则', ' sender rules')} · {item.rule.recipients.length}
                                                {t(' 条收件规则', ' recipient rules')} · v{item.version}
                                            </p>
                                        </div>
                                        <div className="hidden max-w-64 text-right text-xs text-muted-foreground md:block">
                                            <p className="truncate">
                                                {item.editor} · {date(item.editedAt)} {t('修改', 'edited')}
                                            </p>
                                            <p className="mt-1">
                                                {item.lastUsed
                                                    ? t('上次发送', 'Last sent') + ' · ' + date(item.lastUsed)
                                                    : t('尚未正式发送', 'Never sent')}
                                            </p>
                                        </div>
                                        <State
                                            value={
                                                item.published && item.published !== item.version
                                                    ? 'changes'
                                                    : item.state
                                            }
                                        />
                                    </button>
                                    <Button
                                        size="icon"
                                        variant="ghost"
                                        aria-label={t('复制 ', 'Duplicate ') + item.rule.name}
                                        onClick={() => void edit(item.id, true)}
                                    >
                                        <Copy />
                                    </Button>
                                </div>
                            ))}
                            {!rules.length && (
                                <p className="py-8 text-center text-muted-foreground">
                                    {builtin
                                        ? t(
                                              '新建类型后，可为不同通知指定触发人和收件人。',
                                              'Create a type to configure senders and recipients.'
                                          )
                                        : t('没有匹配的类型', 'No matching types')}
                                </p>
                            )}
                        </div>
                    ) : (
                        <div className="divide-y border-y">
                            {sends.items.map((item) => (
                                <button
                                    key={item.id}
                                    className="flex w-full items-center gap-3 py-4 text-left hover:bg-muted/40 aria-pressed:bg-accent"
                                    aria-pressed={selected === item.id}
                                    onClick={() => setSelected(item.id)}
                                >
                                    <div className="min-w-0 flex-1">
                                        <h3 className="truncate font-medium">
                                            {item.test && t('测试 · ', 'Test · ')}
                                            {item.version ? item.name : t('个人提醒', 'Personal reminder')}
                                        </h3>
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {date(item.createdAt)} · {item.recipients}
                                            {t(' 人', ' recipients')} · {item.success}/{item.total}
                                            {t(' 项成功', ' succeeded')}
                                        </p>
                                    </div>
                                    <State value={item.status} />
                                    <ChevronRight className="size-4 text-muted-foreground" />
                                </button>
                            ))}
                            {!sends.items.length && (
                                <div className="py-16 text-center text-muted-foreground">
                                    <Send className="mx-auto mb-3 size-6" />
                                    {t('暂无符合条件的发送记录', 'No sends in this selection')}
                                </div>
                            )}
                            {sends.nextCursor && (
                                <Button
                                    variant="ghost"
                                    className="mt-3 w-full"
                                    disabled={loading}
                                    onClick={() => setCursor(sends.nextCursor ?? undefined)}
                                >
                                    {t('加载更多', 'Load more')}
                                </Button>
                            )}
                        </div>
                    )}
                </section>
                {selected && (
                    <Detail
                        key={selected + tick}
                        id={selected}
                        channels={info.channels}
                        refresh={refresh}
                        back={() => setSelected(undefined)}
                    />
                )}
            </div>
        </main>
    )
}
function Load() {
    const { t } = useCopy()
    const [info, setInfo] = useState<Home>()
    const [error, setError] = useState(false)
    const [tick, setTick] = useState(0)
    useEffect(() => {
        let active = true
        setError(false)
        void data(z.object({ item: home }), 'home')
            .then((r) => {
                if (active) setInfo(r.item)
            })
            .catch(() => {
                if (active) setError(true)
            })
        return () => {
            active = false
        }
    }, [tick])
    return info ? (
        <Outbox info={info} />
    ) : (
        <div className="p-5 text-sm text-muted-foreground">
            {error ? (
                <>
                    <p role="alert">
                        {t('无法打开发件箱，请检查权限或重试。', 'Outbox unavailable. Check permissions or retry.')}
                    </p>
                    <Button variant="outline" onClick={() => setTick((n) => n + 1)}>
                        {t('重试', 'Retry')}
                    </Button>
                </>
            ) : (
                t('加载中…', 'Loading…')
            )}
        </div>
    )
}
function App() {
    const [scope, setScope] = useState(0)
    const [locale, setLocale] = useState('en-US')
    useEffect(() => {
        const change = () => setScope((n) => n + 1)
        return connect(({ locale: language, theme }, changed) => {
            applyRemoteComponentTheme(language, theme)
            setLocale(language)
            if (changed) change()
        }, change)
    }, [])
    return scope ? (
        <Locale.Provider value={locale}>
            <Load key={scope} />
        </Locale.Provider>
    ) : null
}
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
