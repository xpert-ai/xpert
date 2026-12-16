import React, { useMemo, useState } from 'react'
import { Button, Input } from '@xpert-ai/shadcn-ui'
import { Check, ChevronDown, ChevronRight, Code, Copy, ListTree } from '@/icons/hugeicons'
import { children, pathFor, same, stateChanges } from './checkpoint-model'
import type { TraceLabels } from './trace-labels'

type Labels = TraceLabels['cp']
export type InspectorValues = { values: Record<string, unknown>; before?: Record<string, unknown>; l: TraceLabels }

export function CopyValue({ label, value }: { label: string; value: string }) {
    const [ok, set] = useState(false)
    return (
        <Button
            variant="ghost"
            size="icon-sm"
            className="size-6 shrink-0"
            title={label}
            aria-label={label}
            onClick={async () => {
                try {
                    await navigator.clipboard.writeText(value)
                    set(true)
                    setTimeout(() => set(false), 1200)
                } catch {
                    set(false)
                }
            }}
        >
            {ok ? <Check /> : <Copy />}
        </Button>
    )
}

export function JsonToggle({ label, on, toggle }: { label: string; on: boolean; toggle: () => void }) {
    return (
        <Button
            variant={on ? 'secondary' : 'ghost'}
            size="sm"
            className="h-7 shrink-0 text-xs"
            aria-label={label + ' · JSON'}
            aria-pressed={on}
            onClick={toggle}
        >
            {on ? <ListTree /> : <Code />}
            {on ? label : 'JSON'}
        </Button>
    )
}

function matches(path: string, value: unknown, query: string): boolean {
    return (
        path.toLowerCase().includes(query) ||
        children(value).some(([k, child]) => matches(pathFor(path, k, Array.isArray(value)), child, query))
    )
}

function Field({
    label,
    path,
    value,
    previous,
    compare,
    query,
    l
}: {
    label: string
    path: string
    value: unknown
    previous: unknown
    compare: boolean
    query: string
    l: Labels
}) {
    const [expanded, set] = useState(false)
    const items = children(value)
    const old = new Map(children(previous))
    const open = expanded || !!query
    const changed = compare && !same(value, previous)
    const description = Array.isArray(value)
        ? 'Array(' + items.length + ')'
        : value && typeof value === 'object'
          ? 'Object {' + items.length + '}'
          : JSON.stringify(value)
    return (
        <>
            <div
                className="group flex min-h-7 min-w-0 items-start gap-1.5 rounded px-1 text-xs hover:bg-muted/60"
                data-state-field={path}
            >
                <button
                    className="flex min-h-7 min-w-0 flex-1 items-start gap-1 py-1 text-left font-mono leading-5"
                    type="button"
                    aria-expanded={items.length ? open : undefined}
                    onClick={() => set(!expanded)}
                >
                    {items.length ? (
                        open ? (
                            <ChevronDown className="mt-0.5 size-4 shrink-0" />
                        ) : (
                            <ChevronRight className="mt-0.5 size-4 shrink-0" />
                        )
                    ) : (
                        <span className="size-4 shrink-0" />
                    )}
                    <span className="max-w-[58%] shrink-0 break-all font-medium">{label}</span>
                    <span
                        className={
                            'min-w-0 break-all text-muted-foreground ' +
                            (expanded && !items.length ? 'whitespace-pre-wrap' : 'truncate')
                        }
                    >
                        {description}
                    </span>
                </button>
                {changed && (
                    <span className="mt-1 rounded bg-emerald-500/10 px-1 py-0.5 text-emerald-700 dark:text-emerald-400">
                        {previous === undefined ? l.added : l.changed}
                    </span>
                )}
                <div className="flex opacity-0 group-focus-within:opacity-100 group-hover:opacity-100">
                    <CopyValue label={l.path} value={path} />
                    <CopyValue label={l.value} value={JSON.stringify(value, null, 2)} />
                </div>
            </div>
            {open && items.length > 0 && (
                <div className="ml-2.5 border-l pl-2">
                    {items.map(([key, v]) => {
                        const next = pathFor(path, key, Array.isArray(value))
                        if (query && !matches(next, v, query)) return null
                        return (
                            <Field
                                key={key}
                                label={key}
                                path={next}
                                value={v}
                                previous={old.get(key)}
                                compare={compare}
                                l={l}
                                query={query}
                            />
                        )
                    })}
                </div>
            )}
        </>
    )
}

export function useStateFilter() {
    const [text, search] = useState('')
    const [json, set] = useState(false)
    return { text, search, json, set }
}
export function StateFields({
    values,
    before,
    l,
    prefs
}: InspectorValues & { prefs: ReturnType<typeof useStateFilter> }) {
    const { text, search, json, set } = prefs
    const query = text.trim().toLowerCase()
    const entries = useMemo(() => children(values).filter(([k, v]) => !query || matches(k, v, query)), [values, query])
    return (
        <>
            <div className="sticky top-0 z-10 mb-1 flex items-center gap-1 bg-card py-1">
                <Input
                    value={text}
                    type="search"
                    aria-label={l.cp.search}
                    placeholder={l.cp.search}
                    className="h-7 min-w-0 flex-1 text-xs"
                    onChange={(e) => search(e.target.value)}
                />
                <JsonToggle label={l.cp.state} on={json} toggle={() => set(!json)} />
                <CopyValue label={l.cp.value} value={JSON.stringify(Object.fromEntries(entries), null, 2)} />
            </div>
            {!entries.length ? (
                <p className="text-xs text-muted-foreground">{l.cp.noFields}</p>
            ) : json ? (
                <Json value={Object.fromEntries(entries)} />
            ) : (
                entries.map(([key, v]) => (
                    <Field
                        key={key}
                        path={key}
                        label={key}
                        value={v}
                        previous={before?.[key]}
                        compare={!!before}
                        query={query}
                        l={l.cp}
                    />
                ))
            )}
        </>
    )
}

export function Json({ value }: { value: unknown }) {
    return (
        <pre className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/50 p-2 font-mono text-xs leading-5">
            {JSON.stringify(value, null, 2)}
        </pre>
    )
}

export function StateDiff({ values, before, l }: InspectorValues) {
    const changes = useMemo(() => (before ? stateChanges(before, values) : []), [before, values])
    if (!changes.length) return <p className="text-xs text-muted-foreground">{before ? l.cp.noDiff : l.cp.first}</p>
    return (
        <table className="w-full table-fixed break-all text-left text-xs">
            <thead className="bg-muted/70">
                <tr>
                    {[l.key, l.before, l.after].map((v) => (
                        <th className="p-2 font-medium" key={v}>
                            {v}
                        </th>
                    ))}
                </tr>
            </thead>
            <tbody>
                {changes.map(({ path, before, after }) => (
                    <tr key={path} className="border-b align-top">
                        <td className="p-2 font-mono">
                            {path}
                            <div className="mt-1 text-muted-foreground">
                                {before === undefined ? l.cp.added : after === undefined ? l.cp.removed : l.cp.changed}
                            </div>
                        </td>
                        <td className="p-1">{before === undefined ? '—' : <Json value={before} />}</td>
                        <td className="bg-emerald-500/5 p-1">{after === undefined ? '—' : <Json value={after} />}</td>
                    </tr>
                ))}
            </tbody>
        </table>
    )
}
