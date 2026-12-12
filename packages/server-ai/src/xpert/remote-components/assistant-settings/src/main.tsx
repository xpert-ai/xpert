import { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod'
import { connect, request, saveViewState, scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import {
    applyRemoteComponentTheme,
    Select,
    SelectContent,
    SelectValue,
    SelectItem,
    SelectTrigger,
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Button,
    Card,
    CardHeader,
    CardContent,
    Input,
    Skeleton
} from '@xpert-ai/shadcn-ui'
import {
    CircleCheck,
    CircleDashed,
    CloudUpload,
    X,
    Settings as SettingsIcon,
    MessageSquare,
    Palette,
    Database,
    Zap,
    Paperclip,
    Mic,
    Puzzle,
    Users,
    Hierarchy,
    Lightbulb,
    Bot,
    Sparkles,
    ChartHistogram,
    RefreshCw,
    Box,
    Search,
    Save
} from '@/icons/hugeicons'
import {
    action,
    load,
    pages,
    navigation,
    response,
    sectionOf,
    snapshot,
    validate,
    type Section,
    type Snapshot,
    type Patch,
    type Changes
} from './model'
import { Locale, matchesSection, useText } from './i18n'
import { AssistantIdentity, Basic } from './basic'
import { Statistics } from './statistics'
import { Capabilities, Personal } from './additional'
import { Graph } from './graph'
import { Triggers } from './triggers'
import { useCloseGuard } from './close'

const icons = {
    general: SettingsIcon,
    models: Box,
    conversation: MessageSquare,
    workbench: Palette,
    files: Paperclip,
    speech: Mic,
    memory: Database,
    capabilities: Zap,
    externalExperts: Users,
    subagents: Hierarchy,
    skills: Lightbulb,
    middleware: Puzzle,
    assistant: Bot,
    personalization: Sparkles,
    statistics: ChartHistogram
}
const graphPages = ['externalExperts', 'subagents', 'skills', 'middleware']
const viewState = z.object({ section: z.string() })
const notification = z.object({ success: z.literal(true) })
type Context = { scope: number; initial?: Section; resource?: string; locale: string }
function Settings({ initial, resource }: Context) {
    const { t } = useText()
    const [base, setBase] = useState<Snapshot>()
    const [section, select] = useState<Section>(initial ?? 'general')
    const [callingAgent, setCallingAgent] = useState('')
    const [query, search] = useState('')
    const [changes, edit] = useState<Changes>({})
    const [editing, mark] = useState<Section>()
    const [busy, setBusy] = useState(false)
    const [message, announce] = useState('')
    const [error, fail] = useState('')
    const [dialog, confirm] = useState<'discard' | 'publish' | 'reload'>()
    const [epoch, reset] = useState(0)
    const lock = useRef(false)
    const alive = useRef(true)
    const hasChanges = Object.keys(changes).length > 0
    const dirty = hasChanges || !!editing
    useCloseGuard(dirty || busy, resource)
    const title = (key: Section) => t(`section.${key}`)
    function navigate(key: Section) {
        if (editing && editing !== key) {
            fail(t('finishEditing'))
            return
        }
        if (key === 'personalization' && !base?.bound) key = 'general'
        fail('')
        announce('')
        if (section !== key) setCallingAgent('')
        select(key)
        saveViewState({ section: key })
    }
    function discard() {
        edit({})
        mark(undefined)
        reset((n) => n + 1)
        fail('')
        announce('')
    }
    async function refresh() {
        const next = await load('settings', snapshot)
        if (!alive.current) return
        discard()
        setBase(next)
        if (!next.bound) select((s) => (s === 'personalization' ? 'general' : s))
    }
    async function run(operation: () => Promise<void>) {
        if (lock.current) return
        lock.current = true
        setBusy(true)
        fail('')
        announce('')
        try {
            await operation()
        } catch (e) {
            const code = e instanceof Error ? e.message : ''
            fail(
                code === 'conflict'
                    ? t('draftConflict')
                    : code === 'invalid'
                      ? t('invalidSettings')
                      : code === 'check-publication'
                        ? t('checkPublication')
                        : t('unknownOutcome')
            )
        } finally {
            lock.current = false
            setBusy(false)
        }
    }
    useEffect(() => {
        alive.current = true
        void run(refresh)
        return () => {
            alive.current = false
        }
    }, [])
    useEffect(() => {
        if (initial && base) navigate(initial)
    }, [initial])
    const patch: Patch = (key, value) => {
        edit((old) => {
            const next = { ...old }
            if (JSON.stringify(value) === JSON.stringify(base?.values[key])) delete next[key]
            else next[key] = value
            return next
        })
        announce('')
    }
    function upload(file: File) {
        const send = scopedRequest()
        void run(async () => {
            if (!base || file.size > 5 * 1024 * 1024) {
                fail(t('imageTooLarge'))
                return
            }
            const result = response.parse(
                await send('executeFileAction', {
                    actionKey: 'avatar',
                    input: {},
                    file: { name: file.name, type: file.type, buffer: await file.arrayBuffer() }
                })
            )
            if (!result.success) throw Error()
            const { url } = z.object({ url: z.string() }).parse(result.data)
            patch('general', { ...(changes.general ?? base.values.general), avatar: { url } })
        })
    }
    async function save(graph?: object) {
        if (!base) return
        const invalid = validate(changes)
        if (invalid) {
            if (!editing) select(invalid)
            fail(title(invalid) + ' · ' + t('invalidSection'))
            return
        }
        const result = z
            .object({ revision: z.string() })
            .parse(await action('save', { revision: base.revision, changes, graph }))
        if (!alive.current) return
        const updated = await load('settings', snapshot)
        if (updated.revision !== result.revision) throw Error('conflict')
        setBase(updated)
        discard()
        announce(t('draftSaved'))
        return result.revision
    }
    async function publish() {
        if (!base || editing) return
        const revision = hasChanges ? await save() : base.revision
        if (!revision || !alive.current) return
        try {
            await action(base.pending ? 'resume' : 'publish', { revision })
        } catch (e) {
            if (e instanceof Error && (e.message === 'conflict' || e.message === 'invalid')) throw e
            if (alive.current) await refresh()
            throw Error('check-publication')
        }
        if (!alive.current) return
        await refresh()
        if (!alive.current) return
        announce(t('publishedReopen'))
        void request('invokeClientCommand', { commandKey: 'assistant_settings_published', payload: {} })
            .then((result) => {
                if (notification.safeParse(result).success) announce(t('published'))
            })
            .catch(() => undefined)
    }
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                e.preventDefault()
                if (document.querySelector('[role="alertdialog"]')) return
                const editor = document.querySelector<HTMLButtonElement>('[data-save-editor]')
                if (editing || document.querySelector('[role="dialog"]')) editor?.click()
                else if (hasChanges)
                    void run(async () => {
                        await save()
                    })
            }
        }
        window.addEventListener('keydown', key)
        return () => window.removeEventListener('keydown', key)
    })
    const open = (target: string, id?: string) =>
        void run(async () => {
            const r = await request('invokeClientCommand', {
                commandKey: 'assistant_settings_open',
                payload: { target, id: id ?? base?.id }
            })
            if (!notification.safeParse(r).success) fail(t('openInCloud'))
        })
    if (!base)
        return (
            <div className="grid gap-4 p-6">
                {error ? (
                    <>
                        <p role="alert">{error}</p>
                        <Button onClick={() => run(refresh)}>{t('retry')}</Button>
                    </>
                ) : (
                    <>
                        <Skeleton className="h-10 w-1/2" />
                        <Skeleton className="h-52 w-full" />
                    </>
                )}
            </div>
        )
    const values = { ...base.values, ...changes }
    const options = pages.filter((k) => k !== 'personalization' || base.bound)
    const visible = options.filter((k) => matchesSection(k, query))
    const shared = {
        xpertId: base.id,
        run,
        open,
        commit: (graph: object) =>
            void run(async () => {
                await save(graph)
            }),
        dirty: (flag: boolean) => {
            if (graphPages.includes(section)) fail('')
            mark(flag ? section : undefined)
        }
    }
    const titleText = dialog === 'publish' ? t('confirmPublishTitle') : t('confirmDiscardTitle')
    const HeadingIcon = icons[section]
    const canPublish = !!(base.hasDraft || hasChanges || base.pending)
    return (
        <main className="grid h-full min-h-0 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] bg-background text-sm text-foreground md:grid-cols-[15rem_minmax(0,1fr)]">
            <aside className="min-h-0 min-w-0 px-4 pt-3 md:col-start-1 md:row-start-1 md:row-end-4 md:py-4 md:pr-0">
                <Card
                    size="sm"
                    className="max-h-full min-w-0 gap-0 rounded-2xl bg-card py-2 shadow-sm md:pt-3 md:pb-2.5"
                >
                    <CardHeader className="flex min-w-0 shrink-0 items-center gap-3 px-3 md:px-4">
                        <h1 className="flex min-w-0 flex-1 items-center gap-2.5 text-sm">
                            <span className="sr-only">{t('assistantSettings')}</span>
                            <AssistantIdentity general={values.general} name={base.name} />
                        </h1>
                        <Select
                            value={section}
                            disabled={busy}
                            onValueChange={(key) => navigate(sectionOf(key) ?? 'general')}
                        >
                            <SelectTrigger className="max-w-[54%] md:hidden" aria-label={t('section')}>
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent position="popper" align="end">
                                {options.map((k) => {
                                    const Icon = icons[k]
                                    return (
                                        <SelectItem key={k} value={k} textValue={title(k)}>
                                            <Icon />
                                            {title(k)}
                                        </SelectItem>
                                    )
                                })}
                            </SelectContent>
                        </Select>
                    </CardHeader>
                    <CardContent className="hidden min-h-0 flex-col px-0 md:flex">
                        <div className="relative mx-3 mt-3 mb-3 shrink-0">
                            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                            <Input
                                className="h-8 border-transparent bg-muted/65 px-9 shadow-none focus-visible:border-input focus-visible:bg-background focus-visible:ring-1"
                                aria-label={t('findSetting')}
                                value={query}
                                placeholder={t('findSetting')}
                                onChange={(e) => search(e.target.value)}
                            />
                            {query && (
                                <Button
                                    size="icon"
                                    variant="ghost"
                                    className="absolute top-0.5 right-1 size-7"
                                    aria-label={t('clearSearch')}
                                    onClick={() => search('')}
                                >
                                    <X />
                                </Button>
                            )}
                        </div>
                        <nav
                            aria-label={t('section')}
                            className="grid min-h-0 grid-cols-1 content-start gap-2 overflow-y-auto overscroll-contain px-2.5 py-1"
                        >
                            {navigation.map(({ label, sections }) => {
                                const keys = sections.filter((k) => visible.includes(k))
                                if (!keys.length) return null
                                return (
                                    <div
                                        key={label}
                                        className="grid min-w-0 grid-cols-1 gap-0.5 border-t border-border/60 pt-2 first:border-t-0 first:pt-0"
                                    >
                                        <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                                            {t(label)}
                                        </p>
                                        {keys.map((key) => {
                                            const Icon = icons[key],
                                                active = section === key
                                            const modified =
                                                editing === key ||
                                                Object.hasOwn(changes, key) ||
                                                (key === 'capabilities' && changes.runtime)
                                            return (
                                                <Button
                                                    key={key}
                                                    disabled={busy}
                                                    variant="ghost"
                                                    className={
                                                        'h-auto min-h-8 justify-start gap-2.5 rounded-lg px-2.5 py-1 text-left whitespace-normal shadow-none ' +
                                                        (active
                                                            ? 'bg-muted font-semibold text-foreground hover:bg-muted'
                                                            : 'font-normal text-foreground/80 hover:bg-muted/60 hover:text-foreground')
                                                    }
                                                    aria-current={active ? 'page' : undefined}
                                                    onClick={() => navigate(key)}
                                                >
                                                    <Icon
                                                        className={
                                                            active
                                                                ? 'size-4.5 text-foreground'
                                                                : 'size-4.5 text-muted-foreground'
                                                        }
                                                    />
                                                    {title(key)}
                                                    {modified && (
                                                        <span className="ml-auto size-1.5 rounded-full bg-info" />
                                                    )}
                                                </Button>
                                            )
                                        })}
                                    </div>
                                )
                            })}
                            {!visible.length && <span className="px-3 text-muted-foreground">{t('noSections')}</span>}
                        </nav>
                    </CardContent>
                </Card>
            </aside>
            <div
                className="min-w-0 overflow-y-auto overscroll-contain md:col-start-2 md:row-span-2 md:row-start-1"
                key={section + '-' + epoch}
            >
                <div className="mx-auto grid max-w-4xl grid-cols-1 gap-6 px-4 py-5 sm:px-7 sm:py-7 lg:px-10 lg:py-9">
                    <div className="flex min-w-0 items-start gap-3 border-b pb-5 sm:gap-4">
                        <span className="hidden size-11 shrink-0 place-items-center rounded-xl bg-info/10 text-info sm:grid">
                            <HeadingIcon className="size-6" />
                        </span>
                        <div className="min-w-0 flex-1">
                            <h2 className="text-xl leading-tight font-semibold tracking-tight sm:text-2xl">
                                {title(section)}
                            </h2>
                            <p className="mt-1.5 leading-relaxed text-muted-foreground">{t(`hint.${section}`)}</p>
                        </div>
                        <Button
                            variant="outline"
                            size="icon"
                            disabled={busy}
                            aria-label={t('reload')}
                            title={t('reload')}
                            onClick={() => (dirty ? confirm('reload') : run(refresh))}
                        >
                            <RefreshCw className={busy ? 'animate-spin' : ''} />
                        </Button>
                    </div>
                    {base.pending && <p role="alert">{t('activationPending')}</p>}
                    <div
                        data-settings-body=""
                        className="@container grid min-w-0 grid-cols-1 gap-6 wrap-anywhere aria-busy:opacity-70"
                        aria-busy={busy}
                        ref={(element) => {
                            if (element) element.inert = busy || base.pending
                        }}
                    >
                        <Basic section={section} data={base} values={values} patch={patch} upload={upload} />
                        {(section === 'capabilities' || section === 'speech') && (
                            <Capabilities
                                revision={base.revision}
                                voiceOnly={section === 'speech'}
                                patch={patch}
                                limit={values.runtime.recursionLimit}
                                selection={changes.capabilities}
                                set={(capabilities) => edit({ ...changes, capabilities })}
                            />
                        )}
                        {section === 'statistics' && <Statistics />}
                        {section === 'personalization' && <Personal dirty={shared.dirty} run={run} />}
                        {graphPages.includes(section) && (
                            <Graph
                                section={section}
                                assistantAvatar={values.general.avatar}
                                owner={callingAgent}
                                setOwner={setCallingAgent}
                                busy={busy}
                                error={error}
                                {...shared}
                            />
                        )}
                        {section === 'assistant' && (
                            <Triggers {...shared} canConnect={base.canConnect} refresh={refresh} blocked={hasChanges} />
                        )}
                    </div>
                </div>
            </div>
            <footer className="grid min-w-0 gap-2 border-t bg-background px-4 py-3 sm:px-7 md:col-start-2 md:row-start-3 lg:px-10">
                {error && !(editing && graphPages.includes(editing)) && (
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                )}
                <div className="flex flex-wrap items-center gap-2">
                    <span
                        role="status"
                        className="mr-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground"
                    >
                        {busy || dirty || base.hasDraft || base.pending ? (
                            <CircleDashed className="size-4 shrink-0 text-warning" />
                        ) : (
                            <CircleCheck className="size-4 shrink-0 text-success" />
                        )}
                        {busy
                            ? t('working')
                            : dirty
                              ? t('unsaved')
                              : message || (base.hasDraft ? t('unpublishedDraft') : t('published'))}
                    </span>
                    {dirty && (
                        <Button variant="ghost" disabled={busy} onClick={() => confirm('discard')}>
                            {t('discard')}
                        </Button>
                    )}
                    {hasChanges && !editing && (
                        <Button
                            variant="outline"
                            disabled={busy}
                            onClick={() =>
                                run(async () => {
                                    await save()
                                })
                            }
                        >
                            <Save />
                            {t('saveDraft')}
                        </Button>
                    )}
                    <Button disabled={busy || !!editing || !canPublish} onClick={() => confirm('publish')}>
                        <CloudUpload />
                        {base.pending ? t('resumeActivation') : t('publish')}
                    </Button>
                </div>
            </footer>
            <AlertDialog open={!!dialog} onOpenChange={(v) => !v && confirm(undefined)}>
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle>{titleText}</AlertDialogTitle>
                        <AlertDialogDescription>
                            {dialog === 'publish' ? t('confirmPublishHint') : t('confirmDiscardHint')}
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                        <AlertDialogAction
                            onClick={() =>
                                dialog === 'publish' ? run(publish) : dialog === 'reload' ? run(refresh) : discard()
                            }
                        >
                            {t('confirm')}
                        </AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        </main>
    )
}
function App() {
    const [context, set] = useState<Context>()
    const counter = useRef(0)
    useEffect(
        () =>
            connect(
                ({ locale, theme, initialQuery, viewState: state }, changed) => {
                    applyRemoteComponentTheme(locale, theme)
                    if (changed) counter.current++
                    set((old) => ({
                        scope: counter.current,
                        locale,
                        initial:
                            sectionOf(initialQuery?.parameters?.section) ??
                            sectionOf(viewState.safeParse(state).data?.section) ??
                            (changed ? undefined : old?.initial),
                        resource: initialQuery?.selectionId ?? (changed ? undefined : old?.resource)
                    }))
                },
                () => set(undefined)
            ),
        []
    )
    return context ? (
        <Locale.Provider value={context.locale}>
            <Settings key={context.scope} {...context} />
        </Locale.Provider>
    ) : null
}
createRoot(document.getElementById('root')!).render(<App />)
