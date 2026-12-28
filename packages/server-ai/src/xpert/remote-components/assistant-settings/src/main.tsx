import { Management } from './management'
import { ExpertSharing, type SharingGateway } from '../../../../shared/remote-components/assistant-sharing'
import { Installation } from './installation'
import { YamlEditor } from './orchestration/yaml-editor'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ViewQueryCache } from '../../../../shared/remote-components/view-query'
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
    ChevronDown,
    CircleDashed,
    CloudUpload,
    X,
    Settings as SettingsIcon,
    MessageSquare,
    MessageSquareShare,
    Globe,
    Server,
    FileCode2,
    Palette,
    Layers,
    Database,
    Zap,
    Paperclip,
    Mic,
    Puzzle,
    Users,
    Network,
    Hierarchy,
    Lightbulb,
    Bot,
    Sparkles,
    ChartHistogram,
    RefreshCw,
    Box,
    Search,
    Save,
    Terminal
} from '@/icons/hugeicons'
import {
    action,
    bindTarget,
    load,
    pages,
    navigation,
    response,
    sectionOf,
    SettingsActionError,
    snapshot,
    validationIssue,
    type Section,
    type Snapshot,
    type Patch,
    type Changes,
    type SettingsValidationIssue
} from './model'
import { Locale, matchesSection, useText } from './i18n'
import { AssistantIdentity, Basic } from './basic'
import { Statistics } from './statistics'
import { Capabilities, Personal, type CapabilityConfig } from './additional'
import { Orchestration } from './orchestration'
import { Graph } from './graph'
import { Triggers } from './triggers'
import { TemplateSetup } from './template-setup'
import { Publication } from './publication'
import { Commands } from './commands'
import { useCloseGuard } from './close'

const icons = {
    general: SettingsIcon,
    sharing: MessageSquareShare,
    web: Globe,
    api: Server,
    advanced: FileCode2,
    publication: CloudUpload,
    models: Box,
    conversation: MessageSquare,
    workbench: Palette,
    template: Layers,
    files: Paperclip,
    speech: Mic,
    memory: Database,
    capabilities: Zap,
    externalExperts: Users,
    subagents: Hierarchy,
    orchestration: Network,
    skills: Lightbulb,
    commands: Terminal,
    middleware: Puzzle,
    assistant: Bot,
    personalization: Sparkles,
    statistics: ChartHistogram
}
const managementPages = ['web', 'api', 'advanced', 'publication']
const graphPages = ['externalExperts', 'subagents', 'skills', 'middleware']
const viewportState = z.object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().min(0.1).max(2) })
const viewState = z.object({ section: z.string() })
const notification = z.object({ success: z.literal(true) })
type Context = {
    rem: number
    viewport?: z.output<typeof viewportState>
    scope: number
    target?: string
    receipt?: string
    initial?: Section
    sectionRequest?: number
    resource?: string
    locale: string
}
// Only the current view's host can be shared. The server resolves the assistant and actor.
const sharing: SharingGateway = {
    load: () => load('sharing', z.unknown()),
    candidates: (query) => load('sharingCandidates', z.unknown(), query),
    save: async (delta) => {
        const result = response.parse(await request('executeAction', { actionKey: 'saveSharing', input: delta }))
        return result.success ? result.data : { success: false, code: result.failure?.code }
    }
}

function Settings({ target, initial, sectionRequest, resource, viewport, rem, locale }: Context) {
    const view = useRef(viewport)
    const [menuOpen, setMenuOpen] = useState(false)
    const menuToggle = useRef<HTMLButtonElement>(null)
    const { t } = useText()
    const [base, setBase] = useState<Snapshot>()
    const [section, select] = useState<Section>(initial ?? 'general')
    const [yaml, showYaml] = useState(false)
    const [stale, setStale] = useState(false)
    const isCanvas = section === 'orchestration'
    const isCommands = section === 'commands'
    const isManagement = !target && managementPages.includes(section)
    const isSharing = !target && section === 'sharing'
    const [callingAgent, setCallingAgent] = useState('')
    const [query, search] = useState('')
    const [changes, edit] = useState<Changes>({})
    const [editing, mark] = useState<Section>()
    const [busy, setBusy] = useState(false)
    const [message, announce] = useState('')
    const [error, fail] = useState('')
    const [dialog, confirm] = useState<'discard' | 'publish' | 'reload'>()
    const [epoch, reset] = useState(0)
    // Voice and capabilities share the same read. Never reuse a prior draft's validation.
    const capabilityCache = useMemo(
        () => new ViewQueryCache<CapabilityConfig>(1),
        [base, epoch, locale, changes.models, changes.capabilities?.capabilities]
    )
    const lock = useRef(false)
    const alive = useRef(true)
    const [canvas, setCanvas] = useState<object>()
    const hasChanges = Object.keys(changes).length > 0 || !!canvas
    const dirty = hasChanges || !!editing
    useCloseGuard(dirty || busy, resource)
    const title = (key: Section) => t(`section.${key}`)
    const validationMessage = (reason: string) => t(`validation.${reason}` as Parameters<typeof t>[0])
    const fieldLabel = (field?: string) => {
        if (!field) return ''
        const value = t(`field.${field}` as Parameters<typeof t>[0])
        return typeof value === 'string' && value ? value : ''
    }
    const invalidMessage = (error?: SettingsActionError) => {
        const failedSection = error?.path?.find(
            (part): part is Section => typeof part === 'string' && !!sectionOf(part)
        )
        const failedField = [...(error?.path ?? [])]
            .reverse()
            .map((part) => (typeof part === 'string' && part !== 'changes' ? fieldLabel(part) : ''))
            .find(Boolean)
        const reason = error?.reason
            ? validationMessage(error.reason)
            : error?.message && error.message !== error.code
              ? error.message
              : t('invalidSettings')
        const activeSection = sectionOf(section)
        const sectionWithError = failedSection ?? activeSection
        const field = failedField
        const detail = field ? `${field}：${reason}` : reason
        return sectionWithError ? `${title(sectionWithError)} · ${detail}` : detail
    }
    function navigate(key: Section, agent = '') {
        setMenuOpen(false)
        if ((editing && editing !== key) || (canvas && key !== 'orchestration')) {
            fail(t(canvas ? 'flow.finish' : 'finishEditing'))
            return
        }
        if (managementPages.includes(key) && hasChanges) {
            fail(t('mg.finish'))
            return
        }
        // Resolve earlier invalid fields before entering a canvas with its own undo history.
        const invalid = key === 'orchestration' && validationIssue(changes)
        if (invalid) {
            fail(title(invalid.section) + ' · ' + validationMessage(invalid.reason))
            select(invalid.section)
            return
        }
        if (key === 'personalization' && !base?.bound) key = 'general'
        fail('')
        announce('')
        if (section !== key) setCallingAgent(agent)
        select(key)
        saveViewState({ section: key, ...view.current })
    }
    function discard() {
        setCanvas(undefined)
        setStale(false)
        edit({})
        mark(undefined)
        reset((n) => n + 1)
        fail('')
        announce('')
    }
    async function refresh() {
        const next = await load('settings', snapshot)
        if (!alive.current) return
        if (target && next.id !== target) throw Error('conflict')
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
            const code = e instanceof SettingsActionError ? e.code : e instanceof Error ? e.message : ''
            if (code === 'invalid-import' || code === 'invalid-duplicate') {
                fail(t(code === 'invalid-import' ? 'mg.importError' : 'mg.duplicateError'))
                return
            }
            fail(
                code === 'conflict'
                    ? t('draftConflict')
                    : code === 'invalid'
                      ? e instanceof SettingsActionError
                          ? invalidMessage(e)
                          : t(section === 'orchestration' ? 'flow.rejected' : 'invalidSettings')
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
    }, [initial, resource, sectionRequest])
    // Refresh only the displayed target. Keep local editors and the canvas viewport intact.
    useEffect(() => {
        if (!base || busy || !isCanvas) return
        let active = true
        const check = async () => {
            if (document.hidden || lock.current) return
            const next = await load('revision', z.object({ revision: z.string() })).catch(() => null)
            if (!active || !next || next.revision === base.revision) return
            if (dirty) setStale(true)
            else void run(refresh)
        }
        const timer = window.setInterval(check, 8000)
        window.addEventListener('focus', check)
        return () => {
            active = false
            window.clearInterval(timer)
            window.removeEventListener('focus', check)
        }
    }, [base, dirty, busy, isCanvas])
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
    async function save(graph: object | undefined = canvas) {
        if (!base) return
        const invalid = validationIssue(changes)
        if (invalid) {
            if (!editing) select(invalid.section)
            fail(title(invalid.section) + ' · ' + validationMessage(invalid.reason))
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
        void notifyPublished()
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
    const closeSettings = async () => {
        const result = await request('invokeClientCommand', {
            commandKey: 'assistant_settings_close',
            payload: {}
        })
        return notification.safeParse(result).success
    }
    const notifyPublished = async () => {
        if (target) return false
        try {
            const result = await request('invokeClientCommand', {
                commandKey: 'assistant_settings_published',
                payload: {}
            })
            if (!notification.safeParse(result).success) return false
            announce(t('published'))
            return true
        } catch {
            return false
        }
    }
    if (!base)
        return (
            <div className="grid gap-4 p-6">
                {error ? (
                    <>
                        <p role="alert">{error}</p>
                        {target && <Button onClick={() => open('orchestration', target)}>{t('targetSettings')}</Button>}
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
    const options = target
        ? (['orchestration'] as Section[])
        : pages.filter((k) => k !== 'personalization' || base.bound)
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
            if (graphPages.includes(section) || isSharing || isManagement) fail('')
            mark(flag ? section : undefined)
        }
    }
    const titleText = dialog === 'publish' ? t('confirmPublishTitle') : t('confirmDiscardTitle')
    const HeadingIcon = icons[section]
    const canPublish = !base.archived && !!(base.hasDraft || hasChanges || base.pending)
    const settingsBodyLocked =
        busy ||
        (base.pending && section !== 'publication') ||
        (base.archived && section !== 'advanced' && section !== 'publication')
    const toggleLabel = t(menuOpen ? 'flow.collapseMenu' : 'flow.expandMenu')
    return (
        <main
            data-canvas-view={isCanvas || undefined}
            className={
                'h-full min-h-0 bg-background text-sm text-foreground ' +
                (isCanvas
                    ? 'relative isolate overflow-hidden'
                    : 'grid grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] md:grid-cols-[15rem_minmax(0,1fr)]')
            }
            onKeyDown={(event) => {
                if (isCanvas && menuOpen && event.key === 'Escape') {
                    event.preventDefault()
                    setMenuOpen(false)
                    menuToggle.current?.focus()
                }
            }}
        >
            <aside
                className={
                    isCanvas
                        ? 'absolute top-3 left-3 z-30 flex max-h-[calc(100%-6rem)] flex-col sm:top-4 sm:left-4 ' +
                          (menuOpen ? 'w-60 max-w-[calc(100%-1.5rem)]' : 'w-[min(15rem,55%)]')
                        : 'min-h-0 min-w-0 px-4 pt-3 md:col-start-1 md:row-start-1 md:row-end-4 md:py-4 md:pr-0'
                }
            >
                <Card
                    size="sm"
                    className={
                        isCanvas
                            ? 'min-h-0 gap-0 rounded-2xl py-1 shadow-md'
                            : 'max-h-full min-w-0 gap-0 rounded-2xl bg-card py-2 shadow-sm md:pt-3 md:pb-2.5'
                    }
                >
                    {isCanvas ? (
                        <CardHeader className="block shrink-0 px-1">
                            <h1>
                                <Button
                                    ref={menuToggle}
                                    variant="ghost"
                                    className="h-[calc(var(--canvas-bar)-0.5rem)] w-full justify-start gap-2.5 rounded-xl px-2 aria-expanded:bg-transparent"
                                    aria-expanded={menuOpen}
                                    aria-controls="assistant-settings-menu"
                                    aria-label={toggleLabel}
                                    title={toggleLabel}
                                    onClick={() => setMenuOpen(!menuOpen)}
                                >
                                    <AssistantIdentity general={values.general} name={base.name} />
                                    <ChevronDown
                                        className={
                                            'ml-auto size-4 text-muted-foreground transition-transform ' +
                                            (menuOpen ? 'rotate-180' : '')
                                        }
                                    />
                                </Button>
                            </h1>
                        </CardHeader>
                    ) : (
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
                    )}
                    <CardContent
                        id="assistant-settings-menu"
                        className={
                            'min-h-0 flex-col px-0 ' +
                            (isCanvas ? (menuOpen ? 'flex pb-1' : 'hidden') : 'hidden md:flex')
                        }
                    >
                        <div className="relative mx-3 my-3 shrink-0 [@media(max-height:50rem)]:my-2">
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
                            className="grid min-h-0 grid-cols-1 content-start gap-2 overflow-y-auto overscroll-contain px-2.5 py-1 [@media(max-height:50rem)]:gap-1"
                        >
                            {navigation.map(({ label, sections }) => {
                                const keys = sections.filter((k) => visible.includes(k))
                                if (!keys.length) return null
                                return (
                                    <div
                                        key={label}
                                        className="grid min-w-0 grid-cols-1 gap-0.5 border-t border-border/60 pt-2 first:border-t-0 first:pt-0 [@media(max-height:50rem)]:gap-0 [@media(max-height:50rem)]:pt-1"
                                    >
                                        <p className="px-2.5 pb-1 text-xs font-medium text-muted-foreground">
                                            {t(label)}
                                        </p>
                                        {keys.map((key) => {
                                            const Icon = icons[key],
                                                active = section === key
                                            const modified =
                                                (key === 'orchestration' && !!canvas) ||
                                                editing === key ||
                                                Object.hasOwn(changes, key) ||
                                                (key === 'capabilities' && changes.runtime)
                                            return (
                                                <Button
                                                    key={key}
                                                    disabled={busy}
                                                    variant="ghost"
                                                    className={
                                                        'h-auto min-h-8 [@media(max-height:50rem)]:min-h-6 [@media(max-height:50rem)]:py-0 justify-start gap-2.5 rounded-lg px-2.5 py-1 text-left whitespace-normal shadow-none ' +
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
            {isSharing ? (
                <section className="mx-auto flex min-h-0 w-full max-w-4xl flex-col px-1 pt-4 sm:px-3 md:col-start-2 md:row-span-2 md:row-start-1 md:pt-7 lg:px-6">
                    {error && (
                        <p role="alert" className="mx-5 pb-2 text-destructive">
                            {error}
                        </p>
                    )}
                    <ExpertSharing
                        key={base.id}
                        locale={locale}
                        gateway={sharing}
                        setDirty={shared.dirty}
                        setBusy={setBusy}
                        heading={
                            <>
                                <span className="hidden size-11 shrink-0 place-items-center rounded-xl bg-info/10 text-info sm:grid">
                                    <MessageSquareShare className="size-6" />
                                </span>
                                <div className="min-w-0">
                                    <h2 className="text-xl font-semibold tracking-tight sm:text-2xl">
                                        {title('sharing')}
                                    </h2>
                                    <p className="mt-1 text-muted-foreground">{t('hint.sharing')}</p>
                                </div>
                            </>
                        }
                    />
                </section>
            ) : isCanvas ? (
                <div
                    key={epoch}
                    className="absolute inset-0"
                    onPointerDownCapture={() => setMenuOpen(false)}
                    ref={(element) => {
                        if (element) element.inert = busy || base.pending || base.archived
                    }}
                >
                    {yaml ? (
                        <YamlEditor
                            revision={base.revision}
                            onDirty={(dirty) => mark(dirty ? 'orchestration' : undefined)}
                            saved={() => run(refresh)}
                        />
                    ) : (
                        <Orchestration
                            rem={rem}
                            focusKey={callingAgent}
                            revision={base.revision}
                            onChange={setCanvas}
                            viewport={view.current}
                            remember={(v) => {
                                view.current = v
                                saveViewState({ section, ...v })
                            }}
                            onEditing={mark}
                            primaryModel={values.models.primary}
                            openResource={target ? () => open('orchestration', target) : navigate}
                            openDsl={() => (dirty ? fail(t('flow.finish')) : showYaml(true))}
                            refresh={() => (dirty ? confirm('reload') : run(refresh))}
                        />
                    )}
                </div>
            ) : (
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
                                if (element) element.inert = settingsBodyLocked
                            }}
                        >
                            {!target && (section === 'web' || section === 'api' || section === 'advanced') && (
                                <Management
                                    section={section}
                                    run={run}
                                    refresh={refresh}
                                    announce={announce}
                                    mark={shared.dirty}
                                    close={closeSettings}
                                />
                            )}
                            {section === 'publication' && (
                                <Publication
                                    archived={base.archived}
                                    hasChanges={hasChanges}
                                    base={base}
                                    run={run}
                                    save={save}
                                    refresh={refresh}
                                    announce={announce}
                                    published={notifyPublished}
                                    close={closeSettings}
                                />
                            )}
                            <Basic section={section} data={base} values={values} patch={patch} upload={upload} />
                            {(section === 'capabilities' || section === 'speech') && (
                                <Capabilities
                                    cache={capabilityCache}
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
                                    openCanvas={(key) => navigate('orchestration', key)}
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
                                <Triggers
                                    {...shared}
                                    canConnect={base.canConnect}
                                    refresh={refresh}
                                    blocked={hasChanges}
                                />
                            )}
                            {section === 'template' && <TemplateSetup />}
                            {section === 'commands' && <Commands onDirty={shared.dirty} />}
                        </div>
                    </div>
                </div>
            )}
            {isCanvas && !menuOpen && (
                <div className="absolute left-3 top-[calc(1.6rem+var(--canvas-bar))] z-20 flex gap-1 rounded-xl bg-card p-1 shadow-sm sm:left-4">
                    {' '}
                    {isCanvas && (
                        <Button variant="outline" disabled={busy || dirty} onClick={() => showYaml(!yaml)}>
                            {yaml ? t('canvas') : 'YAML DSL'}
                        </Button>
                    )}
                    {isCanvas && target && (
                        <Button variant="ghost" onClick={() => open('orchestration', target)}>
                            {t('targetSettings')}
                        </Button>
                    )}
                    {stale && (
                        <Button variant="outline" onClick={() => confirm('reload')}>
                            {t('reloadDraft')}
                        </Button>
                    )}
                </div>
            )}
            {isManagement && (message || stale || error) && (
                <div className="border-t px-5 py-3 md:col-start-2 md:row-start-3">
                    {error || stale ? (
                        <p role="alert" className="text-destructive">
                            {error || t('draftConflict')}
                        </p>
                    ) : (
                        <p role="status" className="text-muted-foreground">
                            {message}
                        </p>
                    )}
                </div>
            )}
            {!isSharing && !isManagement && !isCommands && (
                <footer
                    className={
                        isCanvas
                            ? 'absolute right-3 bottom-5 z-20 grid min-h-(--canvas-bar) max-w-[calc(100%-1.5rem)] items-center rounded-2xl bg-card p-1.5 shadow-md ring-1 ring-foreground/10 sm:right-4'
                            : 'grid min-w-0 gap-2 border-t bg-background px-4 py-3 sm:px-7 md:col-start-2 md:row-start-3 lg:px-10'
                    }
                >
                    {(error || stale) && !(editing && graphPages.includes(editing)) && (
                        <p
                            role="alert"
                            className={
                                isCanvas
                                    ? 'absolute right-0 bottom-full mb-2 w-max max-w-[min(26rem,calc(100vw-2rem))] rounded-xl border border-destructive/20 bg-card px-3 py-2 text-sm text-destructive shadow-md'
                                    : 'text-sm text-destructive'
                            }
                        >
                            {error || t('draftConflict')}
                        </p>
                    )}
                    <div
                        className={
                            isCanvas
                                ? 'flex flex-wrap items-center justify-end gap-1'
                                : 'flex flex-wrap items-center gap-2'
                        }
                    >
                        <span
                            role="status"
                            className={
                                'mr-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground ' +
                                (isCanvas ? (dirty ? 'px-2 max-sm:sr-only' : 'px-2') : '')
                            }
                        >
                            {busy || dirty || base.hasDraft || base.pending ? (
                                <CircleDashed className="size-4 shrink-0 text-warning" />
                            ) : (
                                <CircleCheck className="size-4 shrink-0 text-success" />
                            )}
                            <span
                                className={isCanvas ? 'max-md:sr-only md:max-w-44 md:truncate lg:max-w-72' : undefined}
                            >
                                {busy
                                    ? t('working')
                                    : dirty
                                      ? t('unsaved')
                                      : message || (base.hasDraft ? t('unpublishedDraft') : t('published'))}
                            </span>
                        </span>
                        {dirty && (
                            <Button
                                variant="ghost"
                                className={isCanvas ? 'max-sm:w-(--xui-button-height) max-sm:px-0' : undefined}
                                disabled={busy}
                                title={isCanvas ? t('discard') : undefined}
                                onClick={() => confirm('discard')}
                            >
                                {isCanvas && <X className="sm:hidden" />}
                                <span className={isCanvas ? 'max-sm:sr-only' : undefined}>{t('discard')}</span>
                            </Button>
                        )}
                        {hasChanges && !editing && !base.archived && (
                            <Button
                                variant="outline"
                                title={isCanvas ? t('saveDraft') : undefined}
                                disabled={busy}
                                onClick={() =>
                                    run(async () => {
                                        await save()
                                    })
                                }
                            >
                                <Save className={isCanvas ? 'min-[22rem]:max-sm:hidden' : undefined} />
                                <span className={isCanvas ? 'max-[22rem]:sr-only' : undefined}>{t('saveDraft')}</span>
                            </Button>
                        )}
                        <Button
                            disabled={busy || !!editing || !canPublish}
                            className={isCanvas && dirty ? 'max-sm:w-(--xui-button-height) max-sm:px-0' : undefined}
                            title={isCanvas ? (base.pending ? t('resumeActivation') : t('publish')) : undefined}
                            onClick={() => confirm('publish')}
                        >
                            <CloudUpload />
                            <span className={isCanvas && dirty ? 'max-sm:sr-only' : undefined}>
                                {base.pending ? t('resumeActivation') : t('publish')}
                            </span>
                        </Button>
                    </div>
                </footer>
            )}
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
    const selected = useRef<string>()
    const receipt = useRef<string>()
    useEffect(
        () =>
            connect(
                ({ locale, theme, initialQuery, viewState: state }, changed) => {
                    applyRemoteComponentTheme(locale, theme)
                    // The bridge omits unchanged queries on repeated init (e.g. theme updates).
                    // Only a new selection or a new host scope can clear the target.
                    if (changed || initialQuery) {
                        const operation = initialQuery?.parameters?.creationReceipt
                        receipt.current =
                            operation === undefined
                                ? undefined
                                : (z.string().uuid().safeParse(operation).data ?? 'invalid')
                        const id = initialQuery?.parameters?.targetAssistantId
                        selected.current =
                            id === undefined ? undefined : (z.string().uuid().safeParse(id).data ?? 'invalid')
                        bindTarget(selected.current)
                    }
                    const target = selected.current
                    if (changed) counter.current++
                    const operation = receipt.current
                    set((old) => ({
                        target,
                        receipt: operation,
                        scope: counter.current,
                        // React Flow and Dagre take numeric pixels. Resolve the host's density after CSS units and calc().
                        rem: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
                        viewport: viewportState.safeParse(state).data,
                        locale,
                        initial:
                            sectionOf(initialQuery?.parameters?.section) ??
                            sectionOf(viewState.safeParse(state).data?.section) ??
                            (changed ? undefined : old?.initial),
                        sectionRequest:
                            initialQuery || changed
                                ? z.number().safeParse(initialQuery?.parameters?.sectionRequest).data
                                : old?.sectionRequest,
                        resource: initialQuery?.selectionId ?? (changed ? undefined : old?.resource)
                    }))
                },
                () => set(undefined)
            ),
        []
    )
    return context ? (
        <Locale.Provider value={context.locale}>
            {context.receipt ? (
                <Installation
                    key={context.scope + '-' + context.receipt}
                    id={context.receipt}
                    open={(target) => {
                        bindTarget(target)
                        selected.current = target
                        receipt.current = undefined
                        set({ ...context, target, receipt: undefined, initial: 'orchestration', resource: target })
                    }}
                />
            ) : (
                <Settings key={context.scope + '-' + (context.target ?? 'self')} {...context} />
            )}
        </Locale.Provider>
    ) : null
}
createRoot(document.getElementById('root')!).render(<App />)
