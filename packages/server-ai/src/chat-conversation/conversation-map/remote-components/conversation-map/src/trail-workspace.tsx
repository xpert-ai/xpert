import React, { useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowUpRight, PanelRight, RefreshCw } from '@/icons/hugeicons'
import { Button, Tooltip, TooltipContent, TooltipTrigger } from '@xpert-ai/shadcn-ui'
import { type TrailStep } from '@xpert-ai/contracts'
import type { MapNode } from '../../../schema'
import { readOptions, type Prefs } from './bridge'
import { ChoiceSelect, HistoryToggle } from './view-controls'
import { SearchSelect } from './search-select'
import type { OptionCache } from './option-cache'
import { labels } from './i18n'
import type { TurnControls } from './turn-actions'
import { isReply, turnSummaries, type TurnIntent } from './turn-summary'
import { traceLabels } from './trace-labels'
import { useTrail } from './use-trail'
import { ExecutionStage } from './execution-stage'
import { TrailTree, type TrailCamera } from './trail-tree'
import { TrailInspector } from './trail-inspector'

export type DiscussionBookmark = {
    conversationId: string
    threadId?: string
    selected?: string
    collapsed: Set<string>
    camera?: TrailCamera
}
export function TrailWorkspace({
    bookmark,
    intent,
    active,
    returnTo,
    projectId,
    optionCache,
    conversations,
    currentConversationId,
    prefs,
    update,
    revision,
    locale,
    locate
}: {
    intent: React.MutableRefObject<TurnIntent | undefined>
    active: boolean
    returnTo?: { label: string; open: () => void }
    bookmark: React.MutableRefObject<DiscussionBookmark | undefined>
    projectId?: string | null
    optionCache: OptionCache
    conversations: MapNode[]
    currentConversationId?: string | null
    prefs: Prefs
    update: (patch: Partial<Prefs>) => void
    revision: number
    locale: string
    locate: (node: MapNode) => void
}) {
    const l = React.useMemo(() => traceLabels(locale), [locale]),
        common = labels(locale)
    const conversationId = prefs.trailConversationId ?? currentConversationId ?? undefined
    const [refresh, setRefresh] = useState(0)
    const { graph, page, error, busy, follow, waiting, target, arm, changingCapture } = useTrail(
        conversationId,
        projectId,
        prefs,
        revision,
        refresh
    )
    const discussionId = graph?.layer === 'conversation' ? graph.conversationId : undefined
    const discussionThread = graph?.threadId
    const summary = React.useMemo(
        () =>
            discussionId && discussionThread
                ? turnSummaries({ conversationId: discussionId, threadId: discussionThread }, projectId ?? null)
                : undefined,
        [discussionId, discussionThread, projectId, revision, refresh, target?.access]
    )
    const saved = bookmark.current
    const restore =
        saved &&
        saved.conversationId === conversationId &&
        (!prefs.trailThreadId || saved.threadId === prefs.trailThreadId)
            ? saved
            : undefined
    const [selected, setSelected] = useState<string | undefined>(restore?.selected),
        [collapsed, setCollapsed] = useState(restore?.collapsed ?? new Set<string>())
    const camera = useRef<TrailCamera | undefined>(restore?.camera)
    useLayoutEffect(() => {
        if (!conversationId || graph?.layer !== 'conversation') return
        return () => {
            bookmark.current = { conversationId, threadId: graph.threadId, selected, collapsed, camera: camera.current }
        }
    }, [bookmark, conversationId, graph, selected, collapsed])
    const panelOpen = !!prefs.trailPanel && prefs.trailPanel !== 'closed'
    const dock = useRef<Prefs['trailPanel']>('activity')
    const setPanelOpen = (open: boolean) => {
        if (open === panelOpen) return
        if (!open) dock.current = prefs.trailPanel
        update({ trailPanel: open ? dock.current : 'closed' })
    }
    const key = [conversationId, graph?.threadId, graph?.messageId].join(':')
    const deep = graph?.layer === 'execution'
    const canRecord = target?.access ?? page.access
    const armed = target?.armed ?? page.armed
    const recordingAction = armed ? l.stopRecording : l.startRecording
    const panelRef = useRef<HTMLElement>(null)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const [focusRequest, setFocusRequest] = useState<{ id: string; revision: number }>()
    const focus = (item: TrailStep) => setFocusRequest((old) => ({ id: item.id, revision: (old?.revision ?? 0) + 1 }))
    const choose = (item: TrailStep, fromList = false) => {
        setSelected(item.id)
        setPanelOpen(true)
        // List disclosure is independent; only expand diagram ancestors needed to reveal this leaf.
        setCollapsed((old) => {
            const next = new Set(old),
                visited = new Set<string>()
            let laneId: string | undefined = item.laneId
            while (laneId && !visited.has(laneId)) {
                visited.add(laneId)
                next.delete(laneId)
                laneId = graph?.lanes.find((lane) => lane.id === laneId)?.parentId ?? undefined
            }
            return next
        })
        if (fromList) focus(item)
    }
    const controls: TurnControls | undefined =
        graph && summary
            ? {
                  labels: l,
                  summary,
                  open: (item, action) => {
                      const threadId = item.threadId ?? graph.threadId
                      if (!threadId || !item.messageId || !isReply(item)) return
                      intent.current =
                          action === 'replay' || action === 'error'
                              ? { action, conversationId: graph.conversationId, threadId, messageId: item.messageId }
                              : undefined
                      update({
                          trailConversationId: graph.conversationId,
                          trailThreadId: threadId,
                          trailMessageId: item.messageId,
                          trailPresentation:
                              action === 'replay'
                                  ? (prefs.trailPresentation ?? 'collaboration')
                                  : action === 'error'
                                    ? 'tree'
                                    : action,
                          trailPanel: 'activity',
                          trailFollow: 'off'
                      })
                  }
              }
            : undefined
    const closePanel = () => {
        setPanelOpen(false)
        triggerRef.current?.focus({ preventScroll: true })
    }
    const open = (messageId: string, threadId?: string, targetConversationId = conversationId) => {
        if (!targetConversationId || !threadId) return
        locate({
            id: messageId,
            kind: 'turn',
            parentId: null,
            title: '',
            preview: '',
            expandable: false,
            capabilities: ['locate'],
            conversationId: targetConversationId,
            threadId,
            messageId
        })
    }
    const branches =
        graph?.layer === 'conversation'
            ? [
                  ...new Map(
                      graph.lanes
                          .filter((lane) => lane.threadId)
                          .map((lane) => [lane.threadId!, { value: lane.threadId!, label: lane.title || l.branch }])
                  ).values()
              ]
            : []
    return (
        <div
            className={`flex min-h-0 min-w-0 flex-1 flex-col ${deep ? 'overflow-y-auto' : 'overflow-hidden'}`}
            data-testid="trail-workspace"
            onKeyDown={(event) => {
                if (panelOpen && event.key === 'Escape' && !event.defaultPrevented) {
                    event.preventDefault()
                    event.stopPropagation()
                    closePanel()
                }
            }}
        >
            <div
                data-testid="trail-toolbar"
                className="trail-toolbar flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2"
            >
                <SearchSelect
                    key={`${projectId}:${revision}`}
                    cache={optionCache}
                    label={common.conversation}
                    placeholder={common.searchConversations}
                    value={conversationId ?? ''}
                    selectedLabel={
                        conversations.find((node) => node.conversationId === conversationId)?.title ??
                        graph?.title ??
                        common.conversation
                    }
                    scopeKey={`conversations:${projectId ?? 'unassigned'}`}
                    load={(search, offset) => readOptions({ kind: 'conversations', projectId, search, offset })}
                    labels={common}
                    onChange={(id) =>
                        update({
                            trailConversationId: id,
                            trailThreadId: undefined,
                            trailMessageId: undefined,
                            trailFollow: 'off',
                            trailPanel: 'closed'
                        })
                    }
                    className="trail-conversation w-64 max-w-full"
                />
                {!!branches.length && (
                    <ChoiceSelect
                        label={l.selectBranch}
                        value={graph?.threadId ?? ''}
                        choices={branches}
                        onChange={(id) =>
                            update({
                                trailConversationId: conversationId,
                                trailThreadId: id,
                                trailFollow: 'off',
                                trailMessageId: undefined
                            })
                        }
                        className="w-44 max-w-full"
                    />
                )}
                {(prefs.trailMessageId || follow) && (
                    <Button
                        variant="outline"
                        size="sm"
                        onClick={() => {
                            intent.current = undefined
                            if (returnTo) returnTo.open()
                            else update({ trailMessageId: undefined, trailFollow: 'off', trailPanel: 'closed' })
                        }}
                    >
                        <ArrowLeft aria-hidden />
                        {returnTo?.label ?? l.back}
                    </Button>
                )}
                {!deep && !follow && <HistoryToggle prefs={prefs} update={update} labels={common} className="flex" />}
                {deep && <span className="text-sm font-medium">{l.execution}</span>}
                {conversationId && !prefs.trailMessageId && (
                    <Button
                        variant={follow ? 'secondary' : 'outline'}
                        size="sm"
                        aria-pressed={follow}
                        onClick={() =>
                            update({
                                trailConversationId: conversationId,
                                trailFollow: follow ? 'off' : 'current',
                                trailThreadId: graph?.threadId ?? prefs.trailThreadId,
                                trailPanel: 'activity'
                            })
                        }
                    >
                        {follow ? l.stop : l.follow}
                    </Button>
                )}
                {canRecord && (
                    <Tooltip>
                        <TooltipTrigger asChild>
                            <Button
                                size="icon-sm"
                                variant={armed ? 'destructive' : 'ghost'}
                                aria-label={recordingAction}
                                aria-busy={changingCapture}
                                disabled={busy || changingCapture}
                                onClick={() => void arm()}
                            >
                                <span
                                    aria-hidden
                                    className={
                                        armed
                                            ? 'size-3 rounded-xs bg-destructive'
                                            : 'size-3.5 rounded-full bg-destructive'
                                    }
                                />
                            </Button>
                        </TooltipTrigger>
                        <TooltipContent
                            side="bottom"
                            sideOffset={6}
                            collisionPadding={8}
                            className="max-w-[var(--radix-tooltip-content-available-width)] leading-relaxed whitespace-pre-line"
                        >
                            <span className="max-w-72 text-pretty">
                                <strong className="block font-medium">{recordingAction}</strong>
                                {armed ? l.stopRecordingHint : l.startRecordingHint}
                            </span>
                        </TooltipContent>
                    </Tooltip>
                )}
                {graph?.source && (
                    <Button
                        variant="link"
                        size="sm"
                        onClick={() =>
                            open(graph.source!.messageId, graph.source!.threadId, graph.source!.conversationId)
                        }
                    >
                        {l.source}
                        <ArrowUpRight aria-hidden />
                    </Button>
                )}
                <span className="flex-1" />
                <Button
                    ref={triggerRef}
                    variant={panelOpen ? 'secondary' : 'outline'}
                    size="sm"
                    disabled={!graph}
                    aria-expanded={panelOpen}
                    aria-label={l.list}
                    onClick={() => setPanelOpen(!panelOpen)}
                >
                    <PanelRight aria-hidden />
                    {l.list}
                </Button>
                <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-label={l.refresh}
                    title={l.refresh}
                    onClick={() => {
                        optionCache.clear()
                        setRefresh((n) => n + 1)
                    }}
                >
                    <RefreshCw aria-hidden />
                    <span className="trail-refresh-label">{l.refresh}</span>
                </Button>
            </div>
            {error && (
                <p role="alert" className="px-5 py-3 text-sm text-destructive">
                    {error}
                </p>
            )}
            {!graph && (
                <p role="status" className="p-8 text-sm text-muted-foreground">
                    {busy ? common.loading : waiting ? l.waitingLink : l.empty}
                </p>
            )}
            {graph && (
                <>
                    <h2 className="sr-only">{graph.layer === 'execution' ? l.execution : l.discussion}</h2>
                    <div
                        className={`relative flex flex-1 overflow-hidden ${deep ? 'min-h-80' : 'min-h-0'}`}
                        data-testid="trail-stage"
                    >
                        {deep && graph.lanes.length ? (
                            <ExecutionStage
                                visible={active}
                                intent={intent}
                                key={key}
                                graph={graph}
                                page={page}
                                prefs={prefs}
                                update={update}
                                projectId={projectId}
                                locale={locale}
                                panel={panelOpen}
                                open={() => setPanelOpen(true)}
                                close={closePanel}
                                locate={() => open(graph.messageId!, graph.threadId)}
                            />
                        ) : graph.lanes.length ? (
                            <TrailTree
                                controls={controls}
                                camera={camera}
                                key={key}
                                graph={graph}
                                collapsed={collapsed}
                                selected={selected}
                                select={choose}
                                labels={l}
                                focusRequest={focusRequest}
                                panelOpen={panelOpen}
                                panelRef={panelRef}
                            />
                        ) : (
                            <p className="p-4 text-sm text-muted-foreground">{l.empty}</p>
                        )}
                        {controls && (
                            <TrailInspector
                                graph={graph}
                                open={panelOpen}
                                selected={selected}
                                panelRef={panelRef}
                                controls={controls}
                                locale={locale}
                                locateLabel={common.locate}
                                collapsed={collapsed}
                                close={closePanel}
                                clear={() => setSelected(undefined)}
                                select={(item) => choose(item, true)}
                                fold={(laneId) =>
                                    setCollapsed((old) => {
                                        const next = new Set(old)
                                        if (next.has(laneId)) next.delete(laneId)
                                        else next.add(laneId)
                                        return next
                                    })
                                }
                                focusTree={(item) => {
                                    closePanel()
                                    focus(item)
                                }}
                                locate={(item) => {
                                    if (item.messageId) open(item.messageId, item.threadId ?? graph.threadId)
                                }}
                            />
                        )}
                    </div>
                </>
            )}
        </div>
    )
}
