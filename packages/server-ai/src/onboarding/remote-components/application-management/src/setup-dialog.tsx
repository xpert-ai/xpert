import { useEffect, useRef, useState } from 'react'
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
    PluginApplicationDetail,
    PluginApplicationScope,
    PluginApplicationInitializeInput
} from '@xpert-ai/contracts'
import type { Labels, Message } from './i18n'
import { action, api, command, isConflict, signalHost, type CardItem } from './gateway'
import {
    identity,
    integrationForm,
    retainIntegrationChoices,
    modelFields,
    modelInput,
    pagesFor,
    selections,
    toolSelections,
    type Models,
    type Page
} from './model'
import type { QueryDrafts } from './analytics'
import { loadSharing, Recipients } from './sharing'
import { type Selections, type Sharing, sharingChanges } from './sharing-model'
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
    detailRevision: number
    setup: boolean
    single?: boolean
    settingsOnly?: boolean
    canRestart?: boolean
    toolChoice?: ToolChoice
    integrationSettings: boolean
    row: CardItem
    labels: Labels
    onClose: (changed: boolean) => void
}
type Roles = NonNullable<PluginApplicationDetail['roleAssignments']>
export function SetupDialog({
    setup,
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
    const [detail, setDetail] = useState<PluginApplicationDetail>()
    const [drafts, setDrafts] = useState<QueryDrafts>({})
    const loaded = useRef<{ scope: PluginApplicationScope; version: number; detailRevision: number }>()
    const [form, setForm] = useState<OrganizationApplicationSetupForm>()
    const [notice, setNotice] = useState<ApplicationNotificationForm>()
    const [roles, setRoles] = useState<Roles>({})
    const [sharing, setSharing] = useState<Sharing>()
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
    const scopes = single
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
    const pages: Page[] = detail ? (settingsEdit ? ['org'] : pagesFor(detail)) : []
    const active = pages.includes(page) ? page : 'check'
    const step = pages.indexOf(active)
    const end = step === pages.length - 1
    const assigned = detail?.composition.filter((r) => r.kind === 'assistant') ?? []
    const integrations = integrationForm(detail, integrationChoices)
    const toolsSelected = detail ? toolSelections(detail, tools) : undefined
    const validRoles = Object.entries(roles).every(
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
    const busy = pending || loading
    const suspended = !!error || running || busy
    const Icon = icons[active]
    const advanced = (toolsetKey: string) =>
        void command('advanced', { ...input, toolsetKey }).catch(() => setError('failAction'))
    const finish = () => onClose(changed.current)
    useEffect(() => {
        signalHost('busy', { busy: true })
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
                const [org, notifications, access] = await Promise.all([
                    canEdit && value.application.config.organizationSetup?.length ? api.settings(input) : undefined,
                    canEdit && !settingsOnly && value.application.config.notifications
                        ? api.notifications(input)
                        : undefined,
                    single &&
                    !settingsOnly &&
                    scope === 'organization' &&
                    canEdit &&
                    Object.keys(value.roleAssignments ?? {}).length
                        ? loadSharing(input)
                        : undefined
                ])
                if (!live) return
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
                        const id = applies ? toolChoice.id : prev[item.key]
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
                setIntegrationChoices((prev) => retainIntegrationChoices(value, prev))
                setModels((prev) => selections(value, prev))
                setPage((current) => (pagesFor(value).includes(current) ? current : 'check'))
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
                const changes = sharingChanges(sharing, recipients, roles, detail.roleAssignments)
                const grants = Object.keys(changes).length ? changes : undefined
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
                reload()
            }
        })
    }
    function stepChange(key: string) {
        const next = pages.find((item) => item === key)
        if (next) {
            setPage(next)
            setSaved(false)
        }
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
                {showForm && (
                    <Tabs value={active} onValueChange={stepChange} className="min-h-0 gap-0">
                        <TabsHeader className="mx-5 min-h-10 overflow-x-auto sm:mx-7">
                            <TabsList variant="line" className="w-full justify-start gap-4">
                                {pages.map((key) => (
                                    <TabsTrigger
                                        key={key}
                                        value={key}
                                        disabled={busy}
                                        className="shrink-0 flex-none px-2 data-[state=active]:after:bg-primary"
                                    >
                                        {key === 'check' && p?.canInitialize && !integrationIssue && (
                                            <CheckCircle2 className="text-success" />
                                        )}
                                        {t(key)}
                                    </TabsTrigger>
                                ))}
                            </TabsList>
                        </TabsHeader>
                        <TabsContent value={active} key={active} className="min-h-0 overflow-y-auto px-5 py-5 sm:px-7">
                            <fieldset disabled={busy} className="min-w-0 space-y-5">
                                <div className="flex items-center justify-between gap-3">
                                    <h3 className="flex items-center gap-2 text-lg font-semibold">
                                        <Icon className="size-5" />
                                        {t(active)}
                                    </h3>
                                    <Button size="icon-sm" variant="ghost" aria-label={t('reload')} onClick={reload}>
                                        <RefreshCw className={loading ? 'animate-spin' : ''} />
                                    </Button>
                                </div>
                                {active === 'check' && (
                                    <>
                                        {scopes.length > 1 && (
                                            <Choice
                                                id="installationScope"
                                                label={t('scope')}
                                                options={scopes.map((id) => ({ id, label: t(id) }))}
                                                value={scope}
                                                update={switchScope}
                                                placeholder={t('select')}
                                            />
                                        )}
                                        {config.presentation?.initializationSummary && (
                                            <p>{text(config.presentation.initializationSummary)}</p>
                                        )}
                                        {!!config.presentation?.initializationSteps?.length && (
                                            <ol className="ml-5 list-decimal space-y-1 text-muted-foreground">
                                                {config.presentation.initializationSteps.map((s, i) => (
                                                    <li key={i}>{text(s)}</li>
                                                ))}
                                            </ol>
                                        )}
                                        {ready || (p?.canInitialize && !integrationIssue) ? (
                                            <Done>{t(ready ? 'ready' : 'passed')}</Done>
                                        ) : (
                                            <p className="text-warning">
                                                {t(
                                                    blocked
                                                        ? 'denied'
                                                        : needsModel
                                                          ? 'missing'
                                                          : (integrationIssue ?? 'chooseTools')
                                                )}
                                            </p>
                                        )}
                                        {status?.errorMessage && (
                                            <p className="text-destructive">{status.errorMessage}</p>
                                        )}
                                        <div className="divide-y rounded-xl border px-4">
                                            {detail.composition.map((entry) => (
                                                <div key={entry.key} className="flex items-center gap-2 py-3">
                                                    <Boxes className="size-4 text-muted-foreground" />
                                                    {text(entry.title)}
                                                </div>
                                            ))}
                                        </div>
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
                                {active === 'roles' &&
                                    assigned.map((member) => {
                                        const assignedRole = roles[member.key]
                                        const options = detail.roleChoices?.[member.key]
                                        return assignedRole && options ? (
                                            <div className="space-y-3" key={member.key}>
                                                <Choice
                                                    id={member.key}
                                                    label={text(member.title)}
                                                    placeholder={t('unavailableRole')}
                                                    options={[
                                                        { id: 'none', label: t('noRole') },
                                                        ...options.map((o) => ({ id: o.key, label: text(o.title) }))
                                                    ]}
                                                    value={assignedRole.roleKey ?? 'none'}
                                                    update={(id) => {
                                                        const roleKey = id === 'none' ? null : id
                                                        if (roleKey === assignedRole.roleKey) return
                                                        const saved =
                                                            roleKey === detail.roleAssignments?.[member.key]?.roleKey
                                                                ? sharing?.rows[member.key]
                                                                : undefined
                                                        setRecipients({
                                                            ...recipients,
                                                            [member.key]: saved ?? { users: [], groups: [] }
                                                        })
                                                        setRoles({
                                                            ...roles,
                                                            [member.key]: { ...assignedRole, roleKey }
                                                        })
                                                    }}
                                                />
                                                {assignedRole.roleKey && sharing?.canManage && (
                                                    <div className="grid gap-3 sm:grid-cols-2">
                                                        {(['users', 'groups'] as const).map((target) => {
                                                            if (target === 'groups' && !sharing.canUseGroups)
                                                                return null
                                                            const selected = recipients[member.key] ?? {
                                                                users: [],
                                                                groups: []
                                                            }
                                                            return (
                                                                <Recipients
                                                                    key={target}
                                                                    input={input}
                                                                    target={target}
                                                                    labels={labels}
                                                                    selected={selected[target]}
                                                                    update={(items) =>
                                                                        setRecipients({
                                                                            ...recipients,
                                                                            [member.key]: {
                                                                                ...selected,
                                                                                [target]: items
                                                                            }
                                                                        })
                                                                    }
                                                                />
                                                            )
                                                        })}
                                                    </div>
                                                )}
                                            </div>
                                        ) : (
                                            <div key={member.key} className="flex items-center gap-2">
                                                <Users className="size-4" />
                                                {text(member.title)}
                                            </div>
                                        )
                                    })}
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
                                {active === 'notice' && notice && (
                                    <NotificationsPage form={notice} update={setNotice} labels={labels} />
                                )}
                                {((active === 'org' && !form) || (active === 'notice' && !notice)) && (
                                    <p>{t('denied')}</p>
                                )}
                            </fieldset>
                        </TabsContent>
                    </Tabs>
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
                {error && (
                    <div className="px-6 py-3">
                        <Feedback labels={labels} error={t(error)} retry={reload} />
                    </div>
                )}
                <footer className="mt-auto flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-4 sm:px-7">
                    {status?.canDiscardConfiguration && (
                        <Button variant="destructive" size="sm" disabled={busy} onClick={() => setDiscard(true)}>
                            {t('discard')}
                        </Button>
                    )}
                    {previous && showForm && (
                        <Button
                            className="mr-auto"
                            variant="outline"
                            disabled={busy}
                            onClick={() => stepChange(previous)}
                        >
                            <ArrowLeft />
                            {t('back')}
                        </Button>
                    )}
                    {(!previous || !showForm) && (
                        <Button variant="ghost" disabled={pending} onClick={finish}>
                            {t('close')}
                        </Button>
                    )}
                    {pending && <LoaderCircle role="status" className="size-4 animate-spin" />}
                    {restart && canRestart && (
                        <Button
                            disabled={busy}
                            onClick={() => void command('restart').catch(() => setError('failAction'))}
                        >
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
                            <Button disabled={busy} onClick={reload}>
                                {t('reload')}
                            </Button>
                        )
                    ) : (
                        <>
                            {saved && <Done>{t('saved')}</Done>}
                            {savePage && (
                                <Button disabled={!!suspended || !editablePage} onClick={submit}>
                                    {t('save')}
                                </Button>
                            )}
                            {!end && (
                                <Button
                                    disabled={busy}
                                    variant={savePage ? 'outline' : 'default'}
                                    onClick={() => stepChange(pages[step + 1])}
                                >
                                    {t('next')}
                                    <ArrowRight />
                                </Button>
                            )}
                            {end && !ready && !settingsEdit && (
                                <>
                                    <span className="text-xs text-muted-foreground">
                                        {!valid && t(blocked ? 'denied' : (integrationIssue ?? 'required'))}
                                    </span>
                                    <Button disabled={!!suspended || !valid} onClick={submit}>
                                        {t('initialize')}
                                    </Button>
                                </>
                            )}
                            {end && previous && ready && !savePage && <Button onClick={finish}>{t('close')}</Button>}
                        </>
                    )}
                </footer>
            </DialogContent>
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
        </Dialog>
    )
}
