import { executionViewLink } from '../../../../../../../../../tools/remote-components/execution-views'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { z } from 'zod/v3'
import {
  Button,
  Input,
  Label,
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
  Popover,
  PopoverTrigger,
  PopoverContent,
  Dialog,
  DialogContent,
  DialogClose,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@xpert-ai/shadcn-ui'
import { RefreshCw, Pause, Play, Search, SlidersHorizontal, List, ChartNoAxesGantt, X } from '@/icons/hugeicons'
import {
  executionObservationQuerySchema,
  executionObservationOverviewSchema,
  executionObservationStatusSchema,
  ASSISTANT_CHAT_SEND_MESSAGE_COMMAND,
  WORKBENCH_NAVIGATION_OPEN_COMMAND,
  type ExecutionObservationOverview,
  type ExecutionObservationQuery
} from '@xpert-ai/contracts'
import { connect, request, actionSchema, analysisActionSchema } from './bridge'
import { I18nContext, i18n, useI18n } from './i18n'
import { ExecutionTimeline } from './timeline'
import { ExecutionDetail } from './detail'
import { ExecutionList } from './execution-list'
import { ZoomControls } from './zoom-controls'
import { SummaryMetrics } from './summary-metrics'
import { WorkspaceFilter } from './workspace-filter'
import { ObservationNotes } from './observation-notes'
import { TimeRangeControl } from './time-range-control'
import { validTimeRange, type TimeRangePreset } from './time-range'
import { StatusSummary } from './status-summary'
import { fromViewQuery, navigationPayload, queryKey, queryParameters, type ViewState } from './navigation'

function View({ initialState, viewKey, synthetic }: { initialState: ViewState; viewKey: string; synthetic: boolean }) {
  const initial = initialState.query
  const { t, date, time } = useI18n()
  const [query, setQuery] = useState(initial),
    [snapshot, setSnapshot] = useState<{ data: ExecutionObservationOverview; scope: string } | null>(null)
  const data = snapshot?.data
  // User navigation changes this scope; polling only advances the request's time window.
  const [refreshScope, setRefreshScope] = useState(queryKey(initial))
  const [loading, setLoading] = useState(true),
    [error, setError] = useState<string | null>(null),
    [reload, setReload] = useState(0)
  const [live, setLive] = useState(initialState.live),
    [expanded, setExpanded] = useState(new Set(initialState.expanded)),
    [id, setId] = useState<string | null>(initialState.selected)
  const [timeScale, setTimeScale] = useState(initialState.timeScale),
    [expandedConversations, setExpandedConversations] = useState(new Set(initialState.expandedConversations))
  const [mode, setMode] = useState<'timeline' | 'list'>(initialState.mode),
    [summaryOpen, setSummaryOpen] = useState(false)
  const [selection, setSelection] = useState<ExecutionObservationQuery | null>(null),
    [analyzing, setAnalyzing] = useState(false)
  const [selectionIsInterval, setSelectionIsInterval] = useState(true)
  const [rangePreset, setRangePreset] = useState(initialState.rangePreset)
  const [search, setSearch] = useState(initial.search ?? ''),
    [source, setSource] = useState(initial.source ?? '')
  const [recordedBy, setRecordedBy] = useState(initial.recordedById ?? '')
  const [activity, setActivity] = useState(false)
  useEffect(() => {
    if (synthetic) return
    let active = true
    void executionViewLink(request, 'available').then((value) => {
      if (active) setActivity(value === true)
    })
    return () => {
      active = false
    }
  }, [synthetic, reload])
  const generation = useRef(0)
  const persist = (patch: Partial<ViewState>) => {
    const state: ViewState = {
      query,
      selected: id,
      expanded: [...expanded],
      expandedConversations: [...expandedConversations],
      timeScale,
      mode,
      live,
      rangePreset,
      ...patch
    }
    void request('invokeClientCommand', {
      commandKey: WORKBENCH_NAVIGATION_OPEN_COMMAND,
      payload: navigationPayload(viewKey, state)
    })
      .then((result) => {
        if (!actionSchema.parse(result).success) throw Error('Navigation rejected')
      })
      .catch(() => setError(t('actionFailed')))
  }
  const change = (patch: Partial<ExecutionObservationQuery>, liveState = live, nextPreset = rangePreset) => {
    const next = { ...query, ...patch, page: 1, asOf: undefined }
    setQuery(next)
    setRefreshScope(queryKey(next))
    persist({ query: next, live: liveState, rangePreset: nextPreset })
  }
  const open = (value: string) => {
    setLive(false)
    setId(value)
    persist({ selected: value, live: false })
  }
  const expand = (next: Set<string>) => {
    setExpanded(next)
    persist({ expanded: [...next] })
  }
  const turnPage = (page: number) => {
    const next = { ...query, page }
    setQuery(next)
    setRefreshScope(queryKey(next))
    persist({ query: next })
  }
  useEffect(() => {
    setQuery((current) => (queryKey(current) === queryKey(initialState.query) ? current : initialState.query))
    setRefreshScope(queryKey(initialState.query))
    setTimeScale(initialState.timeScale)
    setExpandedConversations(new Set(initialState.expandedConversations))
    setExpanded(new Set(initialState.expanded))
    setId(initialState.selected)
    setMode(initialState.mode)
    setLive(initialState.live)
    setRangePreset(initialState.rangePreset)
    setSearch(initialState.query.search ?? '')
    setSource(initialState.query.source ?? '')
    setRecordedBy(initialState.query.recordedById ?? '')
  }, [initialState])
  useEffect(() => {
    const version = ++generation.current
    setLoading(true)
    setError(null)
    request('requestData', {
      query: { page: query.page, pageSize: query.pageSize, parameters: queryParameters(query) }
    })
      .then((response) => {
        const result = z.object({ item: executionObservationOverviewSchema }).parse(response).item
        if (version === generation.current) setSnapshot({ data: result, scope: refreshScope })
      })
      .catch(() => {
        if (version === generation.current) {
          setError(t('failed'))
          setSnapshot((current) => (current?.scope === refreshScope ? current : null))
        }
      })
      .finally(() => {
        if (version === generation.current) setLoading(false)
      })
    return () => {
      generation.current++
    }
  }, [query, refreshScope, reload, t])
  useEffect(() => {
    if (!live) return
    const interval = window.setInterval(() => {
      if (document.hidden) return
      setQuery((current) => {
        const end = Date.now()
        return {
          ...current,
          from: new Date(end - (Date.parse(current.to) - Date.parse(current.from))).toISOString(),
          to: new Date(end).toISOString(),
          asOf: undefined
        }
      })
    }, 10000)
    return () => window.clearInterval(interval)
  }, [live])
  const range = (from: number, to: number, preset: TimeRangePreset = 'custom') => {
    if (!validTimeRange(from, to)) {
      setError(t('invalidRange'))
      return false
    }
    setError(null)
    setLive(false)
    setRangePreset(preset)
    change({ from: new Date(from).toISOString(), to: new Date(to).toISOString() }, false, preset)
    return true
  }
  const analyze = async () => {
    if (!data || analyzing) return
    setLive(false)
    setAnalyzing(true)
    setError(null)
    try {
      const prepared = analysisActionSchema.parse(
        await request('executeAction', { actionKey: 'analyze', input: data.query })
      )
      const sent = actionSchema.parse(
        await request('invokeClientCommand', {
          commandKey: ASSISTANT_CHAT_SEND_MESSAGE_COMMAND,
          payload: { text: `${t('analysisRequest')}\n${JSON.stringify(prepared.data.query)}` }
        })
      )
      if (!sent.success) throw Error('Host rejected analysis')
    } catch {
      setError(t('actionFailed'))
    } finally {
      setAnalyzing(false)
    }
  }
  const clear = () => {
    setSearch('')
    setSource('')
    setRecordedBy('')
    change({
      search: undefined,
      source: undefined,
      workspaceId: undefined,
      assistantId: undefined,
      unknownAssistantOnly: undefined,
      recordedById: undefined,
      statuses: undefined
    })
  }
  return (
    <main className="flex h-full min-h-0 min-w-0 flex-col bg-background text-foreground">
      <header className="shrink-0 space-y-3 border-b border-border px-4 py-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
            {activity && (
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  if (!(await executionViewLink(request, 'open'))) setError(t('actionFailed'))
                }}
              >
                {t('activityCenter')}
              </Button>
            )}
            {synthetic && <span className="text-xs text-muted-foreground">{t('sample')}</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              aria-label={t('refresh')}
              disabled={loading}
              onClick={() => setReload(reload + 1)}
            >
              <RefreshCw className={loading ? 'animate-spin motion-reduce:animate-none' : ''} />
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                const now = Date.now()
                const next = live
                  ? query
                  : {
                      ...query,
                      from: new Date(now - (Date.parse(query.to) - Date.parse(query.from))).toISOString(),
                      to: new Date(now).toISOString(),
                      asOf: undefined
                    }
                setLive(!live)
                setQuery(next)
                persist({ live: !live, query: next })
              }}
              aria-pressed={live}
            >
              {live ? <Pause /> : <Play />}
              {t(live ? 'live' : 'paused')}
            </Button>
            <Button onClick={() => void analyze()} disabled={!data || loading || analyzing}>
              {t(analyzing ? 'analyzing' : 'analyze')}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TimeRangeControl
            from={query.from}
            to={query.to}
            timeZone={query.timeZone}
            preset={rangePreset}
            live={live}
            onRange={range}
          />
          <WorkspaceFilter value={query.workspaceId} onChange={(workspaceId) => change({ workspaceId })} />
          <Select
            value={query.countingUnit}
            onValueChange={(value) =>
              change({ countingUnit: value === 'assistant_invocation' ? 'assistant_invocation' : 'root_execution' })
            }
          >
            <SelectTrigger className="w-44" aria-label={t('counting')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="root_execution">{t('roots')}</SelectItem>
              <SelectItem value="assistant_invocation">{t('invocations')}</SelectItem>
            </SelectContent>
          </Select>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="outline" size="icon" aria-label={t('selectStatus')}>
                <SlidersHorizontal />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-72 space-y-3">
              <Label>{t('recordedStatus')}</Label>
              <Select
                value={query.statuses?.[0] ?? 'all'}
                onValueChange={(value) =>
                  change({ statuses: value === 'all' ? undefined : [executionObservationStatusSchema.parse(value)] })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('all')}</SelectItem>
                  {executionObservationStatusSchema.options.map((status) => (
                    <SelectItem key={status} value={status}>
                      {t(status)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  change({ source: source || undefined })
                }}
              >
                <Label htmlFor="source">{t('source')}</Label>
                <Input
                  id="source"
                  maxLength={80}
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder={t('allSources')}
                />
                <Button type="submit" variant="outline" className="w-full">
                  {t('apply')}
                </Button>
              </form>
              <form
                className="space-y-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  const parsed = z
                    .string()
                    .uuid()
                    .optional()
                    .safeParse(recordedBy.trim() || undefined)
                  if (parsed.success) change({ recordedById: parsed.data })
                  else setError(t('invalidCreator'))
                }}
              >
                <Label htmlFor="recorded-by">{t('recordCreator')}</Label>
                <Input
                  id="recorded-by"
                  value={recordedBy}
                  onChange={(e) => setRecordedBy(e.target.value)}
                  placeholder={t('creatorId')}
                />
                <Button type="submit" variant="outline" className="w-full">
                  {t('applyFilter')}
                </Button>
              </form>
              <Button variant="ghost" className="w-full" onClick={clear}>
                {t('clear')}
              </Button>
            </PopoverContent>
          </Popover>
          <form
            className="flex min-w-48 flex-1 gap-1"
            onSubmit={(event) => {
              event.preventDefault()
              change({ search: search || undefined })
            }}
          >
            <Input
              aria-label={t('search')}
              maxLength={80}
              placeholder={t('search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Button type="submit" variant="ghost" size="icon" aria-label={t('search')}>
              <Search />
            </Button>
          </form>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 py-3">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"
          >
            <span>{error}</span>
            <Button variant="outline" size="sm" onClick={() => setReload(reload + 1)}>
              {t('retry')}
            </Button>
          </div>
        )}
        {loading && !data && (
          <p role="status" className="py-12 text-center text-sm text-muted-foreground">
            {t('loading')}
          </p>
        )}
        {data && snapshot && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <StatusSummary summary={data.summary} />
                {(query.assistantId || query.unknownAssistantOnly) && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => change({ assistantId: undefined, unknownAssistantOnly: undefined })}
                  >
                    {t('clearAssistant')}
                  </Button>
                )}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-1">
                {mode === 'timeline' && (
                  <ZoomControls
                    value={timeScale}
                    onChange={(value) => {
                      setTimeScale(value)
                      persist({ timeScale: value })
                    }}
                  />
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => expand(new Set(data.assistants.map((a) => a.id ?? 'unknown')))}
                >
                  {t('expandAll')}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => expand(new Set())}>
                  {t('collapseAll')}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t(mode === 'timeline' ? 'list' : 'timeline')}
                  onClick={() => {
                    const next = mode === 'timeline' ? 'list' : 'timeline'
                    setMode(next)
                    persist({ mode: next })
                  }}
                >
                  {mode === 'timeline' ? <List /> : <ChartNoAxesGantt />}
                </Button>
                <ObservationNotes data={data} />
              </div>
            </div>
            {!data.summary.total ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3">
                <h2 className="font-medium">{t('empty')}</h2>
                <Button variant="outline" onClick={clear}>
                  {t('clear')}
                </Button>
              </div>
            ) : mode === 'list' ? (
              <ExecutionList query={data.query} refreshScope={snapshot.scope} open={open} />
            ) : (
              <ExecutionTimeline
                data={data}
                refreshScope={snapshot.scope}
                timeScale={timeScale}
                setTimeScale={(value) => {
                  setTimeScale(value)
                  persist({ timeScale: value })
                }}
                expandedConversations={expandedConversations}
                setExpandedConversations={(next) => {
                  setExpandedConversations(next)
                  persist({ expandedConversations: [...next] })
                }}
                expanded={expanded}
                setExpanded={expand}
                open={open}
                focus={(assistantId) => change({ assistantId, unknownAssistantOnly: undefined })}
                changeRange={range}
                segment={(query) => {
                  setLive(false)
                  setSelectionIsInterval(true)
                  setSelection(query)
                }}
                inspect={(query) => {
                  setLive(false)
                  setSelectionIsInterval(false)
                  setSelection(query)
                }}
              />
            )}
            <footer className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>
                {t('assistants', { count: data.totalAssistants })} · {t('records', { count: data.summary.total })} ·{' '}
                {t('observedAt', { time: time(data.summary.observedAt, query.timeZone) })}
              </span>
              <div className="flex items-center gap-2">
                <Button variant="ghost" size="sm" onClick={() => setSummaryOpen(true)}>
                  {t('analysis')}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={data.page === 1 || loading}
                  onClick={() => turnPage(query.page - 1)}
                >
                  {t('previous')}
                </Button>
                <span>
                  {t('page', { page: data.page, pages: Math.max(1, Math.ceil(data.totalAssistants / data.pageSize)) })}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={data.page * data.pageSize >= data.totalAssistants || loading}
                  onClick={() => turnPage(query.page + 1)}
                >
                  {t('next')}
                </Button>
              </div>
            </footer>
          </>
        )}
      </div>
      <ExecutionDetail
        activity={activity}
        locate={range}
        timeZone={query.timeZone}
        id={id}
        close={() => {
          setId(null)
          persist({ selected: null })
        }}
        open={open}
      />
      <Dialog
        open={Boolean(selection)}
        onOpenChange={(value) => {
          if (!value) setSelection(null)
        }}
      >
        <DialogContent
          showCloseButton={false}
          {...(!selectionIsInterval ? { 'aria-describedby': undefined } : {})}
          className="flex max-h-[80vh] flex-col sm:max-w-2xl"
        >
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" className="absolute right-2 top-2" aria-label={t('close')}>
              <X />
            </Button>
          </DialogClose>
          <DialogHeader>
            <DialogTitle>{t(selectionIsInterval ? 'segment' : 'executionRecords')}</DialogTitle>
            {selectionIsInterval && (
              <DialogDescription>
                {selection && `${date(selection.from, query.timeZone)} — ${time(selection.to, query.timeZone)}`}
              </DialogDescription>
            )}
          </DialogHeader>
          {selection && (
            <ExecutionList
              query={selection}
              open={(id) => {
                setSelection(null)
                open(id)
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={summaryOpen} onOpenChange={setSummaryOpen}>
        <DialogContent showCloseButton={false}>
          <DialogClose asChild>
            <Button variant="ghost" size="icon-sm" className="absolute right-2 top-2" aria-label={t('close')}>
              <X />
            </Button>
          </DialogClose>
          <DialogHeader>
            <DialogTitle>{t('analysis')}</DialogTitle>
            <DialogDescription className="sr-only">{t('resultCurrent')}</DialogDescription>
          </DialogHeader>
          {summaryOpen && data && <SummaryMetrics query={data.query} />}
        </DialogContent>
      </Dialog>
    </main>
  )
}

function App() {
  const [context, setContext] = useState<{
    locale: string
    state: ViewState
    revision: number
    viewKey: string
    synthetic: boolean
  } | null>(null)
  useEffect(
    () =>
      connect(
        (init) => {
          const locale = i18n(init.locale)
          document.documentElement.lang = locale.locale
          setContext({
            locale: init.locale,
            state: fromViewQuery(init.query),
            revision: init.revision,
            viewKey: init.viewKey,
            synthetic: init.synthetic
          })
        },
        () => setContext(null)
      ),
    []
  )
  const locale = useMemo(() => i18n(context?.locale ?? 'en-US'), [context?.locale])
  if (!context) return null
  return (
    <I18nContext.Provider value={locale}>
      <View
        key={context.revision}
        initialState={context.state}
        viewKey={context.viewKey}
        synthetic={context.synthetic}
      />
    </I18nContext.Provider>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
