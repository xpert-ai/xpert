import React, { useMemo, useState } from 'react'
import { Button, Checkbox, Label } from '@xpert-ai/shadcn-ui'
import { Bot, UserRound, Wrench, SlidersHorizontal, ChevronDown, ChevronRight } from '@/icons/hugeicons'
import { CopyValue, JsonToggle, Json, type InspectorValues } from './checkpoint-state'
import { messageRows, messageSources } from './checkpoint-model'
import { ChoiceSelect } from './view-controls'

const icons = { system: SlidersHorizontal, human: UserRound, ai: Bot, tool: Wrench, other: SlidersHorizontal }

export function useMessageFilter() {
    const [path, source] = useState('messages')
    const [role, filter] = useState('all')
    const [changed, only] = useState(false)
    const [json, set] = useState(false)
    return useMemo(() => ({ path, source, role, filter, changed, only, json, set }), [path, role, changed, json])
}

export function Messages({
    values,
    before,
    l,
    prefs
}: InspectorValues & { prefs: ReturnType<typeof useMessageFilter> }) {
    const { path, source, role, filter, changed, only, json, set } = prefs
    const roles = l.cp.roleNames
    const [target, pin] = useState<number>()
    const sources = useMemo(() => messageSources(values), [values])
    const selected = sources.has(path) ? path : [...sources.keys()][0]
    const messages = sources.get(selected)
    const rows = useMemo(
        () => messageRows(messages ?? [], before ? (messageSources(before).get(selected) ?? []) : undefined),
        [messages, before, selected]
    )
    const visible = rows.filter((r) => (role === 'all' || r.message.role === role) && (!before || !changed || r.change))
    const choices = Object.entries(roles)
        .filter(([key]) => key === role || rows.some((r) => r.message.role === key))
        .map(([value, label]) => ({ value, label }))
    const jump = (index: number) => {
        filter('all')
        only(false)
        pin(index)
        requestAnimationFrame(() => document.getElementById('trace-msg-' + index)?.scrollIntoView({ block: 'start' }))
    }
    return (
        <>
            <div className="sticky top-0 z-10 mb-1 flex flex-wrap items-center gap-1 bg-card py-1 text-xs">
                <ChoiceSelect
                    label={l.cp.roles}
                    className="h-7 w-auto min-w-20 text-xs"
                    value={role}
                    choices={[{ value: 'all', label: l.cp.roles }, ...choices]}
                    onChange={filter}
                />
                {sources.size > 1 && (
                    <ChoiceSelect
                        label={l.cp.source}
                        className="h-7 min-w-0 max-w-[42%] truncate text-xs"
                        value={selected}
                        choices={[...sources].map(([value, items]) => ({ value, label: value + ' · ' + items.length }))}
                        onChange={source}
                    />
                )}
                <Label className="gap-1.5 whitespace-nowrap text-xs font-normal">
                    <Checkbox
                        checked={!!before && changed}
                        disabled={!before}
                        onCheckedChange={(v) => only(v === true)}
                    />
                    {l.cp.only}
                </Label>
                <span className="ml-auto text-muted-foreground" title={l.cp.history}>
                    {visible.length}/{rows.length}
                </span>
                <JsonToggle label={l.cp.messages} on={json} toggle={() => set(!json)} />
            </div>
            {!visible.length ? (
                <p className="py-2 text-xs text-muted-foreground">{l.cp.empty}</p>
            ) : json ? (
                <Json value={visible.map((r) => r.message)} />
            ) : (
                <div className="divide-y" data-testid="checkpoint-messages" title={l.cp.history}>
                    {visible.map(({ message: m, i, links, change }) => {
                        const Icon = icons[m.role]
                        const usage = m.usage_metadata
                        return (
                            <article
                                key={i + ':' + (m.id ?? '')}
                                id={'trace-msg-' + i}
                                className={'scroll-mt-12 py-2 text-xs ' + (target === i ? 'bg-primary/5' : '')}
                                data-role={m.role}
                            >
                                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                                    <span className="font-mono text-muted-foreground">
                                        #{String(i + 1).padStart(2, '0')}
                                    </span>
                                    <Icon className="size-3.5" />
                                    <strong>{roles[m.role]}</strong>
                                    {m.name && <span className="truncate">{m.name}</span>}
                                    {change && (
                                        <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-emerald-700 dark:text-emerald-400">
                                            {change === 'added' ? l.cp.added : l.cp.changed}
                                        </span>
                                    )}
                                    {links.map((index) => (
                                        <Button
                                            key={index}
                                            size="sm"
                                            variant="secondary"
                                            className="h-5 px-1.5 text-xs"
                                            title={l.cp.toMessage}
                                            onClick={() => jump(index)}
                                        >
                                            ↔ #{index + 1}
                                        </Button>
                                    ))}
                                    <span className="ml-auto tabular-nums text-muted-foreground">
                                        {usage?.total_tokens != null && usage.total_tokens + ' Tokens'}
                                    </span>
                                    <CopyValue label={l.cp.value} value={JSON.stringify(m, null, 2)} />
                                </div>
                                {m.content && <MessageText content={m.content} l={l} />}
                                {m.tool_calls?.map((tool, index) => (
                                    <details key={index} className="my-1 rounded-md border p-2">
                                        <summary className="cursor-pointer break-all font-medium">
                                            {l.cp.toolCall} · {tool.name}
                                        </summary>
                                        <p className="my-1 break-all font-mono text-muted-foreground">{tool.id}</p>
                                        <Json value={tool.args} />
                                    </details>
                                ))}
                                {(m.id || m.tool_call_id || usage) && (
                                    <details className="mt-1 break-all text-muted-foreground">
                                        <summary className="cursor-pointer truncate font-mono">
                                            {m.tool_call_id
                                                ? 'tool_call_id · ' + m.tool_call_id
                                                : 'ID · ' + (m.id ?? '—')}
                                        </summary>
                                        <Json
                                            value={{ id: m.id, tool_call_id: m.tool_call_id, usage_metadata: usage }}
                                        />
                                    </details>
                                )}
                            </article>
                        )
                    })}
                </div>
            )}
        </>
    )
}

function MessageText({ content, l }: { content: string; l: InspectorValues['l'] }) {
    const [open, set] = useState(false)
    const long = content.length > 280 || content.split('\n').length > 5
    return (
        <div className="pt-1">
            <p className="whitespace-pre-wrap break-words leading-5 [overflow-wrap:anywhere]">
                {long && !open ? content.split('\n').slice(0, 5).join('\n').slice(0, 280) + '…' : content}
            </p>
            {long && (
                <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-0 text-xs text-muted-foreground"
                    onClick={() => set(!open)}
                >
                    {open ? <ChevronDown /> : <ChevronRight />}
                    {open ? l.cp.collapse : l.cp.expand}
                </Button>
            )}
        </div>
    )
}
