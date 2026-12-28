import { useEffect, useState } from 'react'
import { Badge, Button } from '@xpert-ai/shadcn-ui'
import {
    acceptPipelineHandoff,
    executePipelineHandoff,
    readPipelineHandoff,
    type PipelineGraph,
    type PipelineHandoff,
    type PipelineNode
} from './bridge'
import type { PipelineTexts } from './i18n'
import { viewPermissions } from '../permissions'

function statusText(t: PipelineTexts, status: string) {
    return status in t ? t[status as keyof PipelineTexts] : status
}

function statusVariant(status: string) {
    if (['completed', 'accepted'].includes(status)) return 'default' as const
    if (['failed', 'blocked', 'rejected', 'cancelled', 'expired'].includes(status)) return 'destructive' as const
    return 'secondary' as const
}

export function HandoffStatusCard({ graph, node, t }: { graph: PipelineGraph; node: PipelineNode; t: PipelineTexts }) {
    const [handoff, setHandoff] = useState<PipelineHandoff>(null)
    const [error, setError] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)

    useEffect(() => {
        if (!viewPermissions.can('pipeline.handoff')) return
        let active = true
        const load = async () => {
            try {
                const value = await readPipelineHandoff(graph.instance.id, graph.roundId, node.id)
                if (!active) return
                setHandoff(value)
                setError(null)
            } catch (reason) {
                if (active) setError(reason instanceof Error ? reason.message : String(reason))
            }
        }
        void load()
        const timer = window.setInterval(() => {
            if (!document.hidden) void load()
        }, 5000)
        return () => {
            active = false
            window.clearInterval(timer)
        }
    }, [graph.instance.id, graph.roundId, node.id])

    if (!viewPermissions.can('pipeline.handoff')) return null

    // Handoff controls use their own edit grants. Pipeline command authority may keep the
    // surrounding graph read-only while a host still permits this targeted acceptance flow.
    const canExecute = graph.historical !== true
    const canAccept = canExecute && viewPermissions.can('pipeline.handoff.accept')
    const canRun = canExecute && viewPermissions.can('pipeline.handoff.execute')
    const runAction = async (action: 'accept' | 'execute') => {
        setBusy(true)
        setError(null)
        try {
            const actionResult =
                action === 'accept'
                    ? await acceptPipelineHandoff(graph.instance.id, graph.roundId, node.id)
                    : await executePipelineHandoff(graph.instance.id, graph.roundId, node.id)
            setHandoff(actionResult)
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : String(reason))
        } finally {
            setBusy(false)
        }
    }

    const action = handoff
        ? ['requested', 'dispatched'].includes(handoff.envelope.status)
            ? canAccept
                ? 'accept'
                : undefined
            : handoff.envelope.status === 'accepted'
              ? canRun
                  ? 'execute'
                  : undefined
              : undefined
        : undefined
    const actionLabel = action === 'accept' ? t.acceptHandoff : t.executeHandoff

    return (
        <section
            className="space-y-4 rounded-lg border bg-card p-4"
            aria-label={t.handoff}
            data-testid="handoff-status-card"
        >
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-semibold">{t.handoff}</h3>
                {handoff && (
                    <Badge variant={statusVariant(handoff.envelope.status)}>
                        {statusText(t, handoff.envelope.status)}
                    </Badge>
                )}
            </div>
            {(!handoff || action) && (
                <div className="flex flex-wrap items-center gap-2">
                    {!handoff && (
                        <p className="text-sm text-muted-foreground">{error ? t.actionFailed : t.handoffFromSource}</p>
                    )}
                    {action && (
                        <Button
                            type="button"
                            size="sm"
                            variant="default"
                            disabled={busy}
                            onClick={() => void runAction(action)}
                            data-testid={`handoff-${action}-button`}
                        >
                            {busy ? t.handoffActionBusy : actionLabel}
                        </Button>
                    )}
                </div>
            )}
            {error && handoff && <p className="text-sm text-destructive">{t.actionFailed}</p>}
            {handoff && (
                <>
                    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                        <div>
                            <dt className="text-xs text-muted-foreground">{t.handoffSource}</dt>
                            <dd className="mt-1 break-words">
                                {handoff.envelope.source.appKey} · {handoff.envelope.source.roleKey}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-xs text-muted-foreground">{t.handoffTarget}</dt>
                            <dd className="mt-1 break-words">
                                {handoff.envelope.target.appKey} · {handoff.envelope.target.roleKey}
                            </dd>
                        </div>
                        <div>
                            <dt className="text-xs text-muted-foreground">{t.receiptStatus}</dt>
                            <dd className="mt-1">
                                {handoff.receipt ? (
                                    <Badge variant={statusVariant(handoff.receipt.status)}>
                                        {statusText(t, handoff.receipt.status)}
                                    </Badge>
                                ) : (
                                    <span className="text-muted-foreground">{t.waitingForReceipt}</span>
                                )}
                            </dd>
                        </div>
                    </dl>
                    {!!handoff.events.length && (
                        <div className="space-y-2 border-t pt-3">
                            <h4 className="text-xs font-medium text-muted-foreground">{t.handoffEvents}</h4>
                            <ol className="space-y-1.5 text-xs">
                                {handoff.events.map((event) => (
                                    <li key={event.eventId} className="flex items-center gap-2">
                                        <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
                                        {event.kind === 'status_changed' ? (
                                            <span>
                                                {event.from ? `${statusText(t, event.from)} → ` : ''}
                                                {statusText(t, event.to)}
                                            </span>
                                        ) : (
                                            <span>{t.approvalResult}</span>
                                        )}
                                    </li>
                                ))}
                            </ol>
                        </div>
                    )}
                </>
            )}
        </section>
    )
}
