import React, { createContext, useContext, useMemo, useEffect, useRef, useState } from 'react'
import type { MapNode } from '../../../schema'
import type { OpenExecution } from './map-tabs'
import { traceLabels, type TraceLabels } from './trace-labels'
import { TurnActions } from './turn-actions'
import { turnSummaries, type ReplyStep } from './turn-summary'

type Context = {
    active: boolean
    labels: TraceLabels
    open: OpenExecution
    summary: (conversationId: string) => ReturnType<typeof turnSummaries>
}
const Replies = createContext<Context | null>(null)

export function ReplyProvider({
    enabled,
    projectId,
    active,
    locale,
    open,
    version,
    children
}: React.PropsWithChildren<{
    enabled: boolean
    projectId?: string | null
    active: boolean
    locale: string
    open: OpenExecution
    version: typeof import('./bridge').read
}>) {
    const labels = useMemo(() => traceLabels(locale), [locale])
    const summary = useMemo(() => {
        const cache = new Map<string, ReturnType<typeof turnSummaries>>()
        return (conversationId: string) => {
            let lookup = cache.get(conversationId)
            if (!lookup) {
                lookup = turnSummaries({ conversationId }, projectId ?? null)
                cache.set(conversationId, lookup)
            }
            return lookup
        }
    }, [projectId, version])
    return (
        <Replies.Provider value={enabled && projectId !== undefined ? { active, labels, open, summary } : null}>
            {children}
        </Replies.Provider>
    )
}

export function ReplyActions({ node }: { node: MapNode }) {
    const context = useContext(Replies)
    const { conversationId, threadId, reply } = node
    if (!context || !conversationId || !threadId || !reply || !node.capabilities.includes('inspect')) return null
    return (
        <Actions
            key={JSON.stringify([conversationId, threadId, reply.messageId])}
            context={context}
            conversationId={conversationId}
            threadId={threadId}
            reply={reply}
        />
    )
}

function Actions({
    context,
    conversationId,
    threadId,
    reply
}: {
    context: Context
    conversationId: string
    threadId: string
    reply: NonNullable<MapNode['reply']>
}) {
    const ref = useRef<HTMLDivElement>(null)
    const [visible, setVisible] = useState(false)
    const step = useMemo<ReplyStep>(() => ({ ...reply, threadId, kind: 'turn', answer: '' }), [reply, threadId])
    useEffect(() => {
        if (!ref.current) return
        // The initial graph fit can enqueue both the pre-fit and final intersection.
        const observer = new IntersectionObserver((entries) => setVisible(entries.at(-1)?.isIntersecting ?? false))
        observer.observe(ref.current)
        return () => observer.disconnect()
    }, [])
    const { messageId } = reply
    return (
        <div ref={ref} className="nodrag" onClick={(e) => e.stopPropagation()} data-reply-id={messageId}>
            <TurnActions
                compact
                embedded
                visible={context.active && visible}
                step={step}
                controls={{
                    labels: context.labels,
                    summary: context.summary(conversationId),
                    open: (_, action) =>
                        context.open(
                            {
                                trailConversationId: conversationId,
                                trailThreadId: threadId,
                                trailMessageId: messageId,
                                trailFollow: 'off',
                                trailPresentation: action === 'tree' || action === 'error' ? 'tree' : 'collaboration'
                            },
                            action === 'error' || action === 'replay'
                                ? { action, conversationId, threadId, messageId }
                                : undefined
                        )
                }}
            />
        </div>
    )
}
