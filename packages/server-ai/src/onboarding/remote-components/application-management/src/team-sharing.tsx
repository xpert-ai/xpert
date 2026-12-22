import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { Search, ShieldCheck, Users, UserRound, Plus, X } from '@/icons/hugeicons'
import { action } from './gateway'
import type { Labels } from './i18n'
import { group, user, type Selection, type Recipient } from './sharing-model'
import { Feedback } from './shared'

const grants = z.object({
    users: z.array(user),
    groups: z.array(group),
    groupRevision: z.string(),
    canUseGroups: z.boolean()
})
type Grants = z.output<typeof grants>
type Kind = keyof Selection
export type Target = { pluginName: string; appName: string; installationScope: string; key: string; expertId?: string }
function difference(a: Recipient[], b: Recipient[]) {
    const exclude = new Set(b.map((item) => item.id))
    return a.filter((item) => !exclude.has(item.id)).map((item) => item.id)
}

function Candidates({
    target,
    kind,
    query,
    selected,
    choose,
    labels: { t }
}: {
    target: Target
    kind: Kind
    query: string
    selected: Recipient[]
    choose: (item: Recipient) => void
    labels: Labels
}) {
    const [items, update] = useState<Recipient[]>([])
    const [total, count] = useState(0)
    const [skip, page] = useState(0)
    const [failed, fail] = useState(false)
    const [loading, load] = useState(true)
    useEffect(() => {
        let active = true
        load(true)
        const timer = setTimeout(
            () => {
                void action('expert-candidates', { ...target, search: query, skip, groups: kind === 'groups' })
                    .then((value) => {
                        if (!active) return
                        const result = z
                            .object({ items: z.array(kind === 'groups' ? group : user), total: z.number() })
                            .parse(value)
                        update((prev) => prev.concat(result.items))
                        count(result.total)
                    })
                    .catch(() => {
                        if (active) fail(true)
                    })
                    .finally(() => {
                        if (active) load(false)
                    })
            },
            skip ? 0 : 250
        )
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [target, kind, query, skip])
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
            {loading || failed || !items.length ? (
                <p className="p-2 text-xs text-muted-foreground">
                    {t(failed ? 'sharingFailed' : loading ? 'loadingRecipients' : 'noRecipients')}
                </p>
            ) : (
                items.length < total && (
                    <Button size="sm" variant="ghost" onClick={() => page(items.length)}>
                        {t('more')}
                    </Button>
                )
            )}
        </div>
    )
}

export function ExpertSharing({
    labels,
    target,
    setDirty,
    setBusy,
    cancel
}: {
    labels: Labels
    target: Target
    setDirty: (changed: boolean) => void
    setBusy: (busy: boolean) => void
    cancel: () => void
}) {
    const { t } = labels
    // Parent remounts the editor for each bound expert.
    const [expert] = useState(target)
    const [initial, init] = useState<Grants>()
    const [selected, select] = useState<Selection>({ users: [], groups: [] })
    const [failed, fail] = useState(false)
    const [search, query] = useState('')
    const [expanded, expand] = useState(false)
    const [revision, reload] = useState(0)
    const [saving, save] = useState(false)
    const [message, notify] = useState('')
    useEffect(() => {
        let live = true
        fail(false)
        void action('expert-sharing', expert)
            .then((value) => {
                if (!live) return
                const data = grants.parse(value)
                init(data)
                select(data)
            })
            .catch(() => {
                if (live) fail(true)
            })
        return () => {
            live = false
        }
    }, [expert, revision])
    if (!initial || failed)
        return (
            <Feedback
                labels={labels}
                busy={!failed}
                error={failed ? t('sharingFailed') : ''}
                retry={() => reload((n) => n + 1)}
            />
        )
    const changes = (value: Selection) => {
        const add = difference(value.users, initial.users)
        const remove = difference(initial.users, value.users)
        const changed =
            initial.canUseGroups &&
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
        if (!dirty || saving) return
        save(true)
        setBusy(true)
        notify('')
        expand(false)
        try {
            z.object({ saved: z.literal(true) }).parse(await action('save-expert-sharing', { ...expert, ...delta }))
            setDirty(false)
            init(undefined)
            reload((n) => n + 1)
            notify(t('saved'))
        } catch {
            notify(t('failAction'))
        } finally {
            save(false)
            setBusy(false)
        }
    }
    const kinds: Kind[] = initial.canUseGroups ? ['groups', 'users'] : ['users']
    return (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
            <div className="min-h-0 flex-1 overflow-auto px-5 pb-5 pt-3">
                <div
                    className="relative"
                    onBlur={(e) => {
                        if (!e.currentTarget.contains(e.relatedTarget)) expand(false)
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Escape' && expanded) {
                            e.stopPropagation()
                            expand(false)
                        }
                    }}
                >
                    <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
                    <Input
                        disabled={saving}
                        type="search"
                        maxLength={100}
                        className="pl-9"
                        placeholder={t(initial.canUseGroups ? 'memberSearch' : 'users')}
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
                                    key={kind + ':' + search}
                                    target={expert}
                                    kind={kind}
                                    query={search}
                                    selected={selected[kind]}
                                    choose={(item) => edit(kind, item, true)}
                                    labels={labels}
                                />
                            ))}
                        </div>
                    )}
                </div>
                <h4 className="mt-5 border-b pb-2 font-medium">{t('chosen')}</h4>
                {!selected.users.length && !selected.groups.length && (
                    <p className="py-4 text-muted-foreground">{t('noSelection')}</p>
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
                                <Button
                                    disabled={saving}
                                    variant="ghost"
                                    size="icon-sm"
                                    aria-label={t('removeMember') + ' ' + item.label}
                                    onClick={() => edit(kind, item, false)}
                                >
                                    <X />
                                </Button>
                            </div>
                        )
                    })
                )}
                <p className="mt-5 flex items-center gap-2 rounded-lg bg-muted p-3 text-xs leading-5 text-muted-foreground">
                    <ShieldCheck className="size-4 shrink-0" />
                    {t('accessHint')}
                </p>
            </div>
            <footer className="flex shrink-0 items-center justify-end gap-2 border-t px-5 py-3">
                <span role="status" className="mr-auto text-xs">
                    {message}
                </span>
                <Button variant="outline" disabled={saving} onClick={cancel}>
                    {t('cancel')}
                </Button>
                <Button disabled={saving || !changes(selected).dirty} onClick={() => void submit()}>
                    {t('saveGrants')}
                </Button>
            </footer>
        </div>
    )
}
