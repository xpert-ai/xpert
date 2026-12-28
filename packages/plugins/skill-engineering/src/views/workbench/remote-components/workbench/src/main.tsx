import React, { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { connect, type RemoteComponentInit } from '@xpert-ai/plugin-sdk/remote-component'
import {
  applyRemoteComponentTheme,
  Button,
  Input,
  Label,
  Textarea,
  Badge,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter
} from '@xpert-ai/shadcn-ui'
import { ArrowLeft, BookOpen, RefreshCw, FileCode2, GitBranch } from '@/icons/hugeicons'
import { skillTriageSchema, type SkillRequestSummary } from '@xpert-ai/contracts'
import { configureDebug, debug } from './debug'
import { Feedback } from './feedback'
import { RequestActions } from './request-actions'
import { Registration, Evaluation } from './management'
import { gateway } from './gateway'
import { labels, normalizeLocale, statusLabel } from './labels'
import { screenSchema, type Screen, type ViewState } from './contracts'
import { ViewSelect } from './view-select'

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <div className="border-b pb-3">
        <h2 className="text-base font-semibold">{title}</h2>
        {hint && <p className="mt-1 text-sm leading-6 text-muted-foreground">{hint}</p>}
      </div>
      <div className="py-4">{children}</div>
    </section>
  )
}
function App({ init }: { init: RemoteComponentInit }) {
  const t = labels(normalizeLocale(init.locale))
  const [screen, setScreen] = useState<Screen>('overview'),
    [selectionId, setSelection] = useState<string>(),
    [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [draftSearch, setDraftSearch] = useState(''),
    [data, setData] = useState<ViewState>(),
    [reload, setReload] = useState(0),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [status, setStatus] = useState(''),
    [busy, setBusy] = useState(false),
    [triage, setTriage] = useState<SkillRequestSummary>(),
    [kind, setKind] = useState<typeof skillTriageSchema.shape.kind._type>('insufficient_evidence'),
    [note, setNote] = useState(''),
    [deliveryBindingId, setDeliveryBindingId] = useState('')
  useEffect(() => {
    const parsed = screenSchema.safeParse(init.initialQuery?.parameters?.screen)
    setScreen(parsed.success ? parsed.data : 'overview')
    setSelection(init.initialQuery?.selectionId)
    const incomingPage = Number(init.initialQuery?.parameters?.page ?? init.initialQuery?.page ?? 1)
    setPage(Number.isInteger(incomingPage) && incomingPage > 0 ? incomingPage : 1)
    const incomingSearch =
      typeof init.initialQuery?.parameters?.search === 'string' ? init.initialQuery.parameters.search.slice(0, 200) : ''
    setSearch(incomingSearch)
    setDraftSearch(incomingSearch)
    debug('stateApplied', { screen: parsed.success ? parsed.data : 'overview' })
  }, [init.initialQuery])
  useEffect(() => {
    let live = true
    setLoading(true)
    setError('')
    gateway
      .read({ screen, selectionId, page, pageSize: 20, search })
      .then((value) => {
        if (live) setData(value)
      })
      .catch(() => {
        if (live) {
          setError(t('failure'))
          setData(undefined)
        }
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
    }
  }, [screen, selectionId, page, search, reload, t('failure')])
  function navigate(next: Screen, id?: string, nextPage = 1, nextSearch = '') {
    if (!init.viewKey) {
      setError(t('failure'))
      return
    }
    // The host commits navigation through init.initialQuery. Rendering the next
    // screen on command acknowledgement races the subsequent scope reset and
    // can discard a dialog the user just opened.
    gateway.navigate(init.viewKey, next, id, nextPage, nextSearch).catch(() => setError(t('failure')))
  }
  async function act(action: Parameters<typeof gateway.act>[0], input: object) {
    setBusy(true)
    setError('')
    setStatus('')
    try {
      await gateway.act(action, input)
      setStatus(t('recorded'))
      setTriage(undefined)
      setReload((v) => v + 1)
    } catch {
      setError(t('failure'))
    } finally {
      setBusy(false)
    }
  }
  const deliveryBindings = data?.screen === 'skill' ? data.skill.deliveryBindings : []
  const needsDeliveryBinding = ['skill_defect', 'capability_gap'].includes(kind) && deliveryBindings.length > 1
  const changeUrl = data?.screen === 'skill' ? (data.skill.changeRequest?.url ?? data.skill.pullRequestUrl) : undefined
  const safeChangeUrl = changeUrl && /^https?:\/\//i.test(changeUrl) ? changeUrl : undefined
  const collection =
    data?.screen === 'overview'
      ? data.catalog
      : data?.screen === 'requests' || data?.screen === 'skill'
        ? data.requests
        : undefined
  return (
    <main className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="shrink-0 border-b px-6 pt-5">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{t('title')}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
          </div>
          <Button variant="ghost" disabled={loading || busy} onClick={() => setReload((v) => v + 1)}>
            <RefreshCw size={16} />
            {t('refresh')}
          </Button>
        </div>
        <nav aria-label={t('title')} className="mt-5 flex flex-wrap gap-3">
          {(['overview', 'requests', 'setup'] as const)
            .filter(
              (key) =>
                !(data?.screen === 'requests' && data.feedbackOnly && key !== 'requests') &&
                (key !== 'setup' || data?.screen === 'setup' || (data && 'canRegister' in data && data.canRegister))
            )
            .map((key) => (
              <Button
                variant="ghost"
                key={key}
                type="button"
                aria-current={(data?.screen ?? screen) === key ? 'page' : undefined}
                className={`min-h-11 rounded-none border-0 border-b-2 px-1 ${(data?.screen ?? screen) === key ? 'border-foreground font-semibold' : 'border-transparent text-muted-foreground'}`}
                onClick={() => navigate(key)}
              >
                {t(key)}
              </Button>
            ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-auto px-6 pb-6">
        {error && (
          <p role="alert" className="mt-4 rounded-md border border-destructive/30 p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        {status && (
          <p role="status" className="mt-4 text-sm text-success">
            {status}
          </p>
        )}
        {screen === 'overview' && data?.screen !== 'requests' && (
          <div className="mt-5 max-w-md">
            <Label htmlFor="skill-search" className="mb-2">
              {t('search')}
            </Label>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault()
                navigate(screen, selectionId, 1, draftSearch)
              }}
            >
              <Input
                id="skill-search"
                value={draftSearch}
                maxLength={200}
                onChange={(e) => setDraftSearch(e.target.value)}
              />
              <Button variant="outline" type="submit">
                {t('search')}
              </Button>
            </form>
          </div>
        )}
        {loading ? (
          <p role="status" className="py-10 text-sm text-muted-foreground">
            {t('loading')}
          </p>
        ) : (
          <>
            {data?.screen === 'setup' && (
              <Registration
                options={data.options}
                text={t}
                updated={() => setReload((v) => v + 1)}
                inspect={(id) => navigate('skill', id)}
              />
            )}
            {data?.screen === 'overview' && (
              <Section
                title={t('recordCount', { title: t('overview'), count: data.catalog.total })}
                hint={t('reviewHint')}
              >
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b text-muted-foreground">
                      <tr>
                        <th className="py-3 font-medium">{t('name')}</th>
                        <th className="px-4 py-3 font-medium">{t('publishedVersion')}</th>
                        <th aria-label={t('inspect')} />
                      </tr>
                    </thead>
                    <tbody>
                      {data.catalog.items.map((skill) => (
                        <tr key={skill.id} className="border-b last:border-b-0">
                          <td className="py-5">
                            <div className="flex items-start gap-3">
                              <BookOpen size={20} className="mt-1 shrink-0 text-muted-foreground" />
                              <div>
                                <Button
                                  variant="link"
                                  className="h-auto justify-start whitespace-normal p-0 text-left font-semibold text-foreground"
                                  onClick={() => navigate('skill', skill.id)}
                                >
                                  {skill.name}
                                </Button>
                                <p className="mt-1 max-w-lg leading-6 text-muted-foreground">{skill.description}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-4 break-all font-mono text-xs">
                            {skill.publishedVersionId ?? t('status.draft')}
                          </td>
                          <td>
                            <Button variant="outline" onClick={() => navigate('skill', skill.id)}>
                              {t('inspect')}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Section>
            )}
            {data?.screen === 'skill' && (
              <>
                <Button variant="ghost" className="mt-4" onClick={() => navigate('overview')}>
                  <ArrowLeft size={16} />
                  {t('back')}
                </Button>
                <Section title={data.skill.name} hint={data.skill.description}>
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge variant="secondary">{t('revision', { value: data.skill.revision })}</Badge>
                    <span className="min-w-0 break-all text-sm">
                      {t('publishedRevision', { value: data.skill.publishedVersionId ?? t('status.draft') })}
                    </span>
                  </div>
                  <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-[7rem_1fr]">
                    <dt className="text-muted-foreground">{t('path')}</dt>
                    <dd className="break-all">{data.skill.source.skillPath}</dd>
                    <dt className="text-muted-foreground">{t('commit')}</dt>
                    <dd className="break-all font-mono text-xs">{data.skill.source.commit}</dd>
                    <dt className="text-muted-foreground">{t('project')}</dt>
                    <dd className="break-all font-mono text-xs">{data.skill.engineeringProjectId}</dd>
                  </dl>
                  {safeChangeUrl && (
                    <a
                      className="mt-4 inline-flex min-h-11 items-center gap-2 text-sm underline"
                      href={safeChangeUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <GitBranch size={16} />
                      {t('prLink')}
                    </a>
                  )}
                </Section>
                <Button
                  variant="outline"
                  onClick={() => gateway.pipeline(data.skill.engineeringProjectId).catch(() => setError(t('failure')))}
                >
                  {t('pipeline')}
                </Button>
                {data.skill.permissions.freezeEvaluation && (
                  <div className="mt-3">
                    <Evaluation skill={data.skill} text={t} updated={() => setReload((v) => v + 1)} />
                  </div>
                )}
                <Section title={t('files')} hint={t('filesHint')}>
                  <ul className="divide-y">
                    {data.skill.files.map((file) => (
                      <li className="flex items-center gap-3 py-3 text-sm" key={file.path}>
                        <FileCode2 size={16} className="shrink-0 text-muted-foreground" />
                        <span className="min-w-0 flex-1 break-all">{file.path}</span>
                        <span className="text-xs text-muted-foreground">{t('fileBytes', { size: file.size })}</span>
                      </li>
                    ))}
                  </ul>
                </Section>
                <Section title={t('feedback')}>
                  {data.requests.items.map((request) => (
                    <article key={request.id} className="border-b py-5 first:pt-0">
                      <div className="flex items-start justify-between gap-3">
                        <h3 className="font-medium">{request.summary}</h3>
                        <Badge variant="secondary">
                          {request.triage ? statusLabel(request.triage.kind, t) : t('untriaged')}
                        </Badge>
                      </div>
                      <p className="mt-3 text-sm leading-6">
                        <span className="text-muted-foreground">{t('expectedLabel')}</span>
                        {request.expected}
                      </p>
                      <p className="mt-1 text-sm leading-6">
                        <span className="text-muted-foreground">{t('actualLabel')}</span>
                        {request.actual}
                      </p>
                      <p className="mt-3 text-sm font-medium">
                        {t('progress', {
                          value:
                            request.verification?.verdict === 'confirmed'
                              ? t('confirmedByUser')
                              : request.verification?.verdict === 'still_failing'
                                ? t('status.still_failing')
                                : request.adoptionChoice === 'defer'
                                  ? t('status.deferred')
                                  : request.adoptedVersionId
                                    ? t('awaitingUserVerification')
                                    : request.changeId
                                      ? t('linkedCandidate')
                                      : request.triage
                                        ? t('status.triaged')
                                        : t('untriaged')
                        })}
                      </p>
                      {request.adoptedVersionId && (
                        <p className="mt-2 break-all font-mono text-xs">
                          {t('adoption', { value: request.adoptedVersionId })}
                        </p>
                      )}
                      {request.verification && (
                        <p className="mt-2 text-sm leading-6">{t('result', { value: request.verification.summary })}</p>
                      )}
                      {request.changeId && (
                        <Button
                          variant="outline"
                          className="mr-3 mt-4"
                          onClick={() => gateway.evolution(request.changeId!).catch(() => setError(t('failure')))}
                        >
                          {t('openReview')}
                        </Button>
                      )}
                      {data.skill.permissions.triage && !request.changeId && (
                        <Button
                          variant="outline"
                          className="mt-4"
                          onClick={() => {
                            setTriage(request)
                            setError('')
                            setDeliveryBindingId('')
                            setNote(request.triage?.summary ?? '')
                            setKind(request.triage?.kind ?? 'insufficient_evidence')
                          }}
                        >
                          {t('triage')}
                        </Button>
                      )}
                    </article>
                  ))}
                </Section>
              </>
            )}
            {data?.screen === 'requests' && (
              <div className="mt-5">
                <Feedback text={t} updated={() => setReload((v) => v + 1)} />
              </div>
            )}
            {data?.screen === 'requests' && (
              <Section title={t('requests')} hint={t('userHint')}>
                {data.requests.items.map((request) => (
                  <article key={request.id} className="border-b py-5 first:pt-0">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-medium">{request.summary}</h3>
                      <Badge variant="secondary">{statusLabel(request.progress, t)}</Badge>
                    </div>
                    {request.triage && (
                      <p className="mt-3 text-sm leading-6 text-muted-foreground">{request.triage.summary}</p>
                    )}
                    <dl className="mt-4 grid gap-2 text-sm sm:grid-cols-[8rem_1fr]">
                      <dt className="text-muted-foreground">{t('available')}</dt>
                      <dd className="break-all font-mono text-xs">{request.availableVersionId ?? t('noVersion')}</dd>
                      <dt className="text-muted-foreground">{t('status.adopted')}</dt>
                      <dd className="break-all font-mono text-xs">{request.adoptedVersionId ?? t('noVersion')}</dd>
                    </dl>
                    <RequestActions item={request} text={t} updated={() => setReload((value) => value + 1)} />
                    {request.verification && (
                      <p className="mt-4 text-sm">{t('result', { value: request.verification.summary })}</p>
                    )}
                  </article>
                ))}
              </Section>
            )}
            {collection?.total === 0 && <p className="py-8 text-sm text-muted-foreground">{t('empty')}</p>}
          </>
        )}
        {collection && collection.total > collection.pageSize && (
          <footer className="mt-5 flex items-center justify-end gap-3">
            <span className="text-sm text-muted-foreground">
              {t('pageNumber', { current: page, total: Math.ceil(collection.total / collection.pageSize) })}
            </span>
            <Button
              variant="outline"
              disabled={loading || page <= 1}
              onClick={() => navigate(screen, selectionId, page - 1, search)}
            >
              {t('previous')}
            </Button>
            <Button
              variant="outline"
              disabled={loading || page * collection.pageSize >= collection.total}
              onClick={() => navigate(screen, selectionId, page + 1, search)}
            >
              {t('next')}
            </Button>
          </footer>
        )}
      </div>
      <Dialog
        open={!!triage}
        onOpenChange={(open) => {
          if (!open && !busy) setTriage(undefined)
        }}
      >
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-w-0 flex-col sm:max-w-lg">
          <DialogHeader className="min-w-0 shrink-0 pr-8 [overflow-wrap:anywhere]">
            <DialogTitle className="leading-snug">{t('triage')}</DialogTitle>
          </DialogHeader>
          <div className="-m-1 grid min-h-0 min-w-0 grid-cols-1 gap-4 overflow-y-auto p-1">
            <DialogDescription className="[overflow-wrap:anywhere]">{triage?.summary}</DialogDescription>
            <Label htmlFor="triage-kind">{t('triage')}</Label>
            <ViewSelect
              disabled={busy}
              id="triage-kind"
              value={kind}
              onValueChange={(value) => setKind(skillTriageSchema.shape.kind.parse(value))}
              options={skillTriageSchema.shape.kind.options.map((value) => ({ value, label: statusLabel(value, t) }))}
            />
            {needsDeliveryBinding && (
              <>
                <Label htmlFor="triage-delivery">{t('deliveryBinding')}</Label>
                <ViewSelect
                  id="triage-delivery"
                  disabled={busy}
                  value={deliveryBindingId}
                  onValueChange={setDeliveryBindingId}
                  options={deliveryBindings.map((binding) => ({ value: binding.id, label: binding.title }))}
                />
              </>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <Label htmlFor="triage-note">{t('note')}</Label>
            <Textarea
              disabled={busy}
              id="triage-note"
              className="min-w-0 max-w-full resize-y"
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>
          <DialogFooter className="min-w-0 shrink-0">
            <Button variant="outline" disabled={busy} onClick={() => setTriage(undefined)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={busy || !note.trim() || (needsDeliveryBinding && !deliveryBindingId)}
              onClick={() =>
                triage &&
                void act('triage', {
                  requestId: triage.id,
                  expectedRevision: triage.revision,
                  kind,
                  summary: note,
                  ...(needsDeliveryBinding ? { deliveryBindingId } : {})
                })
              }
            >
              {t('classify')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  )
}
const root = createRoot(document.getElementById('root')!)
let generation = 0
connect(
  (init, changed) => {
    configureDebug(init.debug)
    debug('initReceived')
    applyRemoteComponentTheme(normalizeLocale(init.locale), init.theme)
    if (changed) generation++
    root.render(<App key={generation} init={init} />)
  },
  () => root.render(null)
)
