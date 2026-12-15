import { pipelinePermissions } from '../permissions'
import { texts } from '../i18n'
import { avatarEmoji } from '../assignee'
import { useId, useRef, useState } from 'react'
import { createSecureUuid } from '@xpert-ai/plugin-sdk/browser'
import { Bot, Server, UserRound, Terminal, CircleAlert, CheckCircle2, Settings2 } from '@/icons/hugeicons'
import {
    Button,
    Label,
    Textarea,
    Checkbox,
    Select,
    SelectTrigger,
    SelectValue,
    SelectContent,
    SelectItem,
    cn
} from '@xpert-ai/shadcn-ui'
import type { ProjectPipelineParticipant, ProjectPipelineBusinessResult } from '@xpert-ai/contracts'
import { z } from 'zod'
import { request } from '../bridge'
import type { PipelineGraph, PipelineNode } from './bridge'
import { participantTexts } from './participant-i18n'

export function laneParticipants(graph: PipelineGraph, laneKey: string) {
    const role = graph.definition.lanes.find((lane) => lane.key === laneKey)?.roleKey
    return graph.responsibilities?.participants.filter((item) => item.roleKey === role) ?? []
}
export function compactLaneParticipants(graph: PipelineGraph, laneKey: string) {
    const groups = new Map<string, ProjectPipelineParticipant>()
    for (const item of laneParticipants(graph, laneKey).filter((item) => item.nodeKeys.length)) {
        const key = JSON.stringify([item.kind, item.source, item.state, item.participants, item.issues])
        const previous = groups.get(key)
        groups.set(key, previous ? { ...previous, nodeKeys: [...previous.nodeKeys, ...item.nodeKeys] } : item)
    }
    return [...groups.values()]
}
export function nodeParticipant(graph: PipelineGraph, node: PipelineNode) {
    return graph.responsibilities?.participants.find((item) => item.nodeKeys.includes(node.projection.nodeKey))
}
export function nodeBusinessResult(graph: PipelineGraph, node: PipelineNode) {
    return graph.responsibilities?.results.find((item) => item.nodeKey === node.projection.nodeKey)
}
export function participantNeedsAttention(graph: PipelineGraph, item: ProjectPipelineParticipant) {
    return (
        !graph.historical &&
        item.requiredAt !== 'optional' &&
        ['missing', 'invalid', 'unknown'].includes(item.state) &&
        graph.nodes.some(
            (node) =>
                item.nodeKeys.includes(node.projection.nodeKey) &&
                node.projection.state.freshness === 'current' &&
                node.projection.state.applicability !== 'excluded' &&
                ['pending', 'active'].includes(node.projection.state.lifecycle)
        )
    )
}
export function participantBlocked(graph: PipelineGraph, item: ProjectPipelineParticipant, target?: PipelineNode) {
    return (
        participantNeedsAttention(graph, item) &&
        graph.nodes.some(
            (node) =>
                (!target || target.id === node.id) &&
                item.nodeKeys.includes(node.projection.nodeKey) &&
                node.projection.state.freshness === 'current' &&
                node.projection.state.applicability === 'selected' &&
                node.projection.state.lifecycle === 'active'
        )
    )
}
const icons = { assistant: Bot, service: Server, human: UserRound, runtime_binding: Terminal }
export function ParticipantSummary({
    item,
    locale,
    compact = false,
    showMetadata = true
}: {
    item: ProjectPipelineParticipant
    locale: string
    compact?: boolean
    showMetadata?: boolean
}) {
    const t = participantTexts(locale),
        Icon = icons[item.kind]
    return (
        <div className="min-w-0 space-y-1 text-sm">
            {showMetadata ? (
                <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                    <Icon className="size-3.5" aria-hidden />
                    {t[item.kind]}
                </span>
            ) : (
                <span className="sr-only">{t[item.kind]}</span>
            )}
            <div className="space-y-1">
                {item.participants.length ? (
                    item.participants.map((person) => (
                        <div key={person.id} className="flex min-w-0 items-center gap-2">
                            <ParticipantAvatar person={person} kind={item.kind} />
                            <span className="break-words font-medium">{person.name}</span>
                        </div>
                    ))
                ) : (
                    <p>{t.empty}</p>
                )}
            </div>
            {!compact && showMetadata && (
                <p className="text-xs text-muted-foreground">
                    {t.source}：{item.sourceLabel ?? t[item.source]}
                    {item.participants.length > 1 &&
                        ` · ${t.candidates} ${item.participants.filter((p) => p.available).length}/${item.participants.length}`}
                </p>
            )}
            <p
                className={cn(
                    'flex items-center gap-1 text-xs',
                    item.state === 'ready'
                        ? 'text-success'
                        : ['missing', 'invalid'].includes(item.state)
                          ? 'text-warning'
                          : 'text-muted-foreground'
                )}
            >
                {item.state === 'ready' ? (
                    <CheckCircle2 className="size-3 shrink-0" aria-hidden />
                ) : (
                    <CircleAlert className="size-3 shrink-0" aria-hidden />
                )}
                {t[item.state]}
            </p>
            {!compact &&
                item.issues.map((issue, index) => (
                    <p key={index} className="break-words text-xs text-warning">
                        {issue}
                    </p>
                ))}
        </div>
    )
}

function ParticipantAvatar({
    person,
    kind
}: {
    person: ProjectPipelineParticipant['participants'][number]
    kind: ProjectPipelineParticipant['kind']
}) {
    const [failed, setFailed] = useState<string>()
    const Icon = icons[kind],
        avatar = person.avatar,
        emoji = avatarEmoji(avatar?.emoji?.unified)
    return (
        <span
            className={cn(
                'flex size-7 shrink-0 items-center justify-center overflow-hidden bg-muted',
                kind === 'human' ? 'rounded-full' : 'rounded-md'
            )}
            aria-hidden
            style={{ backgroundColor: avatar?.background }}
        >
            {avatar?.url && failed !== avatar.url ? (
                <img src={avatar.url} alt="" className="size-full object-cover" onError={() => setFailed(avatar.url)} />
            ) : (
                emoji || <Icon className="size-4" />
            )}
        </span>
    )
}

export function BusinessResult({ result, locale }: { result: ProjectPipelineBusinessResult; locale: string }) {
    const t = participantTexts(locale)
    return (
        <div className="space-y-1 text-sm">
            <p
                className={cn(
                    'font-medium',
                    result.status === 'negative'
                        ? 'text-destructive'
                        : result.status === 'positive'
                          ? 'text-success'
                          : 'text-muted-foreground'
                )}
            >
                {result.label}
            </p>
            {result.description && <p className="text-xs text-muted-foreground">{result.description}</p>}
            {result.actor && (
                <p className="text-xs">
                    {t.actual}：{result.actor.name}
                </p>
            )}
            {result.at && (
                <time className="text-xs text-muted-foreground" dateTime={result.at}>
                    {new Date(result.at).toLocaleString(locale.replace('_', '-'))}
                </time>
            )}
        </div>
    )
}

export function ParticipantConfiguration({
    graph,
    items,
    locale,
    reload
}: {
    graph: PipelineGraph
    items: ProjectPipelineParticipant[]
    locale: string
    reload: () => Promise<void>
}) {
    const t = participantTexts(locale)
    const fieldId = useId()
    const [editing, setEditing] = useState<ProjectPipelineParticipant | null>(null)
    const [scope, setScope] = useState<{ instanceId: string; roundId: string }>()
    const [mode, setMode] = useState<'inherit' | 'explicit'>('inherit'),
        [ids, setIds] = useState<string[]>([])
    const [reason, setReason] = useState(''),
        [error, setError] = useState(''),
        [saved, setSaved] = useState(false),
        [refreshFailed, setRefreshFailed] = useState(false),
        [busy, setBusy] = useState(false)
    const inFlight = useRef(false)
    const retry = useRef<{ body: string; id: string } | null>(null)
    const canManage = pipelinePermissions(graph).can('pipeline.participants')
    const form = editing?.configuration
    const currentForm = items.find((item) => item.key === editing?.key)?.configuration
    const stale =
        !!editing &&
        (graph.historical ||
            !canManage ||
            !currentForm?.canEdit ||
            currentForm.revision !== form?.revision ||
            scope?.instanceId !== graph.instance.id ||
            scope?.roundId !== graph.roundId)
    const edit = (item: ProjectPipelineParticipant) => {
        if (!item.configuration?.canEdit || !canManage || graph.historical || inFlight.current) return
        setEditing(item)
        setScope({ instanceId: graph.instance.id, roundId: graph.roundId })
        setMode(item.configuration.mode)
        setIds(item.configuration.selectedIds)
        setReason('')
        setError('')
        setSaved(false)
        setRefreshFailed(false)
        retry.current = null
    }
    const refresh = async () => {
        try {
            await reload()
            setRefreshFailed(false)
        } catch {
            setRefreshFailed(true)
        }
    }
    const save = async () => {
        if (!editing || !form || !scope || stale || inFlight.current) return
        if (
            !reason.trim() ||
            (mode === 'explicit' &&
                (ids.length > 20 ||
                    (!form.multiple && ids.length !== 1) ||
                    ids.some((id) => !form.choices.some((p) => p.id === id && p.available))))
        ) {
            setError(t.invalidForm)
            return
        }
        const input = {
            ...scope,
            key: editing.key,
            expectedRevision: form.revision,
            mode,
            userIds: mode === 'inherit' ? [] : ids,
            reason: reason.trim()
        }
        const body = JSON.stringify(input)
        if (retry.current?.body !== body) retry.current = { body, id: createSecureUuid() }
        inFlight.current = true
        setBusy(true)
        setError('')
        try {
            z.object({ success: z.literal(true), data: z.object({ accepted: z.literal(true) }) }).parse(
                await request('executeAction', {
                    actionKey: 'pipeline-participant-configure',
                    input: { ...input, requestId: retry.current.id }
                })
            )
            setEditing(null)
            setSaved(true)
            await refresh()
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
        } finally {
            inFlight.current = false
            setBusy(false)
        }
    }
    return (
        <section className="space-y-4" aria-label={t.title}>
            {items.map((item) => (
                <div key={item.key} className="space-y-2 border-b pb-4 last:border-0">
                    <h4 className="text-sm font-medium">{item.label ?? t[item.kind]}</h4>
                    <ParticipantSummary item={item} locale={locale} />
                    {item.configuration && (
                        <>
                            <p className="text-xs text-muted-foreground">
                                {item.configuration.description ??
                                    (item.configuration.scope === 'domain' ? t.domainScope : t.current_round)}
                            </p>
                            <Button
                                variant="outline"
                                size="sm"
                                onClick={() => edit(item)}
                                title={!canManage ? texts(locale).readOnlyHint : undefined}
                                className="disabled:pointer-events-auto disabled:cursor-not-allowed"
                                disabled={busy || !item.configuration.canEdit || !canManage || graph.historical}
                            >
                                <Settings2 className="size-4" aria-hidden />
                                {item.configuration.multiple ? t.management : t.configure}
                            </Button>
                            {(!item.configuration.canEdit || !canManage || graph.historical) && (
                                <p className="text-xs text-muted-foreground">
                                    {canManage ? t.completed : t.noPermission}
                                </p>
                            )}
                        </>
                    )}
                </div>
            ))}
            {editing && form && (
                <form
                    className="space-y-3"
                    aria-busy={busy}
                    onSubmit={(event) => {
                        event.preventDefault()
                        void save()
                    }}
                >
                    <h4 className="text-sm font-medium">{editing.label ?? t[editing.kind]}</h4>
                    <p className="text-xs text-warning">
                        {form.description ?? (form.scope === 'domain' ? t.domainScope : t.current_round)}
                    </p>
                    {!form.multiple && (
                        <>
                            <Label htmlFor={`${fieldId}-source`}>{t.source}</Label>
                            <Select
                                value={mode}
                                disabled={busy || stale}
                                onValueChange={(value: 'inherit' | 'explicit') => {
                                    setMode(value)
                                    setIds([])
                                }}
                            >
                                <SelectTrigger id={`${fieldId}-source`} aria-label={t.source}>
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="inherit">{form.inheritLabel ?? t.inherit}</SelectItem>
                                    <SelectItem value="explicit">{t.explicit}</SelectItem>
                                </SelectContent>
                            </Select>
                        </>
                    )}
                    {mode === 'explicit' &&
                        (form.multiple ? (
                            <div className="space-y-2">
                                {form.choices.map((person) => (
                                    <label key={person.id} className="flex items-start gap-2 text-sm">
                                        <Checkbox
                                            checked={ids.includes(person.id)}
                                            disabled={(!person.available && !ids.includes(person.id)) || busy || stale}
                                            onCheckedChange={(value) =>
                                                setIds((current) =>
                                                    value
                                                        ? [...current, person.id]
                                                        : current.filter((id) => id !== person.id)
                                                )
                                            }
                                        />
                                        <span>
                                            {person.name}
                                            {!person.available && (
                                                <span className="block text-xs text-warning">{person.reason}</span>
                                            )}
                                        </span>
                                    </label>
                                ))}
                            </div>
                        ) : (
                            <Select
                                value={ids[0] ?? ''}
                                disabled={busy || stale}
                                onValueChange={(value) => setIds([value])}
                            >
                                <SelectTrigger aria-label={t.choose}>
                                    <SelectValue placeholder={t.choose} />
                                </SelectTrigger>
                                <SelectContent>
                                    {form.choices.map((person) => (
                                        <SelectItem key={person.id} value={person.id} disabled={!person.available}>
                                            {person.name}
                                            {person.reason && ` · ${person.reason}`}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        ))}
                    {mode === 'explicit' && !form.choices.some((person) => person.available) && (
                        <p className="text-xs text-warning">{t.noChoices}</p>
                    )}
                    <p className="text-xs text-muted-foreground">{t.notGrant}</p>
                    <Label htmlFor={`${fieldId}-reason`}>{t.reason}</Label>
                    <Textarea
                        id={`${fieldId}-reason`}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        placeholder={t.reasonPlaceholder}
                        maxLength={1000}
                        disabled={busy || stale}
                    />
                    {stale && (
                        <p role="alert" className="text-sm text-warning">
                            {t.stale}
                        </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" disabled={busy || stale}>
                            {busy ? t.saving : t.save}
                        </Button>
                        <Button type="button" variant="outline" disabled={busy} onClick={() => setEditing(null)}>
                            {t.cancel}
                        </Button>
                    </div>
                </form>
            )}
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            )}
            {saved && (
                <p role="status" className="text-sm text-success">
                    {t.saved}
                </p>
            )}
            {refreshFailed && (
                <div className="space-y-2">
                    <p role="alert" className="text-sm text-warning">
                        {t.refreshFailed}
                    </p>
                    <Button variant="outline" disabled={busy} onClick={() => void refresh()}>
                        {t.reload}
                    </Button>
                </div>
            )}
        </section>
    )
}
