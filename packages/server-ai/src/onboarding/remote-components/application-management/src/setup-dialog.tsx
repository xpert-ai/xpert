import { useDiscardChanges } from './discard-changes'
import { ConfigurationLifecycle, managementSchema, type Management } from './configuration-lifecycle'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
    AlertDialog,
    AlertDialogAction,
    AlertDialogCancel,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    Button,
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    TabsContent
} from '@xpert-ai/shadcn-ui'
import {
    ArrowLeft,
    ArrowRight,
    CheckCircle2,
    RefreshCw,
    LoaderCircle,
    Users,
    Plug,
    Cable,
    Settings,
    Bell,
    ShieldCheck,
    Boxes
} from '@/icons/hugeicons'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import type {
    ApplicationNotificationForm,
    OrganizationApplicationSetupForm,
    PluginApplicationScope,
    PluginApplicationInitializeInput
} from '@xpert-ai/contracts'
import type { Labels, Message } from './i18n'
import { action, api, command, isConflict, signalHost, type CardItem, type ViewDetail } from './gateway'
import {
    identity,
    integrationForm,
    retainIntegrationChoices,
    modelFields,
    modelInput,
    pagesFor,
    selections,
    toolSelections,
    type ConfigurationSection,
    type Models,
    type Page
} from './model'
import type { QueryDrafts } from './analytics'
import { loadSharing, RolesPage, type InstalledExpert } from './sharing'
import { type Roles, type Selections, type Sharing, requestsSharing, sharingChanges } from './sharing-model'
import { Choice, Done, Feedback, Logo, Members } from './shared'
import { IntegrationsPage, ModelsPage, OrganizationPage, validSettings, NotificationsPage, ToolsPage } from './fields'

const icons = {
    check: ShieldCheck,
    models: Plug,
    integrations: Cable,
    roles: Users,
    org: Settings,
    tools: Boxes,
    notice: Bell
}
export type ToolChoice = { key: string; id: string; owner: string }
type Props = {
    embedded?: {
        section: ConfigurationSection
        experts: InstalledExpert[]
        continueRepair: () => void
        close: () => void
        setDirty: (value: boolean) => void
        setBusy: (value: boolean) => void
        leave: (fn: () => void) => void
        changed: () => void
        removed: () => void
    }
    detailRevision: number
    setup: boolean
    fixedScope?: boolean
    single?: boolean
    settingsOnly?: boolean
    canRestart?: boolean
    toolChoice?: ToolChoice
    integrationSettings: boolean
    row: CardItem
    labels: Labels
    onClose: (changed: boolean) => void
}
export function SetupDialog({
    embedded,
    setup,
    fixedScope,
    single,
    settingsOnly,
    canRestart,
    toolChoice,
    integrationSettings,
    row,
    labels,
    onClose,
    detailRevision
}: Props) {
    const { t, text } = labels
    const [scope, setScope] = useState<PluginApplicationScope>(
        setup ? 'organization' : (row.status?.installationScope ?? row.application.scope)
    )
    const input = { ...identity(row), installationScope: scope }
    const [summary, setSummary] = useState<Management>()
    const [lifecycleBusy, setLifecycleBusy] = useState(false)
    const baseline = useRef({ form: '', notice: '' })
    const [detail, setDetail] = useState<ViewDetail>()
    const [drafts, setDrafts] = useState<QueryDrafts>({})
    const loaded = useRef<{ scope: PluginApplicationScope; version: number; detailRevision: number }>()
    const [form, setForm] = useState<OrganizationApplicationSetupForm>()
    const [notice, setNotice] = useState<ApplicationNotificationForm>()
    const [roles, setRoles] = useState<Roles>({})
    const [sharing, setSharing] = useState<Sharing | null>()
    const [recipients, setRecipients] = useState<Selections>({})
    const [models, setModels] = useState<Models>({})
    const [integrationChoices, setIntegrationChoices] = useState(new Map<string, string>())
    const [tools, setTools] = useState<Record<string, string>>({})
    const [page, setPage] = useState<Page>(settingsOnly ? 'org' : 'check')
    const [pending, setPending] = useState(false)
    const [loading, setLoading] = useState(false)
    const [discard, setDiscard] = useState(false)
    const [restart, setRestart] = useState(false)
    const [error, setError] = useState<Message>()
    const [saved, setSaved] = useState(false)
    const [waiting, setWaiting] = useState(row.availability === 'activating')
    const [polls, setPolls] = useState(0)
    const [install, setInstall] = useState(row.availability === 'installable' || !!row.dependenciesMissing)
    const [version, refresh] = useState(0)
    const changed = useRef(false)
    const operation = useRef<{ signature: string; id: string }>()
    const reload = () => {
        setPolls(0)
        refresh((n) => n + 1)
    }
    const app = detail?.application ?? row.application
    const status = detail?.status
    const p = detail?.preflight
    const editable = !!detail && status?.initializationAccess === 'allowed'
    const ready = status?.status === 'ready'
    const running = status?.status === 'initializing'
    const config = app.config
    const declared = config.scope
    const scopes =
        single || fixedScope
            ? [scope]
            : setup
              ? ['organization' as const]
              : Array.isArray(declared)
                ? declared
                : [declared]
    const settingsEdit =
        settingsOnly &&
        !!status?.xpertId &&
        (ready || status?.status === 'degraded') &&
        !!detail?.application.config.organizationSetup?.length
    const rolesOnly = embedded?.section === 'roles'
    const pages: Page[] = detail ? (settingsEdit ? ['org'] : pagesFor(detail, embedded?.section)) : []
    const active = pages.includes(page) ? page : (pages[0] ?? 'check')
    const step = pages.indexOf(active)
    const end = step === pages.length - 1
    const assigned = detail?.composition.filter((r) => r.kind === 'assistant') ?? []
    const integrations = integrationForm(detail, integrationChoices)
    const toolsSelected = detail ? toolSelections(detail, tools) : undefined
    const validRoles =
        sharing !== null &&
        Object.entries(roles).every(
            ([key, r]) => !r.roleKey || detail?.roleChoices?.[key]?.some((o) => o.key === r.roleKey)
        )
    const validModels =
        !!detail && modelFields(detail).every(({ key, options }) => options.some((o) => o.id === models[key]))
    const validOrg = !!detail && validSettings(detail, form)
    const valid =
        !!detail &&
        editable &&
        p?.canInitialize &&
        validModels &&
        !integrations.missing &&
        validOrg &&
        validRoles &&
        toolsSelected &&
        (!detail.application.config.notifications || !!notice)
    const savePage =
        editable &&
        (ready || settingsEdit) &&
        ((active === 'roles' && !!Object.keys(roles).length) || active === 'org' || active === 'notice')
    const busy = pending || loading || lifecycleBusy
    const grantChanges = sharingChanges(sharing ?? undefined, recipients, roles, detail?.roleAssignments)
    const dirty =
        !!detail &&
        (Object.keys(grantChanges).length > 0 ||
            JSON.stringify(roles) !== JSON.stringify(detail.roleAssignments ?? {}) ||
            JSON.stringify(form?.settings) !== baseline.current.form ||
            JSON.stringify(notice?.settings) !== baseline.current.notice ||
            !!Object.keys(drafts).length ||
            (!ready &&
                (JSON.stringify(modelInput(models)) !== JSON.stringify(modelInput(selections(detail))) ||
                    integrationChoices.size > 0 ||
                    Object.keys(tools).length > 0)))
    useLayoutEffect(() => {
        embedded?.setDirty(dirty)
        return () => embedded?.setDirty(false)
    }, [dirty, embedded?.setDirty])
    useLayoutEffect(() => {
        embedded?.setBusy(pending || lifecycleBusy)
        return () => embedded?.setBusy(false)
    }, [pending, lifecycleBusy, embedded?.setBusy])
    const { guard, prompt } = useDiscardChanges(labels, dirty, pending, 'unsavedConfiguration')
    const leave = embedded?.leave ?? guard
    const guardedReload = () => leave(reload)
    const maintenance = summary?.state === 'busy'
    const suspended = !!error || running || busy || maintenance
    const Icon = icons[active]
    const advanced = (toolsetKey: string) =>
        void command('advanced', { ...input, toolsetKey }).catch(() => setError('failAction'))
    const finish = () => leave(embedded?.close ?? (() => onClose(changed.current)))
    useEffect(() => {
        if (single && !embedded) signalHost('busy', { busy: true, dirty, saving: pending })
    }, [single, dirty, pending])
    useEffect(() => {
        if (embedded) return
        if (!single) signalHost('busy', { busy: true })
        return () => signalHost('busy', { busy: false })
    }, [])
    useEffect(() => {
        if (install || row.availability === 'unavailable') return
        let live = true
        setError(undefined)
        setLoading(true)
        void (async () => {
            try {
                const value = await api.detail(input)
                if (!live) return
                const canEdit = value.status.initializationAccess === 'allowed'
                if (
                    embedded &&
                    (!canEdit ||
                        value.application.scope !== 'organization' ||
                        value.application.appName !== input.appName ||
                        value.application.pluginName !== input.pluginName)
                )
                    throw new Error()
                const loadConfiguration = canEdit && (!rolesOnly || value.status.status === 'degraded')
                const [org, notifications, access, management] = await Promise.all([
                    loadConfiguration && value.application.config.organizationSetup?.length
                        ? api.settings(input)
                        : undefined,
                    loadConfiguration && !settingsOnly && value.application.config.notifications
                        ? api.notifications(input)
                        : undefined,
                    !embedded && requestsSharing(value, scope, settingsOnly)
                        ? loadSharing(input).catch(() => null)
                        : undefined,
                    embedded && !setup && ['ready', 'degraded'].includes(value.status.status)
                        ? action('management', input).then((v) => managementSchema.parse(v))
                        : undefined
                ])
                if (!live) return
                setSummary(management)
                baseline.current = {
                    form: JSON.stringify(org?.settings),
                    notice: JSON.stringify(notifications?.settings)
                }
                // A credential editor refreshes preflight. Keep local edits only against the same saved revisions.
                const previous = loaded.current
                const advancedRefresh =
                    previous?.scope === scope &&
                    previous.version === version &&
                    previous.detailRevision !== detailRevision
                loaded.current = { scope, version, detailRevision }
                const keepRoles =
                    advancedRefresh &&
                    JSON.stringify(detail?.roleAssignments) === JSON.stringify(value.roleAssignments) &&
                    JSON.stringify(sharing) === JSON.stringify(access)
                if (!keepRoles) {
                    setRecipients(access?.rows ?? {})
                    setRoles(value.roleAssignments ?? {})
                }
                setSharing(access)
                if (advancedRefresh && org && org.settings.revision === form?.settings.revision) {
                    setForm({ ...org, settings: form.settings })
                } else {
                    setForm(org)
                    setDrafts({})
                }
                setTools((prev) => {
                    const result: Record<string, string> = {}
                    for (const item of value.preflight.toolsetRequirements ?? []) {
                        const applies =
                            advancedRefresh &&
                            toolChoice?.key === item.key &&
                            toolChoice.owner === JSON.stringify([input.pluginName, input.appName, scope])
                        const id = applies ? toolChoice.id : embedded && !advancedRefresh ? undefined : prev[item.key]
                        if (id && item.options.some((o) => o.id === id)) result[item.key] = id
                    }
                    return result
                })
                setNotice(
                    advancedRefresh && notifications && notifications.settings.revision === notice?.settings.revision
                        ? { ...notifications, settings: notice.settings }
                        : notifications
                )
                setDetail(value)
                setWaiting(false)
                setRestart(false)
                setIntegrationChoices((prev) =>
                    retainIntegrationChoices(value, embedded && !advancedRefresh ? new Map() : prev)
                )
                setModels((prev) => selections(value, embedded && !advancedRefresh ? {} : prev))
                setPage((current) =>
                    management?.state !== 'busy' && pagesFor(value).includes(current) ? current : 'check'
                )
                if (value.status.status === 'ready' && (single ? running : row.status?.status !== 'ready'))
                    changed.current = true
            } catch (e) {
                if (live && !waiting) setError(isConflict(e) ? 'conflict' : 'failed')
            } finally {
                if (live) setLoading(false)
            }
        })()
        return () => {
            live = false
        }
    }, [scope, version, install, detailRevision])
    useEffect(() => {
        if (loading || pending || install || (!waiting && !running) || polls >= 12) return
        const id = setTimeout(
            () => {
                setPolls((n) => n + 1)
                refresh((n) => n + 1)
            },
            Math.min(5000, 1200 + polls * 600)
        )
        return () => clearTimeout(id)
    }, [loading, pending, waiting, running, polls, install])
    async function perform(task: () => Promise<void>) {
        if (busy) return
        setPending(true)
        setError(undefined)
        setSaved(false)
        try {
            await task()
        } catch (e) {
            setError(isConflict(e) ? 'conflict' : 'failAction')
        } finally {
            setPending(false)
        }
    }
    function submit() {
        if (!detail || suspended || (savePage ? !editablePage : !valid)) return
        void perform(async () => {
            changed.current = true
            if ((ready || settingsEdit) && active === 'org' && form) {
                await action('save-settings', { ...input, organizationSettings: form.settings })
            } else if (ready && active === 'notice' && notice) {
                await action('save-notifications', { ...input, notifications: notice.settings })
            } else {
                const params: Omit<PluginApplicationInitializeInput, 'operationId'> = {
                    ...input,
                    ...(Object.keys(roles).length ? { roleAssignments: roles } : {}),
                    ...(!ready
                        ? {
                              ...modelInput(models),
                              ...(integrations.requirements.length
                                  ? { systemIntegrations: integrations.selected }
                                  : {}),
                              toolsets: toolsSelected,
                              organizationSettings: form?.settings,
                              notifications: notice?.settings
                          }
                        : {})
                }
                const grants = !embedded && Object.keys(grantChanges).length ? grantChanges : undefined
                const signature = JSON.stringify([params, grants])
                if (operation.current?.signature !== signature)
                    operation.current = { signature, id: createSecureUuid() }
                const state = await api.initialize({ ...params, operationId: operation.current.id }, grants)
                if (state.status === 'initializing') {
                    reload()
                    return
                }
                if (state.status !== 'ready') throw new Error()
            }
            if (!ready || settingsEdit) onClose(true)
            else {
                setSaved(true)
                embedded?.changed()
                reload()
            }
        })
    }
    function stepChange(key: string) {
        const next = pages.find((item) => item === key)
        if (!next || next === active || busy) return
        const switchPage = () => {
            setPage(next)
            setSaved(false)
        }
        // Ready installations save one section at a time. Repair steps share one submission.
        if (ready && dirty)
            leave(() => {
                switchPage()
                reload()
            })
        else switchPage()
    }
    const previous = pages[step - 1]
    const showForm = detail && !install && !waiting && !running
    const switchScope = (value: string) => {
        const next = scopes.find((k) => k === value)
        if (next && next !== scope) {
            setDetail(undefined)
            setSaved(false)
            setModels({})
            setIntegrationChoices(new Map())
            setForm(undefined)
            setDrafts({})
            setNotice(undefined)
            setTools({})
            setRoles({})
            setSharing(undefined)
            setRecipients({})
            setPage('check')
            setScope(next)
        }
    }
    const reason = p?.reason
    const blocked =
        reason === 'role_required' || reason === 'scope_not_supported' || reason === 'organization_scope_required'
    const needsModel =
        reason === 'primary_model_required' ||
        reason === 'embedding_model_required' ||
        reason === 'vision_model_required' ||
        reason === 'speech_to_text_model_required'
    const integrationIssue =
        reason === 'system_integration_required' || integrations.missing?.options.length === 0
            ? 'missingIntegration'
            : integrations.missing
              ? 'chooseIntegration'
              : undefined
    const editablePage = savePage && (active === 'org' ? validOrg : active === 'roles' ? validRoles : !!notice)
    const refreshButton = (
        <Button size="icon-sm" variant="ghost" disabled={busy} aria-label={t('reload')} onClick={guardedReload}>
            <RefreshCw className={loading ? 'animate-spin' : ''} />
        </Button>
    )
    const fields = showForm && (
        <fieldset disabled={busy || (maintenance && rolesOnly)} className="min-w-0 space-y-5">
            {!embedded && (
                <div className="flex items-center justify-between gap-3">
                    <h3 className="flex items-center gap-2 text-lg font-semibold">
                        <Icon className="size-5" />
                        {t(active)}
                    </h3>
                    {refreshButton}
                </div>
            )}
            {active === 'check' && (
                <>
                    {scopes.length > 1 && (
                        <Choice
                            id="installationScope"
                            label={t('scope')}
                            options={scopes.map((id) => ({ id, label: t(id) }))}
                            value={scope}
                            update={(value) => leave(() => switchScope(value))}
                            placeholder={t('select')}
                        />
                    )}
                    {!embedded && config.presentation?.initializationSummary && (
                        <p>{text(config.presentation.initializationSummary)}</p>
                    )}
                    {!embedded && !!config.presentation?.initializationSteps?.length && (
                        <ol className="ml-5 list-decimal space-y-1 text-muted-foreground">
                            {config.presentation.initializationSteps.map((s, i) => (
                                <li key={i}>{text(s)}</li>
                            ))}
                        </ol>
                    )}
                    {maintenance ? (
                        <p role="status">{t('configurationBusy')}</p>
                    ) : ready || (p?.canInitialize && !integrationIssue) ? (
                        <Done>{t(ready ? 'ready' : 'passed')}</Done>
                    ) : (
                        <p className="text-warning">
                            {t(blocked ? 'denied' : needsModel ? 'missing' : (integrationIssue ?? 'chooseTools'))}
                        </p>
                    )}
                    {status?.errorMessage && <p className="text-destructive">{status.errorMessage}</p>}
                    {embedded && summary ? (
                        <ConfigurationLifecycle
                            summary={summary}
                            detail={detail}
                            labels={labels}
                            disabled={!!suspended || dirty}
                            setBusy={setLifecycleBusy}
                            removed={embedded.removed}
                            changed={() => {
                                embedded.changed()
                                reload()
                            }}
                        />
                    ) : (
                        <div className="divide-y rounded-xl border px-4">
                            {detail.composition.map((entry) => (
                                <div key={entry.key} className="flex items-center gap-2 py-3">
                                    <Boxes className="size-4 text-muted-foreground" />
                                    {text(entry.title)}
                                </div>
                            ))}
                        </div>
                    )}
                </>
            )}
            {active === 'models' && (
                <ModelsPage
                    labels={labels}
                    detail={detail}
                    models={models}
                    update={(key, value, role) =>
                        setModels({
                            ...models,
                            [key]: value,
                            ...(key === 'primary' ? { primaryRole: role } : {})
                        })
                    }
                    manage={() => void command('models').catch(() => setError('failAction'))}
                />
            )}
            {active === 'integrations' && (
                <IntegrationsPage
                    labels={labels}
                    form={integrations}
                    update={(key, id) =>
                        setIntegrationChoices((prev) => {
                            const choices = new Map(prev)
                            if (id) choices.set(key, id)
                            else choices.delete(key)
                            return choices
                        })
                    }
                    manage={
                        integrationSettings
                            ? () => void command('integrations').catch(() => setError('failAction'))
                            : undefined
                    }
                />
            )}
            {rolesOnly && maintenance && <p role="status">{t('configurationBusy')}</p>}
            {active === 'roles' && (
                <RolesPage
                    experts={embedded?.experts}
                    input={input}
                    labels={labels}
                    detail={detail}
                    roles={roles}
                    sharing={sharing ?? undefined}
                    recipients={recipients}
                    setRoles={setRoles}
                    setRecipients={setRecipients}
                />
            )}
            {active === 'tools' && (
                <ToolsPage
                    detail={detail}
                    choices={tools}
                    connect={(key) =>
                        void perform(async () => {
                            await command('advanced', { ...input, connectorKey: key })
                            changed.current = true
                        })
                    }
                    update={setTools}
                    advanced={advanced}
                    labels={labels}
                />
            )}
            {active === 'org' && form && (
                <OrganizationPage
                    drafts={drafts}
                    onDrafts={setDrafts}
                    detail={detail}
                    form={form}
                    update={setForm}
                    labels={labels}
                />
            )}
            {active === 'notice' && notice && <NotificationsPage form={notice} update={setNotice} labels={labels} />}
            {((active === 'org' && !form) || (active === 'notice' && !notice)) && <p>{t('denied')}</p>}
        </fieldset>
    )
    const body = (
        <>
            {showForm && embedded && pages.length === 1 ? (
                <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5 sm:px-7">{fields}</div>
            ) : (
                showForm && (
                    <Tabs
                        value={active}
                        onValueChange={stepChange}
                        className={embedded ? 'min-h-0 flex-1 gap-0' : 'min-h-0 gap-0'}
                    >
                        <TabsHeader
                            className={
                                embedded
                                    ? 'mx-5 justify-between overflow-x-auto border-0 pt-4 sm:mx-7'
                                    : 'mx-5 min-h-10 overflow-x-auto sm:mx-7'
                            }
                        >
                            <TabsList
                                variant={embedded ? 'default' : 'line'}
                                className={embedded ? 'shrink-0' : 'w-full justify-start gap-4'}
                            >
                                {pages.map((key) => (
                                    <TabsTrigger
                                        key={key}
                                        value={key}
                                        disabled={busy || (maintenance && key !== 'check')}
                                        className="shrink-0 flex-none px-2 data-[state=active]:after:bg-primary"
                                    >
                                        {!embedded && key === 'check' && p?.canInitialize && !integrationIssue && (
                                            <CheckCircle2 className="text-success" />
                                        )}
                                        {t(key)}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </TabsHeader>
                        <TabsContent value={active} key={active} className="min-h-0 overflow-y-auto px-5 py-5 sm:px-7">
                            {fields}
                        </TabsContent>
                    </Tabs>
                )
            )}
            {!showForm && (
                <div className="overflow-auto px-6 py-5">
                    {loading ? (
                        <Feedback busy labels={labels} />
                    ) : (
                        <p role="status">
                            {restart
                                ? t('restart')
                                : install
                                  ? t('installHint')
                                  : waiting
                                    ? t('activating')
                                    : running
                                      ? t('initializing')
                                      : row.errorMessage || (!error ? t('unavailable') : '')}
                        </p>
                    )}
                </div>
            )}
            {(error || (sharing === null && !loading)) && (
                <div className="px-6 py-3">
                    <Feedback labels={labels} error={t(error ?? 'sharingFailed')} retry={guardedReload} />
                </div>
            )}
            <footer className="mt-auto flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-4 sm:px-7">
                {!rolesOnly && status?.canDiscardConfiguration && (
                    <Button variant="destructive" size="sm" disabled={busy} onClick={() => setDiscard(true)}>
                        {t('discard')}
                    </Button>
                )}
                {previous && showForm && !(embedded && ready) && (
                    <Button className="mr-auto" variant="outline" disabled={busy} onClick={() => stepChange(previous)}>
                        <ArrowLeft />
                        {t('back')}
                    </Button>
                )}
                {(!previous || !showForm || (embedded && ready)) && (
                    <Button
                        variant={embedded ? 'outline' : 'ghost'}
                        disabled={pending || lifecycleBusy}
                        onClick={finish}
                    >
                        {t('close')}
                    </Button>
                )}
                {pending && <LoaderCircle role="status" className="size-4 animate-spin" />}
                {restart && canRestart && (
                    <Button disabled={busy} onClick={() => void command('restart').catch(() => setError('failAction'))}>
                        {t('restartService')}
                    </Button>
                )}
                {install ? (
                    <Button
                        disabled={busy}
                        onClick={() =>
                            void perform(async () => {
                                const info = await api.install(input)
                                changed.current = true
                                setRestart(!!info.restartRequired)
                                setWaiting(true)
                                setInstall(false)
                            })
                        }
                    >
                        {t('install')}
                    </Button>
                ) : !showForm ? (
                    (waiting || running) && (
                        <Button disabled={busy} onClick={guardedReload}>
                            {t('reload')}
                        </Button>
                    )
                ) : (
                    <>
                        {saved && !dirty && <Done>{t('saved')}</Done>}
                        {savePage && (
                            <Button disabled={!!suspended || !editablePage || (!!embedded && !dirty)} onClick={submit}>
                                {t('save')}
                            </Button>
                        )}
                        {!end && !(embedded && ready) && (
                            <Button
                                disabled={busy}
                                variant={savePage ? 'outline' : 'default'}
                                onClick={() => stepChange(pages[step + 1])}
                            >
                                {t('next')}
                                <ArrowRight />
                            </Button>
                        )}
                        {rolesOnly && !ready && (
                            <Button disabled={!!suspended || !validRoles} onClick={embedded.continueRepair}>
                                {t('next')} <ArrowRight />
                            </Button>
                        )}
                        {!rolesOnly && end && !ready && !settingsEdit && (
                            <>
                                <span className="text-xs text-muted-foreground">
                                    {!valid && t(blocked ? 'denied' : (integrationIssue ?? 'required'))}
                                </span>
                                <Button disabled={!!suspended || !valid} onClick={submit}>
                                    {t('initialize')}
                                </Button>
                            </>
                        )}
                        {!embedded && end && previous && ready && !savePage && (
                            <Button onClick={finish}>{t('close')}</Button>
                        )}
                    </>
                )}
            </footer>
        </>
    )
    const confirmation = (
        <AlertDialog open={discard} onOpenChange={setDiscard}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('discard')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('discardHint')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
                    <AlertDialogAction
                        variant="destructive"
                        onClick={() =>
                            void perform(async () => {
                                await action('discard', input)
                                onClose(true)
                            })
                        }
                    >
                        {t('discard')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
    if (embedded)
        return (
            <div className="flex min-h-0 flex-1 flex-col text-sm">
                {body}
                {confirmation}
            </div>
        )
    return (
        // The single-app frame already lives in a modal host. Only the directory owns a focus trap.
        <Dialog
            modal={!single}
            open
            onOpenChange={(open) => {
                if (!open && !pending) finish()
            }}
        >
            <DialogContent
                className={
                    single
                        ? 'flex size-full max-w-full flex-col gap-0 overflow-hidden rounded-none p-0 ring-0 sm:max-w-full'
                        : 'flex max-h-[calc(100dvh-1.5rem)] max-w-[min(52rem,calc(100vw-1.5rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[min(52rem,calc(100vw-1.5rem))]'
                }
                onOpenAutoFocus={single ? (event) => event.preventDefault() : undefined}
                onInteractOutside={(e) => e.preventDefault()}
                onEscapeKeyDown={(e) => {
                    if (pending) e.preventDefault()
                }}
                showCloseButton={!pending}
            >
                <header className="flex shrink-0 items-center gap-4 px-5 pb-3 pt-5 sm:px-7 sm:pt-7">
                    <Logo row={row} />
                    <div className="min-w-0 flex-1 pr-6">
                        <DialogTitle className="truncate text-xl">{text(app.displayName) || app.appName}</DialogTitle>
                        <DialogDescription className="mt-1 line-clamp-2">
                            {text(config.presentation?.tagline) || text(app.description)}
                        </DialogDescription>
                    </div>
                    {(assigned.length > 0 || !!row.assistantCount) && (
                        <div className="mr-5 hidden shrink-0 items-center gap-2 text-muted-foreground sm:flex">
                            <Members
                                large
                                row={
                                    assigned.length
                                        ? {
                                              ...row,
                                              assistantCount: assigned.length,
                                              assistantTitles: assigned.slice(0, 3).map((item) => item.title)
                                          }
                                        : row
                                }
                                labels={labels}
                            />
                        </div>
                    )}
                </header>
                {body}
            </DialogContent>
            {confirmation}
            {prompt}
        </Dialog>
    )
}
