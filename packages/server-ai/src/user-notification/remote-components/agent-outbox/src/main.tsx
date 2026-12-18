import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod/v3'
import { connect } from '@xpert-ai/plugin-sdk/remote-component'
import { ArrowLeft, ChevronRight, Copy, Plus, RefreshCw, Search, Send } from '@/icons/hugeicons'
import {
    applyRemoteComponentTheme,
    Button,
    Input,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@xpert-ai/shadcn-ui'
import { RuleEditor } from './editor'
import { RemoteI18nProvider, useCopy } from './i18n'
import { act, data, entry, home, log, receipt, type Channels, type Entry } from './model'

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
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-muted/70 px-2.5 py-1 text-xs text-muted-foreground">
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
        <aside className="min-w-0 overflow-y-auto border-l bg-background/80 px-5 lg:px-6">
            <div className="sticky top-0 z-10 -mx-5 flex items-center gap-2 border-b bg-background/95 px-1 py-3 backdrop-blur lg:-mx-6 lg:px-2">
                <Button size="icon" variant="ghost" aria-label={t('outbox.back')} onClick={back}>
                    <ArrowLeft />
                </Button>
                <h2 className="font-semibold">{t('outbox.delivery_details')}</h2>
            </div>
            {error ? (
                <p className="py-5" role="alert">
                    {t('outbox.status_unavailable_refresh_to_try_again')}
                </p>
            ) : !item ? (
                <p className="py-5" role="status">
                    {t('outbox.loading')}
                </p>
            ) : (
                <>
                    <div className="space-y-2 border-b py-5">
                        <h3 className="break-words text-lg font-semibold tracking-tight">
                            {item.test && t('outbox.test_prefix')}
                            {item.version ? item.name : t('outbox.personal_reminder')}
                        </h3>
                        <p className="text-xs text-muted-foreground">
                            {date(item.createdAt)} ·{' '}
                            {item.version
                                ? t('outbox.version', { number: item.version })
                                : t('outbox.personal_reminder')}
                        </p>
                        {item.actorId && (
                            <p className="text-sm">
                                {t('outbox.sender')} · {item.actorName ?? item.actorId.slice(0, 8)}
                            </p>
                        )}
                        <p className="break-all text-xs text-muted-foreground">
                            {t('outbox.send_id')} · {id}
                        </p>
                        {item.executionId && (
                            <p className="break-all text-xs text-muted-foreground">
                                {t('outbox.execution')} · {item.executionId}
                            </p>
                        )}
                    </div>
                    <p className="border-b py-4 text-xs leading-5 text-muted-foreground">
                        {t('outbox.acceptance_does_not_imply_a_read_check_unconfirmed_deliveries_before_sending_again')}
                    </p>
                    <ul className="divide-y">
                        {item.attempts.map((a, i) => (
                            <li className="space-y-1 py-3" key={a.id ?? i}>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="min-w-0 break-words font-medium">
                                        {a.userId
                                            ? (a.userName ?? a.userId.slice(0, 8)) +
                                              ' · ' +
                                              (a.channel ? channel(channels, a.channel) : t('outbox.no_channel'))
                                            : t('outbox.delivery_prefix') + (i + 1)}
                                    </span>
                                    <State value={a.state ?? 'cancelled'} />
                                </div>
                                <div className="space-y-1 break-all text-xs text-muted-foreground">
                                    {a.state === 'pending' && a.availableAt && (
                                        <p>
                                            {t('outbox.earliest_delivery')} · {date(a.availableAt)}
                                        </p>
                                    )}
                                    {a.attemptedAt && (
                                        <p>
                                            {t('outbox.attempted')} · {date(a.attemptedAt)}
                                        </p>
                                    )}
                                    {a.readAt && (
                                        <p>
                                            {t('outbox.read')} · {date(a.readAt)}
                                        </p>
                                    )}
                                    {a.reason && (
                                        <p>
                                            {t('outbox.reason')} · {a.reason}
                                        </p>
                                    )}
                                    {a.attemptId && (
                                        <p>
                                            {t('outbox.attempt')} · {a.attemptId}
                                        </p>
                                    )}
                                </div>
                                {a.retry &&
                                    a.id &&
                                    a.attemptId &&
                                    (confirm === a.id ? (
                                        <div className="flex flex-wrap gap-2 pt-2">
                                            <Button
                                                size="sm"
                                                disabled={busy}
                                                onClick={() => {
                                                    if (a.id && a.attemptId) void retry(a.id, a.attemptId)
                                                }}
                                            >
                                                {t('outbox.confirm_retry')}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="ghost"
                                                disabled={busy}
                                                onClick={() => setConfirm(undefined)}
                                            >
                                                {t('outbox.cancel')}
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button
                                            variant="outline"
                                            size="sm"
                                            onClick={() => setConfirm(a.id ?? undefined)}
                                        >
                                            {t('outbox.retry')}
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
    const { t, date, status, scopeName } = useCopy()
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
    const selectClass =
        'h-10 min-w-32 rounded-lg border-transparent bg-background px-3 text-sm shadow-sm ring-1 ring-border/70'
    const builtin =
        configuring &&
        (!filter || filter === 'active') &&
        [t('outbox.personal_reminder'), 'self'].some((n) => n.toLowerCase().includes(search.toLowerCase()))
    return (
        <main className="flex h-full min-h-0 flex-col bg-muted/20 text-sm text-foreground">
            <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b bg-background/95 px-4 shadow-sm backdrop-blur sm:px-8">
                <nav aria-label={t('outbox.outbox')} className="flex items-center gap-1 py-2">
                    {(['types', 'records'] as const)
                        .filter((k) => info.admin || k === 'records')
                        .map((k) => (
                            <Button
                                type="button"
                                variant="ghost"
                                key={k}
                                aria-current={k === tab ? 'page' : undefined}
                                className="h-9 rounded-lg px-3 font-medium text-muted-foreground hover:bg-muted/70 hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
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
                                    ? t('outbox.notification_types')
                                    : info.admin
                                      ? t('outbox.send_history')
                                      : t('outbox.my_send_history')}
                            </Button>
                        ))}
                </nav>
                <div className="flex shrink-0 items-center gap-1">
                    <Button
                        size="icon"
                        variant="ghost"
                        aria-label={t('outbox.refresh')}
                        onClick={() => {
                            setMessage(undefined)
                            refresh()
                        }}
                    >
                        <RefreshCw />
                    </Button>
                    {configuring && (
                        <Button size="sm" className="shadow-sm" onClick={() => setEditor({ duplicate: false })}>
                            <Plus />
                            {t('outbox.new_type')}
                        </Button>
                    )}
                </div>
            </header>
            {message && (
                <p role="status" className="border-b bg-muted/70 px-5 py-2.5 text-sm sm:px-8">
                    {message}
                </p>
            )}
            <div
                className={'grid min-h-0 flex-1 ' + (selected ? 'lg:grid-cols-[minmax(0,1fr)_minmax(22rem,36%)]' : '')}
            >
                <section className={'min-w-0 overflow-y-auto px-4 pb-8 sm:px-8 ' + (selected ? 'hidden lg:block' : '')}>
                    <div className="mx-auto w-full max-w-6xl">
                        <div className="sticky top-0 z-10 -mx-4 flex flex-wrap gap-3 bg-muted/20 px-4 py-5 sm:-mx-8 sm:px-8">
                            <div className="relative min-w-[min(12rem,100%)] flex-1">
                                <Search className="absolute top-2.5 left-3 size-4 text-muted-foreground" />
                                <Input
                                    type="search"
                                    className="h-10 border-transparent bg-background pl-9 shadow-sm ring-1 ring-border/70 focus-visible:ring-primary"
                                    maxLength={100}
                                    placeholder={
                                        configuring ? t('outbox.search_name_or_key') : t('outbox.search_by_type')
                                    }
                                    aria-label={t('outbox.search')}
                                    value={search}
                                    onChange={(e) => {
                                        change()
                                        setSearch(e.target.value)
                                    }}
                                />
                            </div>
                            <Select
                                value={filter || '__all__'}
                                onValueChange={(value) => {
                                    change()
                                    setFilter(value === '__all__' ? '' : value)
                                }}
                            >
                                <SelectTrigger aria-label={t('outbox.status')} className={selectClass}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="__all__">{t('outbox.all_statuses')}</SelectItem>
                                    {filters[tab].map((k) => (
                                        <SelectItem key={k} value={k}>
                                            {status(k)}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {!configuring && (
                                <Select
                                    value={String(days)}
                                    onValueChange={(value) => {
                                        change()
                                        setDays(Number(value))
                                    }}
                                >
                                    <SelectTrigger aria-label={t('outbox.period')} className={selectClass}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        {[7, 30, 90].map((n) => (
                                            <SelectItem key={n} value={String(n)}>
                                                {t('outbox.last_days', { number: n })}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            )}
                        </div>
                        {error ? (
                            <p
                                role="alert"
                                className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm"
                            >
                                {t('outbox.access_denied_or_unavailable_try_refreshing')}
                            </p>
                        ) : loading && !cursor ? (
                            <p
                                role="status"
                                className="rounded-xl border bg-background px-4 py-8 text-center text-muted-foreground"
                            >
                                {t('outbox.loading')}
                            </p>
                        ) : configuring ? (
                            <div className="overflow-hidden rounded-xl border bg-background shadow-sm">
                                {builtin && (
                                    <div className="flex items-center justify-between gap-4 border-b px-5 py-5">
                                        <div className="min-w-0">
                                            <h3 className="font-semibold tracking-tight">
                                                {t('outbox.personal_reminder')}{' '}
                                                <code className="ml-1 text-xs text-muted-foreground">self</code>
                                            </h3>
                                            <p className="mt-1 max-w-2xl text-xs leading-5 text-muted-foreground">
                                                {t('outbox.only_the_current_user_following_personal_preferences')}
                                            </p>
                                        </div>
                                        <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                                            {t('outbox.built_in')}
                                        </span>
                                    </div>
                                )}
                                {rules.map((item) => (
                                    <div
                                        className="group flex items-center gap-3 border-b px-5 py-5 last:border-b-0 hover:bg-muted/30"
                                        key={item.id}
                                    >
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            className="h-auto min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-3 whitespace-normal p-0 text-left hover:bg-transparent"
                                            onClick={() => void edit(item.id)}
                                        >
                                            <div className="min-w-0 flex-1 basis-40">
                                                <div className="flex flex-wrap items-center gap-2">
                                                    <h3 className="truncate font-semibold tracking-tight">
                                                        {item.rule.name}{' '}
                                                    </h3>
                                                    <code className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                                                        {item.key}
                                                    </code>
                                                </div>
                                                <p className="mt-1.5 truncate text-xs leading-5 text-muted-foreground">
                                                    {item.rule.description}
                                                </p>
                                                <p className="mt-2 text-xs text-muted-foreground">
                                                    {scopeName(item.rule.scope)} · {item.rule.triggers.length}
                                                    {t('outbox.rule_summary', {
                                                        senders: item.rule.triggers.length,
                                                        recipients: item.rule.recipients.length,
                                                        version: item.version
                                                    })}
                                                </p>
                                            </div>
                                            <div className="hidden max-w-64 text-right text-xs leading-5 text-muted-foreground md:block">
                                                <p className="truncate">
                                                    {item.editor} · {date(item.editedAt)} {t('outbox.edited')}
                                                </p>
                                                <p className="mt-1">
                                                    {item.lastUsed
                                                        ? t('outbox.last_sent') + ' · ' + date(item.lastUsed)
                                                        : t('outbox.never_sent')}
                                                </p>
                                            </div>
                                            <State
                                                value={
                                                    item.published && item.published !== item.version
                                                        ? 'changes'
                                                        : item.state
                                                }
                                            />
                                        </Button>
                                        <Button
                                            size="icon"
                                            variant="ghost"
                                            aria-label={t('outbox.duplicate_prefix') + item.rule.name}
                                            onClick={() => void edit(item.id, true)}
                                        >
                                            <Copy />
                                        </Button>
                                    </div>
                                ))}
                                {!rules.length && (
                                    <p className="px-5 py-16 text-center text-muted-foreground">
                                        {builtin
                                            ? t('outbox.create_a_type_to_configure_senders_and_recipients')
                                            : t('outbox.no_matching_types')}
                                    </p>
                                )}
                            </div>
                        ) : (
                            <div className="overflow-hidden rounded-xl border bg-background shadow-sm">
                                {sends.items.map((item) => (
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        key={item.id}
                                        className="h-auto w-full justify-start gap-4 whitespace-normal border-b px-5 py-5 text-left last:border-b-0 hover:bg-muted/30 aria-pressed:bg-muted"
                                        aria-pressed={selected === item.id}
                                        onClick={() => setSelected(item.id)}
                                    >
                                        <div className="min-w-0 flex-1">
                                            <h3 className="truncate font-semibold tracking-tight">
                                                {item.test && t('outbox.test_prefix')}
                                                {item.version ? item.name : t('outbox.personal_reminder')}
                                            </h3>
                                            <p className="mt-1.5 text-xs text-muted-foreground">
                                                {date(item.createdAt)} · {item.recipients}
                                                {t('outbox.suffix_recipients')} · {item.success}/{item.total}
                                                {t('outbox.suffix_succeeded')}
                                            </p>
                                        </div>
                                        <State value={item.status} />
                                        <ChevronRight className="size-4 text-muted-foreground" />
                                    </Button>
                                ))}
                                {!sends.items.length && (
                                    <div className="min-h-64 px-5 py-16 text-center text-muted-foreground">
                                        <Send className="mx-auto mb-3 size-6" />
                                        {t('outbox.no_sends_in_this_selection')}
                                    </div>
                                )}
                                {sends.nextCursor && (
                                    <Button
                                        variant="ghost"
                                        className="m-3 w-[calc(100%-1.5rem)]"
                                        disabled={loading}
                                        onClick={() => setCursor(sends.nextCursor ?? undefined)}
                                    >
                                        {t('outbox.load_more')}
                                    </Button>
                                )}
                            </div>
                        )}
                    </div>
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
                    <p role="alert">{t('outbox.outbox_unavailable_check_permissions_or_retry')}</p>
                    <Button variant="outline" onClick={() => setTick((n) => n + 1)}>
                        {t('outbox.retry_2')}
                    </Button>
                </>
            ) : (
                t('outbox.loading')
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
        <RemoteI18nProvider locale={locale}>
            <Load key={scope} />
        </RemoteI18nProvider>
    ) : null
}
const root = document.getElementById('root')
if (root) createRoot(root).render(<App />)
