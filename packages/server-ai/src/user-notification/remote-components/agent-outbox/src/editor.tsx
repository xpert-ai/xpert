import { useEffect, useState } from 'react'
import { z } from 'zod/v3'
import { ArrowLeft, Check, Plus, Search, Users, X } from '@/icons/hugeicons'
import {
    Button,
    Checkbox,
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
    Input,
    Label,
    RadioGroup,
    RadioGroupItem,
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue
} from '@xpert-ai/shadcn-ui'
import {
    directoryEntry,
    isProjectTarget,
    projectRole,
    ruleScope,
    ruleSchema,
    typeKey,
    type DirectoryEntry,
    type OutboxRule,
    type Destination,
    type OutboxAction
} from '../../../agent-outbox/rules.schema'
import { act, data, OutboxVersionConflict, preview, projects, revision, type Channels, type Entry } from './model'
import { useCopy } from './i18n'

const initial: OutboxRule = {
    name: '',
    description: '',
    notice: '',
    scope: 'organization',
    content: 'notice',
    triggers: [],
    recipients: [],
    perHour: 10,
    maxRecipients: 50
}
type Picker = 'triggers' | 'recipients'
type Props = { item?: Entry; channels: Channels; close: (message?: string) => void; duplicate: boolean }
const identity = (d: Destination) =>
    'id' in d ? d.kind + '-' + d.id : d.kind === 'project_role' ? d.kind + '-' + d.role : d.kind
const projectChoices: Destination[] = [
    { kind: 'project_members' },
    ...projectRole.options.map((role) => ({ kind: 'project_role' as const, role }))
]

export function RuleEditor({ item, close, channels, duplicate }: Props) {
    const { t, date, status, channel, scopeName } = useCopy()
    const saved = duplicate ? undefined : item
    const [key, setKey] = useState(saved?.key ?? '')
    const [rule, setRule] = useState<OutboxRule>(
        duplicate && item ? { ...item.rule, triggers: [], recipients: [] } : (item?.rule ?? initial)
    )
    const [lookup, setLookup] = useState<DirectoryEntry[]>(item?.choices ?? [])
    const [picker, setPicker] = useState<Picker>()
    const [term, setTerm] = useState('')
    const [results, setResults] = useState<DirectoryEntry[]>()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState('')
    const [confirm, setConfirm] = useState<OutboxAction>()
    const [check, setCheck] = useState<z.infer<typeof preview>>()
    const [history, setHistory] = useState<z.infer<typeof revision>[]>()
    const [samples, setSamples] = useState<z.infer<typeof projects>['items'] | null>()
    const [previewProjectId, setPreviewProjectId] = useState('')
    const [reloadProjects, setReloadProjects] = useState(0)
    const dynamic = rule.triggers.some(isProjectTarget) || rule.recipients.some((r) => isProjectTarget(r.target))
    const locked = saved?.state === 'archived'
    const disabled = busy || locked
    const dirty = JSON.stringify(saved?.rule) !== JSON.stringify(rule)
    const patch = (value: Partial<OutboxRule>) => {
        setRule({ ...rule, ...value })
        setCheck(undefined)
        setError('')
    }
    const reset = () => {
        setCheck(undefined)
        setConfirm(undefined)
    }
    const category = (kind: DirectoryEntry['kind']) =>
        ({
            user: t('outbox.user'),
            group: t('outbox.group'),
            role: t('outbox.platform_role')
        })[kind]
    const name = (target: Destination) => {
        if (target.kind === 'self') return t('outbox.current_user')
        if (target.kind === 'project_members') return t('outbox.everyone_in_this_project')
        if (target.kind === 'project_role')
            return {
                owner: t('outbox.project_owner'),
                manager: t('outbox.project_managers'),
                editor: t('outbox.project_editors'),
                member: t('outbox.project_members_member_role')
            }[target.role]
        const label = lookup.find((r) => identity(r) === identity(target))?.name
        return (label ?? t('outbox.unresolved_prefix') + target.id.slice(0, 8)) + ' · ' + category(target.kind)
    }
    useEffect(() => {
        if (rule.scope !== 'project' || locked) return
        let active = true
        setSamples(undefined)
        void data(projects, 'projects')
            .then((r) => {
                if (active) setSamples(r.items)
            })
            .catch(() => {
                if (active) setSamples(null)
            })
        return () => {
            active = false
        }
    }, [rule.scope, locked, reloadProjects])
    useEffect(() => {
        if (!picker) return
        let active = true
        setResults(undefined)
        const timer = setTimeout(
            () =>
                void data(z.object({ items: z.array(directoryEntry) }), 'directory', { search: term })
                    .then((r) => {
                        if (active) setResults(r.items)
                    })
                    .catch(() => {
                        if (active) setError(t('outbox.directory_unavailable_reopen_the_picker'))
                    }),
            180
        )
        return () => {
            active = false
            clearTimeout(timer)
        }
    }, [picker, term])
    function toggle(raw: Destination) {
        const target: Destination = 'id' in raw ? { kind: raw.kind, id: raw.id } : raw
        const id = identity(target)
        if ('id' in target && !lookup.some((o) => identity(o) === id)) {
            const choice = results?.find((o) => identity(o) === id)
            if (choice) setLookup((prev) => [...prev, choice])
        }
        if (picker === 'triggers' && target.kind !== 'self') {
            const filtered = rule.triggers.filter((o) => identity(o) !== id)
            patch({ triggers: filtered.length === rule.triggers.length ? [...filtered, target] : filtered })
        } else {
            const filtered = rule.recipients.filter((o) => identity(o.target) !== id)
            patch({
                recipients:
                    filtered.length === rule.recipients.length ? [...filtered, { target, channels: null }] : filtered
            })
        }
    }
    function choose(which: Picker) {
        const options = which === 'triggers' ? rule.triggers : rule.recipients.map((r) => r.target)
        const local: Destination[] = []
        if (which === 'recipients') local.push({ kind: 'self' })
        if (rule.scope === 'project') local.push(...projectChoices)
        const matches = local.filter((o) => name(o).toLowerCase().includes(term.trim().toLowerCase()))
        return (
            <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-medium">
                        {which === 'triggers' ? t('outbox.allowed_senders') : t('outbox.recipients')}
                    </h3>
                    <Button
                        size="sm"
                        variant="outline"
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                            setTerm('')
                            setPicker(picker === which ? undefined : which)
                        }}
                    >
                        {picker === which ? <Check /> : <Plus />}
                        {picker === which
                            ? t('outbox.done')
                            : which === 'triggers'
                              ? t('outbox.add_sender')
                              : t('outbox.add_recipient')}
                    </Button>
                </div>
                {picker === which && (
                    <div className="space-y-2 rounded-md border bg-muted/25 p-2">
                        <div className="flex items-center gap-2">
                            <Search className="size-4 text-muted-foreground" />
                            <Input
                                autoFocus
                                disabled={disabled}
                                aria-label={t('outbox.find_members_groups_or_roles')}
                                placeholder={t('outbox.find_members_groups_or_roles')}
                                value={term}
                                onChange={(e) => setTerm(e.target.value)}
                            />
                        </div>
                        <div className="max-h-48 overflow-y-auto">
                            {!results && <p role="status">{t('outbox.loading')}</p>}
                            {!matches.length && results?.length === 0 && <p>{t('outbox.no_matches')}</p>}
                            {[...matches, ...(results ?? [])].map((target) => (
                                <Button
                                    type="button"
                                    variant={
                                        options.some((o) => identity(o) === identity(target)) ? 'secondary' : 'ghost'
                                    }
                                    disabled={disabled}
                                    key={identity(target)}
                                    aria-pressed={options.some((o) => identity(o) === identity(target))}
                                    className="h-auto min-h-9 w-full justify-start gap-2 whitespace-normal rounded-md px-2 py-2 text-left"
                                    onClick={() => toggle(target)}
                                >
                                    <span className="min-w-0 flex-1 break-words">
                                        {'name' in target ? target.name : name(target)}
                                    </span>
                                    {target.kind === 'group' && <Users className="size-4" />}
                                    {'id' in target && (
                                        <small className="shrink-0 text-muted-foreground">
                                            {category(target.kind)} · {target.id.slice(0, 8)}
                                        </small>
                                    )}
                                    {options.some((o) => identity(o) === identity(target)) && (
                                        <Check className="size-4" />
                                    )}
                                </Button>
                            ))}
                        </div>
                    </div>
                )}
                {!options.length && (
                    <p className="text-sm text-muted-foreground">
                        {which === 'triggers'
                            ? t('outbox.choose_who_may_trigger_this_notification')
                            : t('outbox.add_members_groups_roles_or_the_current_user')}
                    </p>
                )}
                {options.map((target, i) => (
                    <div className="border-b py-2" key={identity(target)}>
                        <div className="flex items-center justify-between gap-2">
                            <span className="break-all">{name(target)}</span>
                            <Button
                                size="icon"
                                variant="ghost"
                                type="button"
                                disabled={disabled}
                                aria-label={t('outbox.remove_prefix') + name(target)}
                                onClick={() => {
                                    if (which === 'triggers')
                                        patch({ triggers: rule.triggers.filter((_, index) => index !== i) })
                                    else patch({ recipients: rule.recipients.filter((_, index) => index !== i) })
                                }}
                            >
                                <X />
                            </Button>
                        </div>
                        {which === 'recipients' && (
                            <div className="flex flex-wrap gap-2 text-xs">
                                {[
                                    '*',
                                    'in_app',
                                    ...new Set(
                                        [
                                            ...channels.map((c) => c.channel),
                                            ...(rule.recipients[i].channels ?? [])
                                        ].filter((c) => c !== 'in_app')
                                    )
                                ].map((c) => {
                                    const chosen = rule.recipients[i].channels
                                    const selected = c === '*' ? chosen === null : !!chosen?.includes(c)
                                    const off =
                                        c !== '*' &&
                                        c !== 'in_app' &&
                                        !channels.some((x) => x.channel === c && x.available)
                                    return (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={selected ? 'secondary' : 'outline'}
                                            key={c}
                                            disabled={disabled || (off && !selected)}
                                            aria-pressed={selected}
                                            onClick={() => {
                                                const next =
                                                    c === '*'
                                                        ? null
                                                        : selected
                                                          ? chosen?.filter((k) => k !== c)
                                                          : [...(chosen ?? []), c]
                                                patch({
                                                    recipients: rule.recipients.map((r, index) =>
                                                        index === i
                                                            ? { target, channels: next?.length ? next : null }
                                                            : r
                                                    )
                                                })
                                            }}
                                        >
                                            {c === '*' ? t('outbox.personal_preferences') : channel(channels, c)}
                                            {off ? t('outbox.suffix_unavailable') : ''}
                                        </Button>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                ))}
            </div>
        )
    }
    async function execute(action: OutboxAction) {
        if (busy) return
        setBusy(true)
        setError('')
        try {
            if (!typeKey.safeParse(key).success) {
                setError(
                    t(
                        'outbox.use_a_lowercase_initial_and_at_most_48_lowercase_letters_digits_or_underscores_the_key_self_is_reserved'
                    )
                )
                return
            }
            if (['save', 'preview', 'publish'].includes(action) && !ruleSchema.safeParse(rule).success) {
                setError(t('outbox.check_required_text_recipient_and_rate_limits'))
                return
            }
            if (action === 'preview' && (!rule.triggers.length || !rule.recipients.length)) {
                setError(t('outbox.add_both_senders_and_recipients_before_publishing'))
                return
            }
            const input = {
                key,
                version: saved?.version ?? 0,
                ...((action === 'preview' || action === 'publish') && rule.scope === 'project'
                    ? { previewProjectId }
                    : {}),
                ...(['save', 'preview', 'publish'].includes(action) ? { rule } : {})
            }
            const result = await act(action, input)
            if (action === 'preview') {
                setCheck(preview.parse(result))
                setConfirm('publish')
                return
            }
            close(action === 'test' ? t('outbox.test_queued_for_your_account_only') : status(action))
        } catch (error) {
            if (error instanceof OutboxVersionConflict) {
                reset()
                setError(
                    saved
                        ? t(
                              'outbox.version_conflict_this_type_has_changed_your_changes_were_not_applied_copy_your_edits_then_return_to_the_list_and_refresh_before_editing_again'
                          )
                        : t(
                              'outbox.this_type_key_is_already_in_use_choose_a_new_key_or_refresh_the_list_and_edit_the_existing_type'
                          )
                )
                return
            }
            setError(
                t(
                    'outbox.could_not_confirm_the_result_check_the_audience_permissions_and_version_refresh_before_trying_again'
                )
            )
        } finally {
            setBusy(false)
        }
    }
    const describeChannels = (row: OutboxRule['recipients'][number]) =>
        row.channels?.map((c) => channel(channels, c)).join(', ') ?? t('outbox.personal_preferences')
    const review = confirm === 'publish' && check
    return (
        <main className="mx-auto flex h-full max-w-5xl flex-col bg-muted/20 text-sm">
            <div className="sticky top-0 z-20 flex items-center gap-3 border-b bg-background/95 px-4 py-3 shadow-sm backdrop-blur sm:px-8">
                <Button
                    variant="ghost"
                    size="icon"
                    aria-label={t('outbox.back')}
                    onClick={() => (confirm ? reset() : close())}
                >
                    <ArrowLeft />
                </Button>
                <h2 className="min-w-0 flex-1 truncate text-base font-semibold">
                    {confirm ? t('outbox.review_changes') : (saved?.rule.name ?? t('outbox.new_notification_type'))}
                </h2>
                {saved && (
                    <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs text-muted-foreground">
                        v{saved.version} · {status(saved.state)}
                    </span>
                )}
            </div>
            <div className="flex-1 overflow-y-auto px-4 pb-8 sm:px-8">
                {confirm ? (
                    <div className="mx-auto max-w-3xl space-y-5 py-6">
                        <h3 className="break-all text-xl font-semibold tracking-tight">{rule.name}</h3>
                        {(confirm === 'disable' || confirm === 'archive') && (
                            <p>
                                {t('outbox.pending_deliveries_to_cancel')} · {saved?.pending ?? 0}
                            </p>
                        )}
                        {review ? (
                            <>
                                {review.projectName && (
                                    <div className="space-y-1 break-words">
                                        <p>
                                            {t('outbox.sample_project')} · {review.projectName}
                                        </p>
                                        <p>
                                            {t('outbox.project_matches')} {review.projectRecipients} ·{' '}
                                            {t('outbox.other_matches')} {review.fixedRecipients}
                                        </p>
                                    </div>
                                )}
                                <p>
                                    {t('outbox.expected_recipients')} <strong>{review.recipients}</strong> ·{' '}
                                    {t('outbox.pending_deliveries_to_cancel')} <strong>{review.pending}</strong>
                                </p>
                                {review.overlap > 0 && (
                                    <p>
                                        {t(
                                            'outbox.suffix_people_matched_multiple_rules_each_receives_at_most_one_copy_per_channel',
                                            { number: review.overlap }
                                        )}
                                    </p>
                                )}
                                <p>{t('outbox.recipients_and_channels_are_checked_again_at_send_time')}</p>
                                <div className="border-l-2 border-primary pl-4">
                                    <p className="text-muted-foreground">{t('outbox.safe_notice_preview')}</p>
                                    <p className="break-words py-2">{review.notice}</p>
                                </div>
                                <p>
                                    {t('outbox.senders')} · {rule.triggers.map(name).join(', ')}
                                </p>
                                <div className="space-y-2">
                                    <h4 className="font-medium">{t('outbox.recipients_and_channels')}</h4>
                                    {rule.recipients.map((r) => {
                                        const previous = review.previous?.recipients.find(
                                            (p) => identity(p.target) === identity(r.target)
                                        )
                                        return (
                                            <p className="break-words" key={identity(r.target)}>
                                                {!previous && <strong>{t('outbox.new_prefix')}</strong>}
                                                {name(r.target)} ·{' '}
                                                {previous && describeChannels(previous) !== describeChannels(r) && (
                                                    <span className="text-muted-foreground">
                                                        {describeChannels(previous)} →{' '}
                                                    </span>
                                                )}
                                                {describeChannels(r)}
                                            </p>
                                        )
                                    })}
                                    {review.previous?.recipients
                                        .filter(
                                            (r) =>
                                                !rule.recipients.some((n) => identity(n.target) === identity(r.target))
                                        )
                                        .map((r) => (
                                            <p className="break-words text-muted-foreground" key={identity(r.target)}>
                                                {t('outbox.remove_prefix_2')}
                                                {name(r.target)}
                                            </p>
                                        ))}
                                </div>
                                <p>
                                    {rule.content === 'authorized'
                                        ? t('outbox.recipients_with_source_access_may_see_generated_text')
                                        : t('outbox.other_members_receive_the_safe_notice_only')}
                                </p>
                                <p className="text-muted-foreground">
                                    {scopeName(rule.scope)} · {rule.maxRecipients}
                                    {t('outbox.suffix_recipients_per_send')} · {rule.perHour}
                                    {t('outbox.suffix_sends_per_hour')}
                                </p>
                            </>
                        ) : (
                            <p>
                                {confirm === 'archive'
                                    ? t(
                                          'outbox.archiving_retires_this_key_permanently_and_cancels_unstarted_deliveries'
                                      )
                                    : confirm === 'test'
                                      ? t(
                                            'outbox.send_one_sample_without_business_data_to_your_own_in_app_notifications'
                                        )
                                      : t('outbox.disabling_cancels_deliveries_that_have_not_started')}
                            </p>
                        )}
                    </div>
                ) : (
                    <>
                        <div aria-disabled={disabled} className="min-w-0 space-y-5">
                            <div className="grid gap-4 rounded-xl border bg-background p-5 shadow-sm sm:grid-cols-2">
                                <div className="space-y-1.5">
                                    <Label htmlFor="outbox-rule-name">{t('outbox.name')}</Label>
                                    <Input
                                        id="outbox-rule-name"
                                        maxLength={60}
                                        disabled={disabled}
                                        value={rule.name}
                                        onChange={(e) => patch({ name: e.target.value })}
                                        placeholder={t('outbox.enter_a_short_name_for_this_notification_type')}
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <Label htmlFor="outbox-rule-type-key">{t('outbox.type_key')}</Label>
                                    <Input
                                        id="outbox-rule-type-key"
                                        disabled={disabled || !!saved}
                                        maxLength={48}
                                        value={key}
                                        onChange={(e) => setKey(e.target.value)}
                                        placeholder={t('outbox.enter_a_stable_lowercase_identifier_for_this_type')}
                                    />
                                </div>
                                <div className="space-y-1.5 sm:col-span-2">
                                    <Label htmlFor="outbox-rule-description">
                                        {t('outbox.when_to_send_visible_to_the_assistant')}
                                    </Label>
                                    <Input
                                        id="outbox-rule-description"
                                        maxLength={240}
                                        disabled={disabled}
                                        value={rule.description}
                                        onChange={(e) => patch({ description: e.target.value })}
                                        placeholder={t(
                                            'outbox.describe_the_event_or_condition_that_should_trigger_this_notification'
                                        )}
                                    />
                                </div>
                                <p className="text-muted-foreground sm:col-span-2">
                                    {t('outbox.keep_names_account_details_and_secrets_out_of_the_model_description')}
                                </p>
                            </div>
                            <div className="space-y-4 rounded-xl border bg-background p-5 shadow-sm">
                                <h3 className="font-medium">{t('outbox.scope')}</h3>
                                <RadioGroup
                                    value={rule.scope}
                                    disabled={disabled}
                                    aria-label={t('outbox.scope')}
                                    className="flex flex-wrap gap-4"
                                    onValueChange={(value) => {
                                        const parsed = ruleScope.safeParse(value)
                                        if (!parsed.success || parsed.data === rule.scope) return
                                        patch({ scope: parsed.data })
                                        setPreviewProjectId('')
                                        setPicker(undefined)
                                    }}
                                >
                                    {ruleScope.options.map((scope) => (
                                        <div className="flex items-center gap-2" key={scope}>
                                            <RadioGroupItem
                                                id={`outbox-scope-${scope}`}
                                                value={scope}
                                                disabled={dynamic && scope !== 'project'}
                                            />
                                            <Label htmlFor={`outbox-scope-${scope}`}>{scopeName(scope)}</Label>
                                        </div>
                                    ))}
                                </RadioGroup>
                                <p className="text-sm text-muted-foreground">
                                    {rule.scope === 'project'
                                        ? t(
                                              'outbox.project_members_depend_on_the_run_named_users_groups_and_platform_roles_may_include_people_outside_the_project'
                                          )
                                        : t(
                                              'outbox.platform_roles_match_this_organization_only_choose_projects_only_to_use_project_members_and_roles'
                                          )}
                                </p>
                                {dynamic && (
                                    <p className="text-xs text-muted-foreground">
                                        {t('outbox.remove_project_selectors_before_changing_scope')}
                                    </p>
                                )}
                                {rule.scope === 'project' && !locked && (
                                    <div className="space-y-1.5">
                                        <Label htmlFor="outbox-preview-project">{t('outbox.preview_project')}</Label>
                                        <Select
                                            value={previewProjectId || undefined}
                                            disabled={disabled || !samples?.length}
                                            onValueChange={(value) => {
                                                setPreviewProjectId(value)
                                                setError('')
                                            }}
                                        >
                                            <SelectTrigger id="outbox-preview-project" className="w-full">
                                                <SelectValue
                                                    placeholder={
                                                        samples === undefined
                                                            ? t('outbox.loading')
                                                            : t('outbox.choose_a_sample_project')
                                                    }
                                                />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {samples?.map((p) => (
                                                    <SelectItem key={p.id} value={p.id}>
                                                        {p.name}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                        {samples && samples.length > 0 ? (
                                            <p className="text-xs text-muted-foreground">
                                                {t('outbox.used_only_for_preview_the_rule_is_not_tied_to_this_project')}
                                            </p>
                                        ) : (
                                            samples !== undefined && (
                                                <p role="status">
                                                    {samples === null
                                                        ? t('outbox.could_not_load_projects')
                                                        : t(
                                                              'outbox.no_accessible_project_uses_this_assistant_you_can_still_save_a_draft'
                                                          )}
                                                    <Button
                                                        type="button"
                                                        variant="link"
                                                        disabled={disabled}
                                                        onClick={() => setReloadProjects((n) => n + 1)}
                                                    >
                                                        {t('outbox.refresh')}
                                                    </Button>
                                                </p>
                                            )
                                        )}
                                    </div>
                                )}
                            </div>
                            <div className="rounded-xl border bg-background p-5 shadow-sm">{choose('triggers')}</div>
                            <div className="space-y-3 rounded-xl border bg-background p-5 shadow-sm">
                                {choose('recipients')}
                                <p className="text-muted-foreground">
                                    {t('outbox.channel_limits_always_respect_personal_opt_outs')}
                                </p>
                            </div>
                            <div className="space-y-4 rounded-xl border bg-background p-5 shadow-sm">
                                <div className="space-y-1.5">
                                    <Label htmlFor="outbox-safe-notice">{t('outbox.safe_notice')}</Label>
                                    <Input
                                        id="outbox-safe-notice"
                                        maxLength={140}
                                        disabled={disabled}
                                        value={rule.notice}
                                        onChange={(e) => patch({ notice: e.target.value })}
                                        placeholder={t(
                                            'outbox.enter_the_safe_message_recipients_should_see_without_source_access'
                                        )}
                                    />
                                </div>
                                <p className="text-muted-foreground">
                                    {t(
                                        'outbox.this_fixed_text_also_goes_to_recipients_without_access_to_the_original_conversation'
                                    )}
                                </p>
                                <Label className="flex items-center gap-2" htmlFor="outbox-authorized-content">
                                    <Checkbox
                                        id="outbox-authorized-content"
                                        disabled={disabled}
                                        checked={rule.content === 'authorized'}
                                        onCheckedChange={(v) =>
                                            patch({ content: v === true ? 'authorized' : 'notice' })
                                        }
                                    />
                                    {t('outbox.allow_members_with_source_access_to_read_generated_text')}
                                </Label>
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="outbox-max-recipients">
                                            {t('outbox.recipients_per_send_1_100')}
                                        </Label>
                                        <Input
                                            id="outbox-max-recipients"
                                            type="number"
                                            min={1}
                                            max={100}
                                            disabled={disabled}
                                            value={rule.maxRecipients || ''}
                                            onChange={(e) => patch({ maxRecipients: Number(e.target.value) })}
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="outbox-per-hour">{t('outbox.sends_per_hour_1_60')}</Label>
                                        <Input
                                            id="outbox-per-hour"
                                            type="number"
                                            min={1}
                                            max={60}
                                            disabled={disabled}
                                            value={rule.perHour || ''}
                                            onChange={(e) => patch({ perHour: Number(e.target.value) })}
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                        {saved && (
                            <div className="flex flex-wrap gap-2">
                                <Button
                                    variant="outline"
                                    onClick={() =>
                                        void data(z.object({ items: z.array(revision) }), 'history', { id: saved.id })
                                            .then((r) => setHistory(r.items))
                                            .catch(() => setError(t('outbox.history_unavailable')))
                                    }
                                >
                                    {t('outbox.revisions')}
                                </Button>
                                {saved.active && (
                                    <>
                                        <Button variant="outline" onClick={() => setConfirm('test')}>
                                            {t('outbox.test_on_myself')}
                                        </Button>
                                        <Button variant="outline" onClick={() => setConfirm('disable')}>
                                            {t('outbox.disable')}
                                        </Button>
                                    </>
                                )}
                                {!locked && (
                                    <Button variant="ghost" onClick={() => setConfirm('archive')}>
                                        {t('outbox.archive')}
                                    </Button>
                                )}
                            </div>
                        )}
                        {history?.map((h, i) => (
                            <Collapsible className="py-2" key={i}>
                                <CollapsibleTrigger asChild>
                                    <Button
                                        type="button"
                                        variant="ghost"
                                        className="h-auto w-full justify-start whitespace-normal px-0 text-left text-muted-foreground"
                                    >
                                        v{h.version} · {status(h.operation)} · {date(h.createdAt)} ·{' '}
                                        {h.actorId.slice(0, 8)}
                                    </Button>
                                </CollapsibleTrigger>
                                <CollapsibleContent>
                                    {h.snapshot && (
                                        <div className="space-y-2 break-words p-3">
                                            <p>
                                                {h.snapshot.name} · {scopeName(h.snapshot.scope)} ·{' '}
                                                {h.snapshot.description}
                                            </p>
                                            <p>
                                                {t('outbox.safe_notice')} · {h.snapshot.notice}
                                            </p>
                                            <p>
                                                {t('outbox.senders')} · {h.snapshot.triggers.map(name).join(', ')}
                                            </p>
                                            {h.snapshot.recipients.map((r) => (
                                                <p key={identity(r.target)}>
                                                    {name(r.target)} · {describeChannels(r)}
                                                </p>
                                            ))}
                                        </div>
                                    )}
                                </CollapsibleContent>
                            </Collapsible>
                        ))}
                    </>
                )}
            </div>
            {error && (
                <p
                    role="alert"
                    className="mx-4 mb-3 rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive sm:mx-8"
                >
                    {error}
                </p>
            )}
            <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-background/95 px-4 py-3 shadow-[0_-8px_20px_-16px] backdrop-blur sm:px-8">
                <Button variant="outline" disabled={busy} onClick={() => (confirm ? reset() : close())}>
                    {t('outbox.back')}
                </Button>
                {confirm ? (
                    <Button disabled={busy} onClick={() => void execute(confirm)}>
                        {confirm === 'publish' ? t('outbox.publish') : t('outbox.confirm')}
                    </Button>
                ) : (
                    !locked && (
                        <>
                            <Button variant="outline" disabled={!dirty || busy} onClick={() => void execute('save')}>
                                {t('outbox.save_draft')}
                            </Button>
                            <Button
                                disabled={
                                    busy ||
                                    dirty ||
                                    !saved ||
                                    saved.published === saved.version ||
                                    (rule.scope === 'project' && !previewProjectId)
                                }
                                onClick={() => void execute('preview')}
                            >
                                {t('outbox.preview_and_publish')}
                            </Button>
                        </>
                    )
                )}
            </footer>
        </main>
    )
}
