import { useState } from 'react'
import { LoaderCircle, MoreHorizontal, Pencil, Plus, RefreshCw, Trash2 } from '@/icons/hugeicons'
import { HostError, invoke } from '../host'
import { t } from '../i18n'
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Switch } from '../ui'
import type { Connection, Directory, Provider } from '../usage/management'
import { useUsageResource } from '../usage/shared'
import { DefaultModels } from './DefaultModels'
import { PlanConnections } from './PlanConnections'
import { ConnectionEditor } from './ConnectionEditor'
import { ConnectionModels } from './ConnectionModels'
import { modelTypeLabel, ProviderIcon, SearchField } from './Provider'

type Editor = { provider: Provider; connection?: Connection }

function matchesType(type: string, query: string) {
  return type.toLowerCase().includes(query) || modelTypeLabel(type).toLowerCase().includes(query)
}

function ProviderTile({
  apiBase,
  provider,
  query,
  onAdd
}: {
  apiBase: string
  provider: Provider
  query: string
  onAdd: () => void
}) {
  // Show the matching capability even when the provider lists it after the first two.
  const rank = (type: string) => (query && matchesType(type, query) ? 0 : type === 'llm' ? 1 : 2)
  const types = [...provider.modelTypes].sort((a, b) => rank(a) - rank(b)).map(modelTypeLabel)
  const title = types.join(' · ')
  return (
    <button
      type="button"
      onClick={onAdd}
      aria-label={t('Connect to {{provider}}', { provider: provider.label })}
      title={[provider.label, title].filter(Boolean).join('\n')}
      className="group flex min-w-0 items-center gap-3 rounded-2xl border bg-card px-4 py-4 text-left text-card-foreground transition-colors hover:border-foreground/25 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <ProviderIcon provider={provider} apiBase={apiBase} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{provider.label}</span>
        {types.length > 0 && (
          <span className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
            <span className="truncate">{types.slice(0, 2).join(' · ')}</span>
            {types.length > 2 && <span className="shrink-0 tabular-nums">+{types.length - 2}</span>}
          </span>
        )}
      </span>
      <Plus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" />
    </button>
  )
}

function MyConnections({
  apiBase,
  directory,
  onEdit,
  onModels,
  onChange
}: {
  apiBase: string
  directory: Directory
  onEdit: (editor: Editor) => void
  onModels: (id: string) => void
  onChange: () => void
}) {
  const [deleting, setDeleting] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  async function change(c: Connection, remove = false) {
    if (busy) return
    setBusy(true)
    setFailed('')
    const ref = { generation: directory.generation, id: c.id }
    try {
      if (remove) await invoke('deleteConnection', ref)
      else await invoke('enableConnection', { ...ref, enabled: !c.enabled })
      onChange()
    } catch (error) {
      setFailed(error instanceof HostError ? error.message : t('The operation failed. Please retry.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="space-y-3">
      <h3 className="text-base font-semibold">
        {t('My connections')}{' '}
        <span className="ml-1 text-sm font-normal text-muted-foreground">{directory.connections.length}</span>
      </h3>
      {failed && (
        <p role="alert" className="text-destructive">
          {failed}
        </p>
      )}
      <div className="divide-y rounded-2xl border bg-card">
        {directory.connections.map((c) => {
          const provider = directory.providers.find((p) => p.provider === c.provider)
          const providerName = provider?.label || c.provider
          const status = !provider ? 'Unavailable' : !c.valid ? 'Check credentials' : c.enabled ? 'Enabled' : 'Disabled'
          return (
            <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
              <div className="flex min-w-0 flex-[1_1_13rem] items-center gap-3">
                <ProviderIcon apiBase={apiBase} provider={provider} />
                <div className="min-w-0">
                  <h4 title={c.name} className="truncate font-medium">
                    {c.name}
                  </h4>
                  <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                    {c.name !== providerName && <span className="truncate">{providerName}</span>}
                    <span className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`size-1.5 rounded-full ${!provider || !c.valid ? 'bg-amber-500' : c.enabled ? 'bg-emerald-500' : 'bg-muted-foreground/50'}`}
                      />
                      {t(status)}
                    </span>
                  </div>
                </div>
              </div>
              {deleting === c.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span>{t('Delete this connection and its models?')}</span>
                  <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setDeleting('')}>
                    {t('Cancel')}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={busy}
                    onClick={() => void change(c, true)}
                  >
                    {t('Confirm deletion')}
                  </Button>
                </div>
              ) : (
                <div className="ml-auto flex items-center gap-3">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!provider || busy}
                    onClick={() => onModels(c.id)}
                  >
                    {t('Manage models')}
                  </Button>
                  <Switch
                    aria-label={t('Enable {{name}}', { name: c.name })}
                    checked={c.enabled}
                    disabled={busy || (!provider && !c.enabled)}
                    onCheckedChange={() => void change(c)}
                  />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={busy}
                        aria-label={t('Actions for {{name}}', { name: c.name })}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-auto max-w-60">
                      <DropdownMenuItem
                        disabled={!provider}
                        onSelect={() => provider && onEdit({ provider, connection: c })}
                      >
                        <Pencil />
                        {t('Edit connection')}
                      </DropdownMenuItem>
                      <DropdownMenuItem variant="destructive" disabled={c.enabled} onSelect={() => setDeleting(c.id)}>
                        <Trash2 />
                        {t('Delete')}
                      </DropdownMenuItem>
                      {c.enabled && (
                        <p className="px-2 py-1 text-xs text-muted-foreground">
                          {t('Disable the connection before deleting it.')}
                        </p>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}

export function ModelConnections({ apiBase, onUsage }: { apiBase: string; onUsage: () => void }) {
  const [planRevision, setPlanRevision] = useState(0)
  return (
    <div className="space-y-8 text-sm">
      <DefaultModels apiBase={apiBase} />
      <PlanConnections revision={planRevision} apiBase={apiBase} onUsage={onUsage} />
      <PersonalConnections apiBase={apiBase} onRefreshPlan={() => setPlanRevision((n) => n + 1)} />
    </div>
  )
}

function PersonalConnections({ apiBase, onRefreshPlan }: { apiBase: string; onRefreshPlan: () => void }) {
  const [revision, setRevision] = useState(0)
  const [editor, setEditor] = useState<Editor>()
  const [selected, setSelected] = useState<string | null>()
  const [search, setSearch] = useState('')
  function refresh(id?: string | null) {
    setEditor(undefined)
    setSelected(id)
    setRevision((n) => n + 1)
  }
  const { data, loading, error } = useUsageResource(String(revision), () => invoke('personalConnections'))
  const connection = data?.connections.find((c) => c.id === selected)
  const provider = data?.providers.find((p) => p.provider === connection?.provider)
  const query = search.trim().toLowerCase()
  const matches =
    data?.providers.filter(
      (p) =>
        p.label.toLowerCase().includes(query) ||
        p.provider.toLowerCase().includes(query) ||
        p.modelTypes.some((type) => matchesType(type, query))
    ) ?? []
  if (loading)
    return (
      <p role="status" className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" />
        {t('Loading connections…')}
      </p>
    )
  if (!data)
    return (
      <div className="space-y-3 text-sm">
        <p role="alert">
          {error instanceof HostError && error.status === 403
            ? t('This account does not have access.')
            : t('Could not load connections.')}
        </p>
        <Button type="button" variant="outline" onClick={() => refresh()}>
          {t('Retry')}
        </Button>
      </div>
    )
  return (
    <div className="space-y-8 text-sm">
      {!!data.connections.length && (
        <MyConnections
          apiBase={apiBase}
          directory={data}
          onEdit={setEditor}
          onModels={setSelected}
          onChange={() => refresh()}
        />
      )}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <h3 className="mr-auto text-base font-semibold">{t('Add connection')}</h3>
          <div className="flex min-w-0 flex-[0_1_18rem] items-center gap-2">
            <SearchField label={t('Search providers or capabilities')} value={search} onChange={setSearch} />
            <Button
              type="button"
              size="icon"
              variant="ghost"
              title={t('Refresh connections')}
              aria-label={t('Refresh connections')}
              onClick={() => {
                refresh()
                onRefreshPlan()
              }}
            >
              <RefreshCw className="size-4" />
            </Button>
          </div>
        </div>
        {matches.length ? (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15.5rem),1fr))] gap-3">
            {matches.map((p) => (
              <ProviderTile
                query={query}
                key={p.provider}
                apiBase={apiBase}
                provider={p}
                onAdd={() => setEditor({ provider: p })}
              />
            ))}
          </div>
        ) : (
          <div role="status" className="rounded-xl bg-muted/40 px-4 py-10 text-center text-muted-foreground">
            {data.providers.length ? t('No matching providers.') : t('No model providers installed.')}
            {query && (
              <Button type="button" variant="link" onClick={() => setSearch('')}>
                {t('Clear search')}
              </Button>
            )}
          </div>
        )}
      </section>
      {editor && (
        <ConnectionEditor
          {...editor}
          apiBase={apiBase}
          directory={data}
          onCancel={() => setEditor(undefined)}
          onSave={refresh}
        />
      )}
      {connection && provider && (
        <ConnectionModels
          key={connection.id}
          connection={connection}
          provider={provider}
          apiBase={apiBase}
          generation={data.generation}
          onBack={() => setSelected(undefined)}
        />
      )}
    </div>
  )
}
