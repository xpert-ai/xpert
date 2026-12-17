import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Tabs, TabsContent } from '@xpert-ai/shadcn-ui'
import type { MapPage } from '../../../schema'
import { connect, mergePrefs, preferredMapMode, read, savePrefs, type Prefs } from './bridge'
import { labels } from './i18n'
import { MapHeader } from './map-header'
import { OptionCache } from './option-cache'
import { PaneVisible } from './pane-poll'
import type { TurnIntent } from './turn-summary'

type Tab = 'map' | 'list' | 'growth'
const tabOf = ({ mode }: Prefs): Tab => (mode === 'tree' || mode === 'graph' ? 'map' : mode)
export type OpenExecution = (
    target: Pick<
        Prefs,
        'trailConversationId' | 'trailThreadId' | 'trailMessageId' | 'trailPresentation' | 'trailFollow'
    >,
    intent?: TurnIntent
) => void
export type PaneProps = {
    prefs: Prefs
    active: boolean
    locale: string
    revision: number
    headerRef: React.RefObject<HTMLElement>
    optionCache: OptionCache
    reportPage: (page: MapPage | null) => void
    updatePrefs: (patch: Partial<Prefs>) => void
    openExecution: OpenExecution
    returnTo?: { label: string; open: () => void }
    turnIntent: React.MutableRefObject<TurnIntent | undefined>
    inspection: number
    readRoot: typeof read
    invalidate: () => void
}

// The host's navigation command can replace the entire iframe. Tabs live inside this view.
export function MapTabs({ pane: Pane }: { pane: React.ComponentType<PaneProps> }) {
    const [shown, setShown] = useState(true)
    const [foreground, setForeground] = useState(!document.hidden)
    useEffect(() => {
        const onVisibility = () => setForeground(!document.hidden)
        document.addEventListener('visibilitychange', onVisibility)
        return () => document.removeEventListener('visibilitychange', onVisibility)
    }, [])
    const [context, setContext] = useState<{ locale: string; prefs: Prefs; revision: number }>()
    useEffect(
        () =>
            connect(
                (locale, prefs) => setContext((old) => ({ locale, prefs, revision: (old?.revision ?? 0) + 1 })),
                () => setContext((old) => old && { ...old, revision: old.revision + 1 }),
                setShown
            ),
        []
    )
    return context ? <Session visible={shown && foreground} key={context.revision} {...context} pane={Pane} /> : null
}

function Session({
    locale,
    prefs: initial,
    visible,
    revision,
    pane: Pane
}: {
    locale: string
    prefs: Prefs
    visible: boolean
    revision: number
    pane: React.ComponentType<PaneProps>
}) {
    const [prefs, setPrefs] = useState(initial)
    const tab = tabOf(prefs)
    const [visited, visit] = useState<Tab[]>([tab])
    const [searches, setSearches] = useState<Partial<Record<Tab, string>>>({ [tab]: initial.search ?? '' })
    const [headerPage, reportPage] = useState<MapPage | null>(null)
    const search = searches[tab] ?? ''
    // Do not publish defaults during initialization or poll responses. Coalesce typing only.
    const saved = useRef({ prefs: initial, search: initial.search ?? '' })
    useEffect(() => {
        if (!visible || (saved.current.prefs === prefs && saved.current.search === search)) return
        const publish = () => {
            saved.current = { prefs, search }
            savePrefs({ ...prefs, search: search || undefined })
        }
        if (saved.current.prefs !== prefs) return publish()
        const timer = setTimeout(publish, 300)
        return () => clearTimeout(timer)
    }, [prefs, search, visible])
    const [origin, setOrigin] = useState<'map' | 'list'>()
    const [inspection, inspect] = useState(0)
    const headerRef = useRef<HTMLElement>(null)
    const turnIntent = useRef<TurnIntent>()
    const common = labels(locale)
    const [generation, refresh] = useState(0)
    const scope = JSON.stringify([prefs.projectId, prefs.showHistory, prefs.showShared, generation])
    const optionCache = useMemo(() => new OptionCache(), [scope])
    // Only share identical first pages in this scope. Never cache search results or trace payloads.
    const pages = useMemo(() => new Map<string, ReturnType<typeof read>>(), [scope])
    const readRoot = useCallback<typeof read>(
        (parameters, search) => {
            if (search || parameters.participantId) return read(parameters, search)
            const key = JSON.stringify(parameters)
            const cached = pages.get(key)
            if (cached) return cached
            const pending = read(parameters, search)
            pages.set(key, pending)
            void pending.catch(() => {
                if (pages.get(key) === pending) pages.delete(key)
            })
            return pending
        },
        [pages]
    )
    const invalidate = () => {
        pages.clear()
        optionCache.clear()
        refresh((n) => n + 1)
    }
    const activate = (next: Tab) => {
        if (next === tab) return
        visit((old) => (old.includes(next) ? old : [...old, next]))
        setPrefs((old) => mergePrefs(old, { mode: next === 'map' ? preferredMapMode(old) : next }))
    }
    const updatePrefs = (patch: Partial<Prefs>) => {
        const next = mergePrefs(prefs, patch)
        const resetScope =
            next.projectId !== prefs.projectId ||
            next.showHistory !== prefs.showHistory ||
            next.showShared !== prefs.showShared
        if (resetScope) {
            visit([tab])
            turnIntent.current = undefined
            setOrigin(undefined)
            reportPage(null)
        } else if ('trailConversationId' in patch || 'trailMessageId' in patch || 'trailThreadId' in patch)
            setOrigin(undefined)
        setPrefs(next)
    }
    const openExecution: OpenExecution = (target, intent) => {
        turnIntent.current = intent
        setOrigin(tab === 'growth' ? undefined : tab)
        inspect((n) => n + 1)
        setSearches((old) => ({ ...old, growth: '' }))
        visit((old) => (old.includes('growth') ? old : [...old, 'growth']))
        setPrefs((old) => mergePrefs(old, { mode: 'growth', trailPanel: 'activity', ...target }))
    }
    const returnTo = origin
        ? { label: origin === 'map' ? common.backMap : common.backList, open: () => activate(origin) }
        : undefined
    return (
        <Tabs
            asChild
            value={tab}
            onValueChange={(next) => {
                if (next === 'map' || next === 'list' || next === 'growth') activate(next)
            }}
            className="h-full min-h-0 gap-0"
        >
            <main className="flex h-full min-h-0 flex-col bg-background text-foreground">
                <MapHeader
                    prefs={prefs}
                    update={updatePrefs}
                    labels={common}
                    page={headerPage}
                    search={search}
                    setSearch={(value) => setSearches((old) => ({ ...old, [tab]: value }))}
                    revision={revision}
                    headerRef={headerRef}
                    optionCache={optionCache}
                />
                {/* React Flow sets visible on individual nodes. Isolate the whole pane without changing its measured size. */}
                <div className="relative min-h-0 flex-1">
                    {visited.map((id) => {
                        const active = id === tab
                        const mode = id === 'map' ? preferredMapMode(prefs) : id
                        return (
                            <TabsContent
                                key={id}
                                value={id}
                                forceMount
                                aria-hidden={!active}
                                {...(active ? {} : { inert: '' })}
                                className="absolute inset-0 flex min-h-0 flex-col data-[state=inactive]:invisible data-[state=inactive]:pointer-events-none data-[state=inactive]:opacity-0"
                            >
                                <PaneVisible.Provider value={active && visible}>
                                    <Pane
                                        key={JSON.stringify([prefs.projectId, prefs.showHistory, prefs.showShared])}
                                        active={active && visible}
                                        locale={locale}
                                        revision={revision}
                                        prefs={{ ...prefs, mode, search: searches[id] ?? '' }}
                                        optionCache={optionCache}
                                        headerRef={headerRef}
                                        reportPage={reportPage}
                                        readRoot={readRoot}
                                        invalidate={invalidate}
                                        updatePrefs={updatePrefs}
                                        openExecution={openExecution}
                                        returnTo={returnTo}
                                        turnIntent={turnIntent}
                                        inspection={inspection}
                                    />
                                </PaneVisible.Provider>
                            </TabsContent>
                        )
                    })}
                </div>
            </main>
        </Tabs>
    )
}
