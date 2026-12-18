import { observationTimes } from '../../../../../../../../tools/remote-components/execution-views'
import { activityEvidence } from '../../../activity.evidence'
import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { scopedRequest } from '@xpert-ai/plugin-sdk/remote-component'
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogAction,
    AlertDialogCancel,
    Button,
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
    ScrollArea,
    Tabs,
    TabsHeader,
    TabsList,
    TabsTrigger,
    TabsContent
} from '@xpert-ai/shadcn-ui'
import {
    AlertCircle,
    ArrowUpRight,
    Activity,
    Wrench,
    FileText,
    Clock,
    History,
    Terminal,
    CircleDot
} from '@/icons/hugeicons'
import { type ActivityNode, type ActivityWork, readActivity, time } from './model'
import { name, reason, status, type Labels } from './labels'
import { elapsed } from './state'
import { KindIcon, StateBadge, Indicator } from './presentation'

type Action = 'pause' | 'resume' | 'cancel'
const capabilities = z.object({ revision: z.string(), pause: z.boolean(), resume: z.boolean(), cancel: z.boolean() })
type Allowed = z.infer<typeof capabilities>
const actions: Action[] = ['pause', 'resume', 'cancel']
function Controls({ n, t }: { n: ActivityNode; t: Labels }) {
    const [allowed, setAllowed] = useState<Allowed>()
    const [prompt, setPrompt] = useState<{ action: Action; revision: string }>()
    const [message, setMessage] = useState('')
    const sending = useRef(false)
    useEffect(() => {
        let subscribed = true
        const send = scopedRequest()
        send('requestData', { query: { selectionId: n.key, parameters: { operation: 'controls' } } })
            .then((r) => {
                if (subscribed) setAllowed(z.object({ item: capabilities }).parse(r).item)
            })
            .catch(() => {
                if (subscribed) setAllowed(undefined)
            })
        return () => {
            subscribed = false
        }
    }, [n.key, n.run, n.updated])
    async function confirm() {
        if (!prompt || sending.current || !n.run || !n.thread) return
        if (!allowed?.[prompt.action] || allowed.revision !== prompt.revision) {
            setMessage(t.Changed)
            return
        }
        sending.current = true
        setMessage(t.Loading)
        const send = scopedRequest()
        try {
            const response = await send('executeAction', {
                actionKey: 'control',
                input: { thread: n.thread.id, run: n.run, ...prompt }
            })
            const result = z
                .object({ success: z.literal(true), data: z.object({ submitted: z.literal(true) }) })
                .safeParse(response)
            setMessage(result.success ? t.Submitted : t.Unconfirmed)
        } catch {
            setMessage(t.Unconfirmed)
        }
    }
    if (message)
        return (
            <p className="mt-3 text-sm text-muted-foreground" role="status">
                {message}
            </p>
        )
    if (prompt)
        return (
            <AlertDialog
                open
                onOpenChange={(open) => {
                    if (!open) setPrompt(undefined)
                }}
            >
                <AlertDialogContent>
                    <AlertDialogHeader>
                        <AlertDialogTitle className="break-words">
                            {t[prompt.action]} · {name(n, t)} · {n.run?.slice(-8)}
                        </AlertDialogTitle>
                        <AlertDialogDescription>{t.Consequence}</AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                        <AlertDialogCancel>{t.Dismiss}</AlertDialogCancel>
                        <AlertDialogAction onClick={() => void confirm()}>{t.Confirm}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>
        )
    return allowed ? (
        <div className="mt-2 flex flex-wrap gap-2">
            {actions
                .filter((a) => allowed[a])
                .map((action) => (
                    <Button
                        key={action}
                        variant="outline"
                        size="sm"
                        onClick={() => setPrompt({ action, revision: allowed.revision })}
                    >
                        {t[action]}
                    </Button>
                ))}
        </div>
    ) : null
}
const evidence = z.object({ item: activityEvidence })
const tabs = ['timeline', 'tools', 'files'] as const
function Timeline({ n, t, history }: { n: ActivityNode; t: Labels; history: boolean }) {
    const [record, setRecord] = useState<z.output<typeof evidence>['item']>()
    const [failed, setFailed] = useState(false)
    const [cursor, setCursor] = useState(0)
    const [tab, setTab] = useState<(typeof tabs)[number]>('timeline')
    useEffect(() => {
        if (!n.invocation) return
        let subscribed = true
        const send = scopedRequest()
        readActivity(
            send,
            {
                selectionId: n.key,
                parameters: { operation: 'evidence', mode: history ? 'history' : 'current', after: cursor }
            },
            true
        )
            .then((result) => {
                if (!subscribed) return
                const data = evidence.parse(result.value).item
                if (data.execution.id !== n.invocation) throw Error()
                setRecord(data)
                setFailed(false)
            })
            .catch(() => {
                if (subscribed) {
                    setFailed(true)
                    setRecord(undefined)
                }
            })
        return () => {
            subscribed = false
        }
    }, [n.key, n.invocation, n.updated, n.progress, cursor, history])
    const events = record?.activity.items.slice().reverse() ?? []
    const all = tab === 'tools' ? events.filter((e) => e.content.kind === 'tool') : events
    const files = events.flatMap((e) => e.content.detail?.files ?? [])
    const progress = record?.execution.progress
    return (
        <>
            {n.invocation && (
                <div className="mt-3 space-y-2 text-sm">
                    {failed ? (
                        <p role="status">{t.Unavailable}</p>
                    ) : !record ? (
                        <p>{t.Loading}</p>
                    ) : (
                        <>
                            {(progress?.attention || record.execution.error) && (
                                <p className="rounded-lg bg-muted p-3 break-words">
                                    {(progress?.attention?.summary || record.execution.error)?.slice(0, 260)}
                                </p>
                            )}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                                <span>
                                    {t.Observed} {progress?.observedAt ? time(progress.observedAt) : t.NoSignal}
                                </span>
                                <span>{t.NoHeartbeat}</span>
                            </div>
                        </>
                    )}
                </div>
            )}
            <Tabs
                value={tab}
                onValueChange={(value) => setTab(tabs.find((k) => k === value) ?? 'timeline')}
                className="mt-4 min-w-0 gap-0"
            >
                <TabsHeader className="overflow-x-auto">
                    <TabsList variant="line" aria-label={t.Inspect} className="shrink-0 gap-3">
                        {(n.invocation ? tabs : tabs.slice(0, 1)).map((k) => (
                            <TabsTrigger key={k} value={k}>
                                {k === 'timeline' ? <History /> : k === 'tools' ? <Wrench /> : <FileText />}
                                {t[k]}
                            </TabsTrigger>
                        ))}
                    </TabsList>
                </TabsHeader>
                <TabsContent value={tab} className="min-w-0">
                    {record?.activity.state === 'not_recorded' && (
                        <p className="my-3 text-sm text-muted-foreground">{t.NotRecorded}</p>
                    )}
                    {record?.activity.gaps.length || record?.activity.state === 'expired' ? (
                        <p className="my-3 text-sm text-muted-foreground">{t.Gap}</p>
                    ) : null}
                    <ol className="mt-4 space-y-4 text-sm">
                        {tab === 'files'
                            ? files.map((f, i) => (
                                  <li key={i} className="flex gap-3">
                                      <span className="text-muted-foreground">{f.change}</span>
                                      <span className="break-all">{f.path}</span>
                                  </li>
                              ))
                            : all.map(({ content: c, seq, occurredAt, observedAt }) => (
                                  <li key={seq} className="flex items-start gap-3">
                                      <time className="shrink-0 tabular-nums text-muted-foreground">
                                          {time(occurredAt || observedAt)}
                                      </time>
                                      <span className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground" />
                                      <div className="min-w-0 break-words">
                                          {c.kind === 'tool' ? (
                                              <>
                                                  {c.name || t.tool} ·{' '}
                                                  {status({ ...n, attention: null, status: c.status || 'unknown' }, t)}
                                                  {c.detail?.exitCode != null && (
                                                      <span className="text-muted-foreground">
                                                          {' '}
                                                          · {t.Exit} {c.detail.exitCode}
                                                      </span>
                                                  )}
                                                  {tab === 'tools' && c.output && (
                                                      <Collapsible className="mt-1">
                                                          <CollapsibleTrigger asChild>
                                                              <Button
                                                                  size="sm"
                                                                  variant="link"
                                                                  className="px-0 text-muted-foreground"
                                                              >
                                                                  {t.Output}
                                                              </Button>
                                                          </CollapsibleTrigger>
                                                          <CollapsibleContent>
                                                              <ScrollArea className="mt-2 rounded-lg bg-muted [&>[data-slot=scroll-area-viewport]]:max-h-60 [&>[data-slot=scroll-area-viewport]>div]:block!">
                                                                  <pre className="p-3 text-xs break-all whitespace-pre-wrap">
                                                                      {c.output}
                                                                  </pre>
                                                              </ScrollArea>
                                                              {(c.truncated || c.output.length >= 2048) && (
                                                                  <small>{t.Gap}</small>
                                                              )}
                                                          </CollapsibleContent>
                                                      </Collapsible>
                                                  )}
                                              </>
                                          ) : c.kind === 'diagnostic' ? (
                                              t.Reason
                                          ) : (
                                              t.Message
                                          )}
                                      </div>
                                  </li>
                              ))}
                        {tab === 'timeline' ? (
                            <>
                                <li className="flex items-center gap-3">
                                    <time className="tabular-nums text-muted-foreground">{time(n.updated)}</time>
                                    <Indicator n={n} />
                                    {status(n, t)}
                                </li>
                                {n.started && n.started !== n.updated && (
                                    <li className="flex items-center gap-3">
                                        <time className="tabular-nums text-muted-foreground">{time(n.started)}</time>
                                        <Clock className="size-4 text-muted-foreground" />
                                        {t.Status.started}
                                    </li>
                                )}
                            </>
                        ) : (
                            !(tab === 'files' ? files : all).length && (
                                <li className="text-muted-foreground">{t.NoEvidence}</li>
                            )
                        )}
                    </ol>
                    {record?.activity.hasMore && (
                        <Button
                            variant="link"
                            onClick={() => {
                                setCursor(record.activity.nextCursor)
                                setRecord(undefined)
                            }}
                        >
                            {t.NextEvents}
                        </Button>
                    )}
                    {!!cursor && (
                        <Button
                            variant="link"
                            onClick={() => {
                                setCursor(0)
                                setRecord(undefined)
                            }}
                        >
                            {t.First}
                        </Button>
                    )}
                </TabsContent>
            </Tabs>
        </>
    )
}
export function duration(n: ActivityNode, observed: string, history: boolean) {
    if (n.observation && !n.finished) return elapsed(n.started, n.observation.assessment.endAt)
    if (!n.finished && ['unverified', 'suspected_stale'].includes(n.status)) return '—'
    return elapsed(n.started, n.finished ?? (history ? n.updated : observed))
}
export function Detail({
    n,
    work,
    controlHostId,
    t,
    observed,
    history,
    analyze,
    origin,
    project
}: {
    n: ActivityNode
    work: ActivityWork
    controlHostId?: string
    t: Labels
    observed: string
    history: boolean
    analyze?: (id: string) => void
    origin: () => void
    project: () => void
}) {
    const note =
        n.slow || n.diagnostics
            ? reason(n, t)
            : work.attention && work.attention !== n.attention
              ? status(work, t)
              : undefined
    const metadata = [
        { label: t.Runtime, value: n.provider || n.executor?.name || n.assistant?.name || '—', icon: Terminal },
        { label: t.Elapsed, value: duration(n, observed, history), icon: Clock },
        { label: t.Progress, value: time(n.progress, history), icon: Activity },
        { label: t.Updated, value: time(n.updated, history), icon: History }
    ]
    if (n.attempt) metadata.push({ label: t.Attempt, value: String(n.attempt), icon: History })
    return (
        <ScrollArea className="min-w-0 md:min-h-0 [&>[data-slot=scroll-area-viewport]>div]:block!">
            <section className="p-5 md:p-7">
                <div className="flex flex-wrap items-center gap-3">
                    <KindIcon kind={n.kind} label={t.Kind[n.kind]} />
                    <h2 className="min-w-0 flex-1 text-lg font-semibold break-words">{name(n, t)}</h2>
                    <StateBadge n={n} t={t} />
                </div>
                <p className="mt-2 break-words text-sm text-muted-foreground">
                    {[...new Set([work.assistant?.name, work.project?.name, name(work, t)])]
                        .filter((v) => v && v !== name(n, t))
                        .join(' / ')}
                </p>
                {note && (
                    <div className="my-4 flex items-center gap-2 rounded-lg bg-warning/10 px-4 py-3 text-sm">
                        <AlertCircle className="size-4" />
                        {note}
                    </div>
                )}
                <dl className="my-5 grid grid-cols-2 gap-4 rounded-xl bg-muted/50 p-4 text-sm xl:grid-cols-4">
                    {metadata.map(({ label, value, icon: Icon }) => (
                        <div key={label} className="min-w-0">
                            <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                                {label}
                            </dt>
                            <dd className="mt-1 break-words tabular-nums">{value}</dd>
                        </div>
                    ))}
                </dl>
                <div className="flex flex-wrap items-center gap-3 text-sm">
                    {(n.thread || work.thread)?.conversation ? (
                        <Button size="sm" variant="outline" onClick={origin}>
                            {t.Origin}
                            <ArrowUpRight className="size-4" />
                        </Button>
                    ) : (
                        <span className="text-xs text-muted-foreground">{t.NoOrigin}</span>
                    )}
                    {work.project && (
                        <Button size="sm" variant="outline" onClick={project}>
                            {t.Project}
                            <ArrowUpRight className="size-4" />
                        </Button>
                    )}
                </div>
                {n.observation && (
                    <section className="mt-5 space-y-3 border-t pt-4 text-sm">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="flex items-center gap-2 font-semibold">
                                <CircleDot className="size-4 text-info" />
                                {t.Native}
                            </h3>
                            {analyze && (
                                <Button size="sm" variant="outline" onClick={() => analyze(n.observation!.id)}>
                                    {t.AnalyzeRun}
                                    <ArrowUpRight className="size-4" />
                                </Button>
                            )}
                        </div>
                        <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
                            <div className="col-span-2 flex flex-wrap items-baseline gap-x-3 xl:col-span-4">
                                <dt className="text-muted-foreground">{t.id}</dt>
                                <dd className="font-mono text-xs break-all select-all">{n.observation.id}</dd>
                            </div>
                            {[
                                [t.recordedStatus, t.NativeStatus[n.observation.status]],
                                [t.assessment, t.NativeStatus[n.observation.assessment.state ?? 'unverified']],
                                ...observationTimes(n.observation).map(([key, date]) => [t[key], time(date, true)])
                            ].map(([label, value]) => (
                                <div key={label}>
                                    <dt className="text-muted-foreground">{label}</dt>
                                    <dd className="mt-1 tabular-nums">{value}</dd>
                                </div>
                            ))}
                        </dl>
                        <p className="text-xs text-muted-foreground">{t.Basis}</p>
                    </section>
                )}
                {n.kind === 'thread' &&
                    n.run &&
                    n.thread &&
                    !history &&
                    (!controlHostId || n.thread.assistant.id === controlHostId) && <Controls key={n.run} n={n} t={t} />}
                <Timeline key={n.key} n={n} t={t} history={history} />
            </section>
        </ScrollArea>
    )
}
