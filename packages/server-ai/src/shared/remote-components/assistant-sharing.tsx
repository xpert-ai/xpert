import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useViewQuery, ViewQueryCache } from './view-query'
import { z } from 'zod/v3'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { Search, ShieldCheck, Users, UserRound, Plus, X } from '@/icons/hugeicons'
import { group, user, type Selection, type Recipient } from './sharing-recipients'
import en from './sharing-locales/en.json'
import zh from './sharing-locales/zh-Hans.json'
import tw from './sharing-locales/zh-Hant.json'
import ja from './sharing-locales/ja.json'

type Text = (key: keyof typeof en, count?: number) => string
export type SharingGateway = {
    load: () => Promise<unknown>
    candidates: (query: { search: string; skip: number; groups: boolean }) => Promise<unknown>
    save: (delta: {
        add: string[]
        remove: string[]
        groups?: { groupIds: string[]; revision: string }
    }) => Promise<unknown>
}

const forbidden = z.object({ success: z.literal(false), code: z.literal('forbidden') })
const grants = z.object({
    users: z.array(user),
    groups: z.array(group),
    groupRevision: z.string(),
    organization: z.object({ name: z.string() }),
    inherited: z.object({
        creator: user.optional(),
        workspace: z.object({ name: z.string(), organizationShared: z.boolean(), memberCount: z.number() }).optional()
    }),
    capabilities: z.object({ canManageAccess: z.boolean(), canUseGroups: z.boolean() })
})
type Grants = z.output<typeof grants>
type Kind = keyof Selection
type CandidatePage = { items: Recipient[]; total: number }
const rejectedSearch = forbidden.extend({ code: z.enum(['forbidden', 'stale_context']) })

function difference(a: Recipient[], b: Recipient[]) {
    const exclude = new Set(b.map((item) => item.id))
    return a.filter((item) => !exclude.has(item.id)).map((item) => item.id)
}

function Candidates({
    cache,
    gateway,
    kind,
    query,
    selected,
    choose,
    t
}: {
    cache: ViewQueryCache<CandidatePage>
    gateway: SharingGateway
    kind: Kind
    query: string
    selected: Recipient[]
    choose: (item: Recipient) => void
    t: Text
}) {
    const [previous, page] = useState<Recipient[]>([])
    const skip = previous.length
    const { data, loading, error, cause } = useViewQuery(
        cache,
        JSON.stringify([kind, query, skip]),
        async () => {
            const value = await gateway.candidates({ search: query, skip, groups: kind === 'groups' })
            const rejected = rejectedSearch.safeParse(value)
            if (rejected.success) {
                cache.clear()
                throw new Error(rejected.data.code)
            }
            return z.object({ items: z.array(kind === 'groups' ? group : user), total: z.number() }).parse(value)
        },
        query && !skip ? 250 : 0
    )
    const forbiddenSearch = cause instanceof Error && cause.message === 'forbidden'
    const failure = error ? (forbiddenSearch ? 'sharingEditDenied' : 'sharingFailed') : undefined
    const items = failure ? [] : previous.concat(data?.items ?? [])
    const status = failure ?? (!data ? 'loadingRecipients' : !items.length ? 'noRecipients' : undefined)
    const Icon = kind === 'groups' ? Users : UserRound
    return (
        <div>
            <h4 className="px-2 py-1 text-xs text-muted-foreground">{t(kind)}</h4>
            {items.map((item) => (
                <button
                    type="button"
                    key={item.id}
                    disabled={selected.some((m) => m.id === item.id)}
                    onClick={() => choose(item)}
                    className="flex w-full items-center gap-2 rounded-md p-2 text-left hover:bg-muted disabled:opacity-50"
                >
                    <Icon className="size-4 shrink-0" />
                    <span className="min-w-0 break-words">{item.label}</span>
                    <Plus className="ml-auto size-4 shrink-0" />
                </button>
            ))}
            {status && <p className="p-2 text-xs text-muted-foreground">{t(status)}</p>}
            {!loading && data && items.length > 0 && items.length < data.total && (
                <Button size="sm" variant="ghost" onClick={() => page(items)}>
                    {t('more')}
                </Button>
            )}
        </div>
    )
}

export function ExpertSharing({
    locale,
    gateway,
    heading,
    setDirty,
    setBusy,
    cancel
}: {
    locale: string
    gateway: SharingGateway
    heading?: ReactNode
    setDirty: (changed: boolean) => void
    setBusy: (busy: boolean) => void
    cancel?: () => void
}) {
    const dict: typeof en = /^ja/i.test(locale) ? ja : !/^zh/i.test(locale) ? en : /tw|hant|hk/i.test(locale) ? tw : zh
    const t: Text = (key, count) => (count === undefined ? dict[key] : dict[key].replace('{n}', String(count)))
    // Parent remounts the editor for each bound expert.
    const [expert] = useState(gateway)
    const [initial, init] = useState<Grants>()
    // Reopening the picker reuses pages only for this exact set of grants.
    const candidates = useMemo(() => new ViewQueryCache<CandidatePage>(32), [initial])
    const [selected, select] = useState<Selection>({ users: [], groups: [] })
    const [failure, fail] = useState<'sharingFailed' | 'sharingDenied'>()
    const [search, query] = useState('')
    const [expanded, expand] = useState(false)
    const [revision, reload] = useState(0)
    const [saving, save] = useState(false)
    const [message, notify] = useState<'saved' | 'failAction' | 'sharingEditDenied' | ''>('')
    useEffect(() => {
        let live = true
        fail(undefined)
        void expert
            .load()
            .then((value) => {
                if (!live) return
                if (forbidden.safeParse(value).success) return fail('sharingDenied')
                const data = grants.parse(value)
                init(data)
                select({ users: data.users, groups: data.capabilities.canUseGroups ? data.groups : [] })
            })
            .catch(() => {
                if (live) fail('sharingFailed')
            })
        return () => {
            live = false
        }
    }, [expert, revision])
    if (!initial || failure)
        return (
            <>
                {heading && <header className="mx-5 flex items-center gap-3 border-b pb-4">{heading}</header>}
                <div className="flex items-center justify-center gap-2 p-5 text-sm text-muted-foreground" role="status">
                    {failure === 'sharingDenied' && <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />}
                    {t(failure ?? 'loadingRecipients')}
                    {failure === 'sharingFailed' && (
                        <Button size="sm" variant="outline" onClick={() => reload((n) => n + 1)}>
                            {t('retry')}
                        </Button>
                    )}
                </div>
            </>
        )
    const { canUseGroups, canManageAccess } = initial.capabilities
    const { creator, workspace } = initial.inherited
    function reset() {
        if (!initial || saving) return
        select({ users: initial.users, groups: initial.capabilities.canUseGroups ? initial.groups : [] })
        query('')
        expand(false)
        notify('')
        setDirty(false)
    }
    const changes = (value: Selection) => {
        const add = difference(value.users, initial.users)
        const remove = difference(initial.users, value.users)
        const changed =
            canUseGroups &&
            (difference(value.groups, initial.groups).length || difference(initial.groups, value.groups).length)
        const groups = changed
            ? { groupIds: value.groups.map((m) => m.id), revision: initial.groupRevision }
            : undefined
        return { add, remove, ...(groups ? { groups } : {}), dirty: !!(groups || add.length || remove.length) }
    }
    function edit(kind: Kind, item: Recipient, add: boolean) {
        const next = {
            ...selected,
            [kind]: add ? [...selected[kind], item] : selected[kind].filter((r) => r.id !== item.id)
        }
        select(next)
        setDirty(changes(next).dirty)
        notify('')
        query('')
        expand(false)
    }
    async function submit() {
        const { dirty, ...delta } = changes(selected)
        if (!canManageAccess || !dirty || saving || tooMany) return
        candidates.clear()
        save(true)
        setBusy(true)
        notify('')
        expand(false)
        try {
            const result = await expert.save(delta)
            if (forbidden.safeParse(result).success) return notify('sharingEditDenied')
            z.object({ saved: z.literal(true) }).parse(result)
            setDirty(false)
            init(undefined)
            reload((n) => n + 1)
            notify('saved')
        } catch {
            notify('failAction')
        } finally {
            save(false)
            setBusy(false)
        }
    }
    const delta = changes(selected)
    const tooMany = delta.add.length > 100 || delta.remove.length > 100 || (delta.groups?.groupIds.length ?? 0) > 100
    const kinds: Kind[] = canUseGroups ? ['groups', 'users'] : ['users']
    const status = (
        <span role="status" className="mr-auto text-xs leading-5 text-muted-foreground">
            {t(tooMany ? 'limit' : message || 'immediate')}
        </span>
    )
    const actions = canManageAccess && (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {(message === 'failAction' || message === 'sharingEditDenied') && (
                <Button
                    variant="outline"
                    disabled={saving}
                    onClick={() => {
                        reset()
                        init(undefined)
                        reload((n) => n + 1)
                    }}
                >
                    {t('reload')}
                </Button>
            )}
            {(cancel || delta.dirty) && (
                <Button variant="outline" disabled={saving} onClick={cancel ?? reset}>
                    {t('cancel')}
                </Button>
            )}
            <Button
                disabled={saving || tooMany || !delta.dirty || message === 'sharingEditDenied'}
                onClick={() => void submit()}
            >
                {t('saveGrants')}
            </Button>
        </div>
    )
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
            {heading && (
                <header className="mx-5 flex flex-wrap items-center gap-3 border-b pb-4">
                    {heading}
                    {actions}
                </header>
            )}
            <div
                className={
                    heading
                        ? 'min-h-0 flex-1 overflow-auto px-5 pb-24 pt-3'
                        : 'min-h-0 flex-1 overflow-auto px-5 pb-5 pt-3'
                }
            >
                <div className="mb-4 flex items-start gap-2 text-xs leading-5 text-muted-foreground">
                    <ShieldCheck className="mt-0.5 size-4 shrink-0" />
                    <p>
                        {initial.organization.name && (
                            <strong className="mr-2 text-foreground">{initial.organization.name}</strong>
                        )}
                        {t(canManageAccess ? 'accessHint' : 'readOnly')} {heading && canManageAccess && status}
                    </p>
                </div>
                {canManageAccess && (
                    <div
                        className="relative"
                        onBlur={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget)) expand(false)
                        }}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape' && expanded) {
                                // Native search inputs would clear the query and immediately reopen the list.
                                e.preventDefault()
                                e.stopPropagation()
                                expand(false)
                            }
                        }}
                    >
                        <Search
                            aria-hidden="true"
                            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                        />
                        <Input
                            disabled={saving}
                            type="search"
                            maxLength={100}
                            className="pl-9"
                            placeholder={t(canUseGroups ? 'memberSearch' : 'searchMembers')}
                            aria-label={t('searchRecipients')}
                            value={search}
                            onFocus={() => expand(true)}
                            onClick={() => expand(true)}
                            onChange={(e) => {
                                query(e.target.value)
                                expand(true)
                            }}
                        />
                        {expanded && (
                            <div className="absolute inset-x-0 top-full z-10 mt-1 max-h-52 overflow-auto rounded-lg border bg-popover p-2 text-popover-foreground shadow-md">
                                {kinds.map((kind) => (
                                    <Candidates
                                        key={kind + ':' + search.trim()}
                                        gateway={expert}
                                        cache={candidates}
                                        kind={kind}
                                        query={search.trim()}
                                        selected={selected[kind]}
                                        choose={(item) => edit(kind, item, true)}
                                        t={t}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                )}
                <h4 className="mt-5 border-b pb-2 font-semibold">
                    {t('direct')}{' '}
                    <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">
                        {selected.users.length + selected.groups.length}
                    </span>
                </h4>
                {!selected.users.length && !selected.groups.length && (
                    <p className="py-4 text-muted-foreground">{t('empty')}</p>
                )}
                {kinds.map((kind) =>
                    selected[kind].map((item) => {
                        const Icon = kind === 'groups' ? Users : UserRound
                        const separator = kind === 'users' ? item.label.lastIndexOf(' · ') : -1
                        const label = separator < 0 ? item.label : item.label.slice(0, separator)
                        const mail = separator < 0 ? '' : item.label.slice(separator + 3)
                        return (
                            <div key={kind + item.id} className="flex items-center gap-3 border-b py-3">
                                <Icon className="size-5 shrink-0" />
                                <div className="min-w-0 break-words">
                                    {label}
                                    {mail && <p className="text-xs text-muted-foreground">{mail}</p>}
                                </div>
                                {kind === 'groups' && (
                                    <span className="shrink-0 rounded bg-muted px-2 py-1 text-xs">{t('groupTag')}</span>
                                )}
                                <span className="ml-auto" />
                                {!initial[kind].some((r) => r.id === item.id) && (
                                    <span className="shrink-0 rounded bg-primary/10 px-2 py-1 text-xs">
                                        {t('pendingAdd')}
                                    </span>
                                )}
                                {canManageAccess && (
                                    <Button
                                        disabled={saving}
                                        variant="ghost"
                                        size="icon-sm"
                                        aria-label={t('removeMember') + ' ' + item.label}
                                        onClick={() => edit(kind, item, false)}
                                    >
                                        <X />
                                    </Button>
                                )}
                            </div>
                        )
                    })
                )}
                {(workspace || creator) && (
                    <section className="mt-6">
                        <h4 className="border-b pb-2 font-semibold">{t('inherited')}</h4>
                        <dl className="divide-y">
                            {creator && (
                                <div className="flex flex-wrap items-baseline gap-x-4 py-3">
                                    <dt className="min-w-24 text-muted-foreground">{t('creator')}</dt>
                                    <dd className="min-w-0 break-words">{creator.label}</dd>
                                </div>
                            )}
                            {workspace && (
                                <div className="flex flex-wrap items-baseline gap-x-4 py-3">
                                    <dt className="min-w-24 text-muted-foreground">{t('workspace')}</dt>
                                    <dd className="min-w-0 break-words">
                                        {workspace.name}
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {t(workspace.organizationShared ? 'organization' : 'teamOnly')} ·{' '}
                                            {t('members', workspace.memberCount)}
                                        </p>
                                    </dd>
                                </div>
                            )}
                        </dl>
                        <p className="mt-2 text-xs leading-5 text-muted-foreground">{t('inheritedHint')}</p>
                    </section>
                )}
            </div>
            {!heading && canManageAccess && (
                <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-3">
                    {status}
                    {actions}
                </footer>
            )}
        </div>
    )
}
