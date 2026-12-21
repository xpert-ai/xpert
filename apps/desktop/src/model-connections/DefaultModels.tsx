import { useState } from 'react'
import {
  AudioLines,
  Binary,
  Brain,
  ChevronDown,
  ChevronRight,
  Image,
  ListOrdered,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  ShieldCheck,
  Video,
  Volume,
  type RoundedIcon
} from '@/icons/hugeicons'
import { Button, Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../ui'
import { useDefaultModelCatalogs } from './useDefaultModelCatalogs'
import { modelTypeLabel } from './Provider'
import { t } from '../i18n'
import { invoke, HostError } from '../host'
import { useUsageResource, UsageState } from '../usage/shared'
import type { OrganizationModels, RoleChoice } from '../usage/management'
import { ModelCascader, ProviderIcon } from '../catalog/ModelCascader'

const roleIcons: Record<RoleChoice['role'], RoundedIcon> = {
  primary: MessageSquare,
  secondary: MessageSquarePlus,
  reasoning: Brain,
  embedding: Binary,
  realtime: AudioLines,
  tts: Volume,
  speech2text: Mic,
  image: Image,
  video: Video,
  rerank: ListOrdered,
  moderation: ShieldCheck
}

function roleLabel({ role, modelType }: RoleChoice) {
  switch (role) {
    case 'primary':
      return t('Primary model')
    case 'secondary':
      return t('Secondary model')
    case 'reasoning':
      return t('Reasoning model')
    case 'embedding':
      return t('Embedding model')
    default:
      return modelTypeLabel(modelType)
  }
}
const modeLabel = (mode: RoleChoice['mode']) =>
  ({
    inherit: t('Follow tenant'),
    fixed: t('Fixed model'),
    disabled: t('Disabled'),
    legacy: t('Connection default')
  })[mode]

function Editor({
  data,
  apiBase,
  refresh,
  onDenied
}: {
  data: OrganizationModels
  apiBase: string
  refresh: () => void
  onDenied: () => void
}) {
  const [rows, setRows] = useState(data.defaults)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const { catalogs, retry } = useDefaultModelCatalogs(rows, data.generation, apiBase, onDenied)
  const label = (row: RoleChoice) => {
    if (!row.id) return row.unavailable ? t('Unavailable') : t('Not configured')
    const catalog = catalogs[row.modelType]
    if (!catalog) return t('Loading…')
    const option = 'models' in catalog && catalog.models.find((item) => item.id === row.id)
    return option ? [option.model, option.connectionName].filter(Boolean).join(' · ') : t('Unavailable')
  }
  const describe = (row: RoleChoice) =>
    row.mode === 'disabled' ? modeLabel(row.mode) : modeLabel(row.mode) + ' · ' + label(row)
  const changes = rows.flatMap((row, index) => {
    const old = data.defaults[index]
    return old.mode === row.mode && old.id === row.id ? [] : [{ old, row }]
  })
  function update(index: number, row: RoleChoice) {
    setRows(rows.map((item, i) => (i === index ? row : item)))
    setError('')
  }
  function renderModel(row: RoleChoice, index: number, name: string) {
    if (row.mode === 'disabled') return null
    if (!row.id && row.mode !== 'fixed') return label(row)
    const catalog = catalogs[row.modelType]
    if (!catalog) return <span role="status">{t('Loading…')}</span>
    if ('error' in catalog)
      return (
        <div role="alert" className="flex items-center gap-2">
          <span>{catalog.error}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => retry(row.modelType)}>
            {t('Retry')}
          </Button>
        </div>
      )
    if (row.mode !== 'fixed') {
      const current = catalog.models.find((item) => item.id === row.id)
      return (
        <span className="flex items-center gap-1.5">
          {current && <ProviderIcon src={current.provider?.iconUrl} />}
          {label(row)}
        </span>
      )
    }
    if (!catalog.models.length) return t('No available models of this type.')
    return (
      <ModelCascader
        id={'org-model-' + row.role}
        label={name}
        hideLabel
        models={catalog.models}
        value={row.id ?? ''}
        disabled={saving}
        onChange={(id) => update(index, { ...row, id, unavailable: false })}
      />
    )
  }
  async function save() {
    setSaving(true)
    setError('')
    try {
      await invoke('saveOrganizationModels', {
        generation: data.generation,
        defaults: changes.map(({ row }) => ({
          role: row.role,
          mode: row.mode,
          ...(row.mode === 'fixed' && { id: row.id })
        }))
      })
      refresh()
    } catch (e) {
      if (e instanceof HostError && e.status === 403) return onDenied()
      setSaving(false)
      setError(e instanceof HostError ? e.message : t('The operation failed. Please retry.'))
    }
  }
  return (
    <div className="space-y-3 px-4 pb-4">
      <p className="text-xs text-muted-foreground">
        {t('New runs follow these defaults. Fixed models and active runs are unchanged.')}
      </p>
      {rows.map((row, index) => {
        const original = data.defaults[index]
        const name = roleLabel(row)
        const RoleIcon = roleIcons[row.role]
        return (
          <div key={row.role} className="flex flex-wrap items-center gap-3 border-t pt-3">
            <span className="flex w-28 items-center gap-2 font-medium">
              <RoleIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              {name}
            </span>
            <Select
              disabled={saving}
              value={row.mode}
              onValueChange={(mode) => {
                if (mode === row.mode) return
                if (mode === original.mode) return update(index, original)
                if (mode === 'inherit' || mode === 'disabled' || mode === 'fixed')
                  update(index, {
                    ...row,
                    mode,
                    unavailable: mode === 'inherit' && row.inheritedUnavailable,
                    id: mode === 'inherit' ? row.inheritedId : mode === 'fixed' ? row.id : undefined
                  })
              }}
            >
              <SelectTrigger aria-label={name} className="min-w-32">
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper">
                {original.mode === 'legacy' && <SelectItem value="legacy">{modeLabel('legacy')}</SelectItem>}
                <SelectItem value="inherit">{modeLabel('inherit')}</SelectItem>
                <SelectItem value="fixed">{modeLabel('fixed')}</SelectItem>
                <SelectItem value="disabled">{modeLabel('disabled')}</SelectItem>
              </SelectContent>
            </Select>
            <div className="min-w-0 flex-1 basis-48 break-words text-xs text-muted-foreground">
              {renderModel(row, index, name)}
            </div>
            {row.role === 'embedding' && (
              <p className="basis-full text-xs text-muted-foreground">
                {t('Only new knowledge bases use this default. Existing indexes keep their embedding model.')}
              </p>
            )}
          </div>
        )
      })}
      {changes.length > 0 && (
        <div className="space-y-2 rounded-xl bg-muted/50 p-3 text-xs">
          {changes.map(({ old, row }) => (
            <p className="break-words" key={row.role}>
              {roleLabel(row)} · {describe(old)} → {describe(row)}
              {old.followers && (
                <span className="mt-1 block text-muted-foreground">
                  {t(
                    'Following this role · {{assistants}} published assistants · {{agents}} sub-agents',
                    old.followers
                  )}
                </span>
              )}
            </p>
          ))}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setRows(data.defaults)
                setError('')
              }}
            >
              {t('Cancel')}
            </Button>
            <Button
              size="sm"
              disabled={
                saving ||
                changes.some(({ row }) => {
                  if (row.mode !== 'fixed') return false
                  const catalog = catalogs[row.modelType]
                  return !catalog || !('models' in catalog) || !catalog.models.some((m) => m.id === row.id)
                })
              }
              onClick={save}
            >
              {t('Apply defaults')}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

export function DefaultModels({ apiBase }: { apiBase: string }) {
  const [open, setOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  const [denied, setDenied] = useState(false)
  const { data: canManage } = useUsageResource('access', () => invoke('canManageOrganizationModels'))
  const visible = canManage === true && !denied
  const load = visible && open
  const { data, error, loading } = useUsageResource(load ? String(revision) : 'closed', async () => {
    if (!load) return
    return invoke('organizationModels')
  })
  if (!visible || (error instanceof HostError && error.status === 403)) return null
  const refresh = () => setRevision((n) => n + 1)
  const Icon = open ? ChevronDown : ChevronRight
  return (
    <section className="rounded-2xl border bg-card text-card-foreground">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 rounded-2xl p-4 text-left font-semibold hover:bg-muted/30"
      >
        {t('Organization default models')}
        <Icon className="size-4 text-muted-foreground" />
      </button>
      {open && (
        <UsageState loading={loading} error={error} onRetry={refresh}>
          {data && (
            <Editor key={revision} apiBase={apiBase} data={data} refresh={refresh} onDenied={() => setDenied(true)} />
          )}
        </UsageState>
      )}
    </section>
  )
}
