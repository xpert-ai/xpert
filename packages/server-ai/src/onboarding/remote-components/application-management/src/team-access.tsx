import { useDiscardChanges } from './discard-changes'
import { SetupDialog, type ToolChoice } from './setup-dialog'
import { useCallback, useEffect, useState } from 'react'
import { z } from 'zod/v3'
import {
    Button,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    TabsContent,
    Dialog,
    DialogContent,
    DialogTitle,
    DialogFooter,
    Input
} from '@xpert-ai/shadcn-ui'
import { Lock, MessageCircle, ShieldCheck, RefreshCw } from '@/icons/hugeicons'
import { action, command, signalHost, type CardItem } from './gateway'
import type { Labels } from './i18n'
import { identity, type ConfigurationSection } from './model'
import { Logo, Feedback } from './shared'
import { portrait } from './portraits'
import { ExpertRequests } from './team-requests'
import { ExpertSharing } from './team-sharing'

const label = z.union([z.string(), z.record(z.string().nullish())])
const team = z.object({
    application: z.object({
        displayName: label,
        description: label.nullish(),
        icon: z
            .object({ type: z.enum(['svg', 'image', 'emoji']), value: z.string() })
            .nullish()
            .catch(null)
    }),
    status: z.enum(['ready', 'degraded']),
    canConfigure: z.boolean(),
    members: z.array(
        z.object({
            key: z.string(),
            id: z.string().optional(),
            primary: z.boolean(),
            roleTitle: label.nullish(),
            title: label,
            avatar: z.string().nullish(),
            state: z.enum(['available', 'locked', 'pending', 'unavailable']),
            slug: z.string().nullish(),
            pendingCount: z.number().int().nonnegative().optional(),
            canManage: z.boolean()
        })
    )
})
type Team = z.output<typeof team>
type Member = Team['members'][number]
export function installedOrganization(row: CardItem) {
    return (
        (row.status?.installationScope ?? row.application.scope) === 'organization' &&
        (row.status?.status === 'ready' || row.status?.status === 'degraded')
    )
}
function Face({ member, index }: { member: Member; index: number }) {
    return (
        <img
            className="size-12 shrink-0 rounded-full bg-muted object-cover"
            alt=""
            src={member.avatar || portrait(member.key, index)}
        />
    )
}

export function TeamAccess({
    row,
    labels,
    close,
    setup = false,
    detailRevision,
    toolChoice,
    integrationSettings,
    onChanged,
    single = false,
    revision = 0
}: {
    row: CardItem
    labels: Labels
    close: () => void
    setup?: boolean
    detailRevision: number
    toolChoice?: ToolChoice
    integrationSettings: boolean
    onChanged?: () => void
    single?: boolean
    revision?: number
}) {
    const { t, text } = labels
    const [data, setData] = useState<Team>()
    const [failed, setFailed] = useState(false)
    const [refresh, reload] = useState(0)
    const [busy, setBusy] = useState(false)
    const [message, notify] = useState('')
    const [selected, select] = useState<string>()
    const [section, configure] = useState<ConfigurationSection>()
    const [editorRevision, resetEditor] = useState(0)
    const [dirty, edit] = useState(false)
    const [ask, request] = useState<Member>()
    const [reason, explain] = useState('')
    const { pluginName, appName } = identity(row)
    const target = { pluginName, appName, installationScope: 'organization' }
    useEffect(() => {
        let live = true
        setFailed(false)
        void action('team', { pluginName, appName, installationScope: 'organization' })
            .then((value) => {
                if (!live) return
                const next = team.parse(value)
                setData(next)
                if (!next.canConfigure) configure(undefined)
                select((key) => (next.members.some((m) => m.key === key && m.canManage) ? key : undefined))
            })
            .catch(() => {
                if (live) setFailed(true)
            })
        return () => {
            live = false
        }
    }, [pluginName, appName, refresh, revision])
    useEffect(() => {
        signalHost('busy', { busy: true })
        return () => signalHost('busy', { busy: false })
    }, [])
    const managed = data?.members.filter((m) => m.canManage) ?? []
    const current = managed.find((m) => m.key === selected)
    const active = (data?.canConfigure && section) || (current ? 'access' : 'overview')
    const saving = busy && active !== 'overview'
    const unsaved = dirty || !!reason.trim()
    useEffect(() => {
        if (single) signalHost('busy', { busy: true, dirty: unsaved, saving })
    }, [single, unsaved, saving])
    const [reviewing, review] = useState(false)
    const pending = managed.reduce((sum, m) => sum + (m.pendingCount || 0), 0)
    const updateCount = useCallback(
        (count: number) => {
            setData(
                (previous) =>
                    previous && {
                        ...previous,
                        members: previous.members.map((m) =>
                            m.key === selected && m.canManage ? { ...m, pendingCount: count } : m
                        )
                    }
            )
        },
        [selected]
    )
    const { guard, prompt } = useDiscardChanges(
        labels,
        unsaved,
        busy,
        section ? 'unsavedConfiguration' : current ? 'unsavedGrants' : 'unsavedRequest'
    )
    const leave = (fn: () => void) =>
        guard(() => {
            edit(false)
            notify('')
            request(undefined)
            explain('')
            fn()
        })
    const changed = () => {
        signalHost('changed')
        onChanged?.()
        reload((n) => n + 1)
    }
    async function submit(member: Member) {
        setBusy(true)
        notify('')
        try {
            if (member.state === 'available') {
                await command('open', { botId: member.id, slug: member.slug })
            } else {
                const result = z
                    .object({ status: z.string() })
                    .parse(await action('request-expert', { ...target, key: member.key, expertId: member.id, reason }))
                if (result.status !== 'requested') throw new Error()
                setData(
                    (previous) =>
                        previous && {
                            ...previous,
                            members: previous.members.map((m) =>
                                m.key === member.key ? { ...m, state: 'pending' } : m
                            )
                        }
                )
                request(undefined)
                explain('')
                notify(t('submitted'))
            }
        } catch {
            notify(t('failAction'))
        } finally {
            setBusy(false)
        }
    }
    const app = data?.application
    const card = app ? { ...row, application: { ...row.application, icon: app.icon ?? undefined } } : row
    function switchTab(next: string) {
        if (next === active) return
        if (next === 'roles' || next === 'maintenance') {
            if (!data?.canConfigure) return
            leave(() => {
                select(undefined)
                resetEditor((n) => n + 1)
                configure(next)
            })
        } else if (next === 'access' && managed.length) {
            leave(() => {
                configure(undefined)
                review(false)
                select((managed.find((m) => m.pendingCount) ?? managed[0]).key)
                reload((n) => n + 1)
            })
        } else if (next === 'overview') {
            leave(() => {
                configure(undefined)
                select(undefined)
            })
        }
    }
    return (
        <Dialog
            open
            modal={!single}
            onOpenChange={(open) => {
                if (!open) leave(close)
            }}
        >
            <DialogContent
                aria-describedby={undefined}
                onOpenAutoFocus={(event) => {
                    event.preventDefault()
                    event.currentTarget instanceof HTMLElement && event.currentTarget.focus()
                }}
                showCloseButton={!busy}
                onInteractOutside={(e) => e.preventDefault()}
                className="flex h-[min(41rem,calc(100dvh-1.5rem))] max-w-[min(56rem,calc(100vw-1.5rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(56rem,calc(100vw-1.5rem))]"
            >
                <header className="flex shrink-0 items-center gap-3 px-5 pb-2 pt-5 pr-12">
                    <Logo row={card} compact />
                    <DialogTitle className="truncate text-xl">
                        {text(app?.displayName || row.application.displayName)}
                    </DialogTitle>
                    {data && (
                        <span className="flex shrink-0 items-center gap-2 text-xs">
                            <span
                                className={
                                    data.status === 'ready'
                                        ? 'size-2 rounded-full bg-emerald-500'
                                        : 'size-2 rounded-full bg-amber-500'
                                }
                            />
                            {t(data.status === 'ready' ? 'installed' : 'degraded')}
                        </span>
                    )}
                </header>
                <Tabs value={active} onValueChange={switchTab} activationMode="manual" className="min-h-0 flex-1 gap-0">
                    <TabsHeader className="min-h-11 px-4">
                        <TabsList
                            variant="line"
                            aria-label={text(app?.displayName || row.application.displayName)}
                            className="min-w-0 justify-start gap-2 overflow-x-auto sm:gap-4"
                        >
                            <TabsTrigger disabled={busy} value="overview">
                                {t('appOverview')}
                            </TabsTrigger>
                            {!!managed.length && (
                                <TabsTrigger disabled={busy} value="access">
                                    {t('useGrants')}
                                    {pending > 0 && (
                                        <span aria-hidden="true" className="rounded-full bg-primary/15 px-1.5 text-xs">
                                            {pending}
                                        </span>
                                    )}
                                </TabsTrigger>
                            )}
                            {data?.canConfigure && (
                                <>
                                    <TabsTrigger disabled={busy} value="roles">
                                        {t('roles')}
                                    </TabsTrigger>
                                    <TabsTrigger disabled={busy} value="maintenance">
                                        {t('configurationStatus')}
                                    </TabsTrigger>
                                </>
                            )}
                        </TabsList>
                        <Button
                            className="ml-auto shrink-0"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t('reload')}
                            disabled={busy}
                            onClick={() =>
                                leave(() => {
                                    setData(undefined)
                                    reload((n) => n + 1)
                                })
                            }
                        >
                            <RefreshCw />
                        </Button>
                    </TabsHeader>
                    <TabsContent value={active} className="flex min-h-0 flex-1 flex-col">
                        {!data || failed ? (
                            <Feedback
                                labels={labels}
                                busy={!failed}
                                error={failed ? t('failed') : ''}
                                retry={() => reload((n) => n + 1)}
                            />
                        ) : section && data.canConfigure ? (
                            <SetupDialog
                                key={editorRevision}
                                row={card}
                                labels={labels}
                                setup={setup}
                                fixedScope
                                detailRevision={detailRevision}
                                toolChoice={toolChoice}
                                integrationSettings={integrationSettings}
                                embedded={{
                                    section,
                                    experts: data.members.map((m, i) => ({
                                        key: m.key,
                                        name: text(m.title),
                                        avatar: m.avatar || portrait(m.key, i),
                                        primary: m.primary
                                    })),
                                    continueRepair: () => configure('maintenance'),
                                    close,
                                    setDirty: edit,
                                    setBusy,
                                    leave,
                                    changed,
                                    removed: () => {
                                        changed()
                                        close()
                                    }
                                }}
                                onClose={(saved) => {
                                    edit(false)
                                    configure(undefined)
                                    if (saved) changed()
                                }}
                            />
                        ) : current ? (
                            <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
                                <aside className="shrink-0 overflow-auto border-b bg-muted/30 p-3 sm:w-[31%] sm:border-b-0 sm:border-r">
                                    <h3 className="mb-3 hidden px-2 font-semibold sm:block">{t('pickExpert')}</h3>
                                    <div className="flex gap-2 sm:flex-col">
                                        {managed.map((m) => (
                                            <button
                                                key={m.key}
                                                disabled={busy}
                                                aria-pressed={current === m}
                                                onClick={() => current !== m && leave(() => select(m.key))}
                                                className="flex shrink-0 items-center gap-3 rounded-xl p-2.5 text-left text-sm hover:bg-muted aria-pressed:bg-primary/10 sm:shrink"
                                            >
                                                <Face member={m} index={data.members.indexOf(m)} />
                                                <span className="min-w-0 break-words font-medium">
                                                    {text(m.title)}
                                                    {m.roleTitle && (
                                                        <span className="block text-xs font-normal text-muted-foreground">
                                                            {text(m.roleTitle)}
                                                        </span>
                                                    )}
                                                </span>
                                                {!!m.pendingCount && (
                                                    <span
                                                        aria-label={t('pendingReviews', m.pendingCount)}
                                                        className="ml-auto shrink-0 rounded-full bg-primary/15 px-1.5 text-xs"
                                                    >
                                                        {m.pendingCount}
                                                    </span>
                                                )}
                                                {m.primary && (
                                                    <span className="ml-auto shrink-0 rounded-md bg-primary/15 px-1.5 py-1 text-xs">
                                                        {t('mainExpert')}
                                                    </span>
                                                )}
                                            </button>
                                        ))}
                                    </div>
                                </aside>
                                <div key={current.id} className="flex min-h-0 min-w-0 flex-1 flex-col text-sm">
                                    <div className="shrink-0 px-5 pt-4">
                                        <h3 className="text-lg font-semibold">
                                            {t('grantTitle').replace('{name}', text(current.title))}
                                        </h3>
                                        <p className="mt-1 text-muted-foreground">
                                            {t(current.primary ? 'grantPrimary' : 'grantExpert')}
                                        </p>
                                        <nav className="mt-3 flex gap-1 rounded-lg bg-muted p-1">
                                            {[false, true].map((next) => (
                                                <button
                                                    key={String(next)}
                                                    disabled={busy}
                                                    aria-pressed={reviewing === next}
                                                    className="flex-1 rounded-md px-1 py-1.5 text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
                                                    onClick={() => next !== reviewing && leave(() => review(next))}
                                                >
                                                    {next
                                                        ? t('pendingReviews', current.pendingCount ?? 0)
                                                        : t('authorizedMembers')}
                                                </button>
                                            ))}
                                        </nav>
                                    </div>
                                    {reviewing ? (
                                        <ExpertRequests
                                            labels={labels}
                                            name={text(current.title)}
                                            target={{ ...target, key: current.key, expertId: current.id }}
                                            setBusy={setBusy}
                                            updateCount={updateCount}
                                        />
                                    ) : (
                                        <ExpertSharing
                                            labels={labels}
                                            target={{ ...target, key: current.key, expertId: current.id }}
                                            setDirty={edit}
                                            setBusy={setBusy}
                                            cancel={() => leave(() => select(undefined))}
                                        />
                                    )}
                                </div>
                            </div>
                        ) : (
                            <>
                                <section className="min-h-0 flex-1 overflow-auto px-5 py-4">
                                    {app?.description && (
                                        <p className="mb-4 text-sm text-muted-foreground">{text(app.description)}</p>
                                    )}
                                    <h3 className="font-semibold">{t('experts', data.members.length)}</h3>
                                    <div className="divide-y">
                                        {data.members.map((m, i) => (
                                            <div key={m.key} className="py-3">
                                                <div className="flex flex-wrap items-center gap-3">
                                                    <Face member={m} index={i} />
                                                    <div className="min-w-0 flex-1 text-sm font-medium">
                                                        {text(m.title)}{' '}
                                                        {m.primary && (
                                                            <span className="inline-block rounded-md bg-muted px-2 py-1 text-xs">
                                                                {t('mainExpert')}
                                                            </span>
                                                        )}
                                                        {m.roleTitle && (
                                                            <p className="mt-0.5 text-xs font-normal text-muted-foreground">
                                                                {text(m.roleTitle)}
                                                            </p>
                                                        )}
                                                    </div>
                                                    {m.state === 'available' ? (
                                                        <Button
                                                            disabled={busy}
                                                            size="sm"
                                                            variant={m.primary ? 'default' : 'outline'}
                                                            onClick={() => leave(() => void submit(m))}
                                                        >
                                                            <MessageCircle />
                                                            {t(m.primary ? 'openApp' : 'startChat')}
                                                        </Button>
                                                    ) : m.state === 'locked' ? (
                                                        <Button
                                                            disabled={busy}
                                                            size="sm"
                                                            variant="outline"
                                                            onClick={() => leave(() => request(m))}
                                                        >
                                                            <Lock />
                                                            {t('askAccess')}
                                                        </Button>
                                                    ) : (
                                                        <span className="text-sm text-muted-foreground">
                                                            {t(m.state === 'pending' ? 'awaiting' : 'unavailable')}
                                                        </span>
                                                    )}
                                                </div>
                                                {ask?.key === m.key && (
                                                    <form
                                                        onSubmit={(e) => {
                                                            e.preventDefault()
                                                            void submit(m)
                                                        }}
                                                        className="mt-3 flex flex-wrap items-center gap-2"
                                                    >
                                                        <Input
                                                            autoFocus
                                                            className="min-w-40 flex-1"
                                                            maxLength={500}
                                                            disabled={busy}
                                                            aria-label={t('reason')}
                                                            placeholder={t('reason')}
                                                            value={reason}
                                                            onChange={(e) => explain(e.target.value)}
                                                        />
                                                        <Button
                                                            disabled={busy}
                                                            variant="ghost"
                                                            type="button"
                                                            onClick={() => leave(() => {})}
                                                        >
                                                            {t('cancel')}
                                                        </Button>
                                                        <Button disabled={busy} type="submit">
                                                            {t('sendRequest')}
                                                        </Button>
                                                    </form>
                                                )}
                                            </div>
                                        ))}
                                    </div>
                                    {message && (
                                        <p role="status" className="text-sm">
                                            {message}
                                        </p>
                                    )}
                                </section>
                                <DialogFooter className="mx-0 mb-0 shrink-0 px-5 py-3">
                                    <div className="mr-auto flex items-center gap-2 text-xs text-muted-foreground">
                                        <ShieldCheck className="size-4 shrink-0" />
                                        {t('accessHint')}
                                    </div>
                                    <Button disabled={busy} variant="outline" onClick={() => leave(close)}>
                                        {t('close')}
                                    </Button>
                                </DialogFooter>
                            </>
                        )}
                    </TabsContent>
                </Tabs>
                {prompt}
            </DialogContent>
        </Dialog>
    )
}
