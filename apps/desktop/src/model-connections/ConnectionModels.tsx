import { useState } from 'react'
import { invoke } from '../host'
import { t } from '../i18n'
import { Button, Dialog, DialogContent, DialogTitle, DialogDescription, Input, Switch } from '../ui'
import { Plus, RefreshCw } from '@/icons/hugeicons'
import { Choice, modelTypeLabel, ProviderIcon, SearchField } from './Provider'
import { CredentialFields, useCredentials } from './CredentialFields'
import { useUsageResource } from '../usage/shared'
import type { Connection, Provider, Model, Discovered } from '../usage/management'

type Props = { provider: Provider; connection: Connection; generation: number; onBack: () => void }
type EditProps = Props & { busy: boolean; setBusy: (pending: boolean) => void; onDone: (message: string) => void }
const keyOf = (m: Model) => JSON.stringify([m.modelType, m.model])

function ManualModel({ provider, connection, generation, onBack, onDone, busy, setBusy }: EditProps) {
  const [type, setType] = useState(provider.modelTypes[0] || '')
  const [model, setModel] = useState('')
  const [failed, setFailed] = useState(false)
  const form = useCredentials(provider.modelFields, type)
  async function save() {
    if (busy || !form.valid || !model.trim() || !type) return
    setBusy(true)
    try {
      await invoke('addConnectionModel', {
        generation,
        id: connection.id,
        model: model.trim(),
        modelType: type,
        credentials: form.credentials
      })
      onDone(t('Model saved. Enable it below.'))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <Choice label={t('Model type')} value={type} onChange={setType}>
        {provider.modelTypes.map((value) => (
          <option key={value} value={value}>
            {modelTypeLabel(value)}
          </option>
        ))}
      </Choice>
      <label className="flex flex-col gap-2">
        <span className="font-medium">{t('Model ID')}</span>
        <Input className="h-9" value={model} onChange={(e) => setModel(e.target.value)} />
      </label>
      <CredentialFields form={form} disabled={busy} />
      {failed && (
        <p role="alert" className="text-destructive">
          {t('Could not save model. Check the model ID and credentials.')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          {t('Cancel')}
        </Button>
        <Button type="button" disabled={!type || !model.trim() || !form.valid} onClick={() => void save()}>
          {t('Verify and save')}
        </Button>
      </div>
    </fieldset>
  )
}

function ModelImport({ provider, connection, generation, onBack, onDone, busy, setBusy }: EditProps) {
  const [revision, setRevision] = useState(0)
  const [selected, setSelected] = useState(new Set<string>())
  const [types, setTypes] = useState(new Map<string, string>())
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState('')
  const ref = { generation, id: connection.id }
  const list = useUsageResource(String(revision), () => invoke('discoverConnectionModels', ref))
  const supported = provider.modelTypes.filter((v) => ['llm', 'text-embedding', 'rerank'].includes(v))
  const typeOf = (m: Discovered) =>
    types.get(m.model) || (m.modelType && supported.includes(m.modelType) ? m.modelType : '')
  const models = (list.data || [])
    .filter((m) => selected.has(m.model))
    .map((m) => ({ model: m.model, modelType: typeOf(m), configuration: m.configuration }))
  const matches = list.data?.filter((m) => matchesModel(m, filter))
  async function submit() {
    if (busy) return
    setBusy(true)
    try {
      const result = await invoke('importConnectionModels', { ...ref, models })
      onDone(t('Imported {{count}} models. Enable them below.', { count: result.added }))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3">
      <p className="text-muted-foreground">
        {t('Sync uses the provider’s available models. Existing custom models are kept.')}
      </p>
      {list.loading && <p role="status">{t('Fetching models…')}</p>}
      {list.error && (
        <div className="space-y-2">
          <p role="alert" className="text-destructive">
            {t('Could not fetch models.')}
          </p>
          <Button type="button" variant="outline" onClick={() => setRevision((n) => n + 1)}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {list.data?.length === 0 && <p>{t('No new models found.')}</p>}
      {!!list.data?.length && <SearchField label={t('Search models')} value={filter} onChange={setFilter} />}
      <div className="max-h-72 divide-y overflow-y-auto">
        {!!list.data?.length && !matches?.length && (
          <p className="py-6 text-center text-muted-foreground">{t('No matching models')}</p>
        )}
        {matches?.map((m) => (
          <div key={m.model} className="flex flex-wrap items-center gap-3 py-2 pr-2">
            <label className="flex min-w-0 flex-1 items-center gap-3">
              <input
                className="size-4 shrink-0 accent-primary"
                type="checkbox"
                checked={selected.has(m.model)}
                onChange={(e) => {
                  const next = new Set(selected)
                  if (e.target.checked) next.add(m.model)
                  else next.delete(m.model)
                  setSelected(next)
                }}
              />
              <span className="break-all">{m.model}</span>
            </label>
            {m.modelType && supported.includes(m.modelType) ? (
              <span className="text-xs text-muted-foreground">{modelTypeLabel(m.modelType)}</span>
            ) : (
              <Choice
                value={typeOf(m)}
                label={t('Model type')}
                onChange={(v) => setTypes(new Map(types).set(m.model, v))}
              >
                <option value="">{t('Select an option')}</option>
                {supported.map((v) => (
                  <option key={v} value={v}>
                    {modelTypeLabel(v)}
                  </option>
                ))}
              </Choice>
            )}
          </div>
        ))}
      </div>
      {failed && (
        <p role="alert" className="text-destructive">
          {t('Could not import models.')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={onBack}>
          {t('Cancel')}
        </Button>
        <Button
          type="button"
          disabled={!models.length || models.length > 1000 || models.some((m) => !m.modelType)}
          onClick={() => void submit()}
        >
          {t('Import selected ({{count}})', { count: models.length })}
        </Button>
      </div>
    </fieldset>
  )
}

function matchesModel(m: { model: string; label: string }, filter: string) {
  const needle = filter.trim().toLowerCase()
  return m.model.toLowerCase().includes(needle) || m.label.toLowerCase().includes(needle)
}

export function ConnectionModels(props: Props & { apiBase: string }) {
  const { generation, connection, provider, onBack } = props
  const [view, setView] = useState<'list' | 'import' | 'manual'>('list')
  const [revision, setRevision] = useState(0)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState('')
  const [selection, setSelection] = useState<Set<string>>()
  const ref = { generation, id: connection.id }
  const { data, loading, error } = useUsageResource(String(revision), () => invoke('connectionModels', ref))
  const enabled = (m: Model & { enabled: boolean }) => selection?.has(keyOf(m)) ?? m.enabled
  const matches = data?.models.filter((m) => matchesModel(m, filter))
  function done(message: string) {
    setNotice(message)
    setFilter('')
    setSelection(undefined)
    setFailed(false)
    setView('list')
    setRevision((n) => n + 1)
  }
  async function toggle(model: Model) {
    if (!data || busy) return
    setBusy(true)
    setFailed(false)
    setNotice('')
    const models = data.models
      .filter((m) => (keyOf(m) === keyOf(model) ? !enabled(m) : enabled(m)))
      .map(({ model, modelType }) => ({ model, modelType }))
    try {
      await invoke('enableConnectionModels', { ...ref, models })
      setSelection(new Set(models.map(keyOf)))
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }
  const edit = { ...props, busy, setBusy, onBack: () => setView('list'), onDone: done }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onBack()
      }}
    >
      <DialogContent className="flex max-h-[88vh] flex-col gap-4 p-6 sm:max-w-[36rem]" showCloseButton={!busy}>
        <div className="flex items-center gap-3 pr-6">
          <ProviderIcon apiBase={props.apiBase} provider={provider} />
          <div className="min-w-0">
            <DialogTitle>
              {t(view === 'list' ? 'Manage models' : view === 'manual' ? 'Add model' : 'Fetch models')}
            </DialogTitle>
            <DialogDescription className="mt-1 truncate" title={connection.name}>
              {connection.name}
              {view === 'list' &&
                data &&
                ' · ' +
                  t('{{enabled}} of {{total}} enabled', {
                    enabled: data.models.filter(enabled).length,
                    total: data.models.length
                  })}
            </DialogDescription>
          </div>
        </div>
        {view !== 'list' ? (
          <div className="-mx-2 min-h-0 overflow-y-auto px-2 py-1">
            {view === 'manual' ? <ManualModel {...edit} /> : <ModelImport {...edit} />}
          </div>
        ) : (
          <>
            {notice && (
              <p role="status" className="text-muted-foreground">
                {notice}
              </p>
            )}
            {loading && <p role="status">{t('Fetching models…')}</p>}
            {error && (
              <div className="flex items-center justify-between gap-2">
                <p role="alert">{t('Could not fetch models.')}</p>
                <Button type="button" variant="outline" onClick={() => done('')}>
                  {t('Retry')}
                </Button>
              </div>
            )}
            {data && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  {!!data.models.length && (
                    <SearchField label={t('Search models')} value={filter} onChange={setFilter} />
                  )}
                  {data.discoverySupported && (
                    <Button type="button" size="lg" variant="outline" disabled={busy} onClick={() => setView('import')}>
                      <RefreshCw />
                      {t('Fetch models')}
                    </Button>
                  )}
                  {provider.custom && (
                    <Button type="button" size="lg" disabled={busy} onClick={() => setView('manual')}>
                      <Plus />
                      {t('Add model')}
                    </Button>
                  )}
                </div>
                {failed && (
                  <p role="alert" className="text-destructive">
                    {t('Could not update enabled models. Check for default model dependencies.')}
                  </p>
                )}
                {!matches?.length ? (
                  <p className="rounded-xl bg-muted/40 py-8 text-center text-muted-foreground">
                    {t(data.models.length ? 'No matching models' : 'No models configured.')}
                  </p>
                ) : (
                  <div className="min-h-0 divide-y overflow-y-auto border-t [scrollbar-width:thin]">
                    {matches.map((m) => (
                      <div className="flex items-center justify-between gap-3 py-3 pr-3" key={keyOf(m)}>
                        <div className="min-w-0 break-all">
                          <span className="font-medium">{m.label}</span>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {modelTypeLabel(m.modelType)}
                            {m.label !== m.model ? ' · ' + m.model : ''}
                          </p>
                        </div>
                        <Switch
                          aria-label={t('Enable {{name}}', { name: m.model })}
                          checked={enabled(m)}
                          disabled={busy}
                          onCheckedChange={() => void toggle(m)}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
