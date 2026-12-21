import { useId, useState } from 'react'
import { invoke } from '../host'
import { t } from '../i18n'
import { Button, Input, Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui'
import { CredentialFields, useCredentials } from './CredentialFields'
import { Check, LoaderCircle } from '@/icons/hugeicons'
import { Choice, ProviderIcon, modelTypeLabel } from './Provider'
import { useUsageResource } from '../usage/shared'
import type { Connection, Directory, Provider } from '../usage/management'

export function ConnectionEditor({
  apiBase,
  directory,
  provider,
  connection,
  onCancel,
  onSave
}: {
  apiBase: string
  directory: Directory
  provider: Provider
  connection?: Connection
  onCancel: () => void
  onSave: (id: string | null) => void
}) {
  const [editedName, setName] = useState<string>()
  const [type, setType] = useState('')
  const [model, setModel] = useState('')
  const [verified, setVerified] = useState(false)
  const [failed, setFailed] = useState('')
  const [busy, setBusy] = useState<'test' | 'save' | null>(null)
  const [revision, setRevision] = useState(0)
  const listId = useId()
  const { generation } = directory
  const shared = !provider.modelScoped
  const details = useUsageResource(`settings-${generation}-${connection?.id}-${revision}`, () =>
    connection
      ? invoke('connectionSettings', { generation, id: connection.id, provider: provider.provider })
      : Promise.resolve(null)
  )
  const settings = details.data ?? undefined
  const loaded = !connection || !!settings
  const name = editedName ?? settings?.connectionName ?? connection?.name ?? provider.label
  const capabilities = useUsageResource(String(revision), () =>
    shared ? invoke('connectionValidation', { generation, provider: provider.provider }) : Promise.resolve(null)
  )
  const policy = capabilities.data
  const needsModel = policy?.method === 'model'
  const modelType = type || policy?.modelTypes?.[0] || ''
  const form = useCredentials(provider.fields, modelType, settings)
  const renameOnly = !!settings && (!shared || !form.editing)
  const canTest = loaded && !!policy && form.valid && (!needsModel || (!!model.trim() && !!modelType))
  const canSave =
    loaded &&
    !!name.trim() &&
    name.trim().length <= 100 &&
    (renameOnly ? name.trim() !== settings.connectionName : !shared || (canTest && verified))
  function invalidate() {
    setVerified(false)
    setFailed('')
  }
  async function submit(save: boolean) {
    if (busy || (save ? !canSave : !canTest)) return
    setBusy(save ? 'save' : 'test')
    setFailed('')
    const data = {
      generation,
      provider: provider.provider,
      ...(settings && connection
        ? { id: connection.id, revision: settings.revision, ...(form.editing && { changes: form.changes }) }
        : { credentials: form.credentials }),
      ...(needsModel && !(save && renameOnly) ? { validationTarget: { modelType, model: model.trim() } } : {})
    }
    try {
      if (save) {
        const result = await invoke('saveConnection', { ...data, connectionName: name.trim() })
        onSave(connection ? null : result.id)
      } else {
        const valid = await invoke('checkConnection', data)
        setVerified(valid)
        if (!valid) setFailed(t('Connection test failed. Check the credentials and model.'))
      }
    } catch (error) {
      if (error && typeof error === 'object' && 'status' in error && error.status === 409) {
        setFailed(t('This connection has changed. Reopen it to load the latest settings.'))
        return
      }
      setFailed(
        t(
          save
            ? 'Could not save connection. Check your connection list before retrying.'
            : 'Connection test failed. Check the credentials and model.'
        )
      )
    } finally {
      setBusy(null)
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel()
      }}
    >
      <DialogContent className="flex max-h-[90vh] flex-col gap-5 p-6 sm:max-w-[30rem]" showCloseButton={!busy}>
        <div className="flex items-center gap-3 pr-6">
          <ProviderIcon provider={provider} apiBase={apiBase} />
          <div className="min-w-0">
            <DialogTitle>{t(connection ? 'Edit connection' : 'Add connection')}</DialogTitle>
            <DialogDescription className="mt-1 break-words">{provider.label}</DialogDescription>
          </div>
        </div>
        <fieldset disabled={!!busy} className="-mx-2 min-h-0 min-w-0 overflow-y-auto px-2 py-1">
          <div className="space-y-4">
            <label className="flex flex-col gap-2">
              <span className="font-medium">{t('Connection name')}</span>
              <Input
                className="h-9"
                value={name}
                autoComplete="off"
                disabled={!loaded}
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {loaded &&
              (shared ? (
                <CredentialFields form={form} disabled={!!busy} onChange={invalidate} />
              ) : (
                <p className="rounded-lg bg-muted/60 p-3 text-sm text-muted-foreground">
                  {t('Add credentials for each model after saving.')}
                </p>
              ))}
            {form.replace && (
              <p role="status" className="rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
                {t(
                  'The endpoint changed. Enter a new key and test the connection, or restore the original endpoint to keep the saved key.'
                )}
              </p>
            )}
            {((connection && details.loading) || (shared && capabilities.loading)) && (
              <p role="status" className="text-xs text-muted-foreground">
                {t('Loading connection settings…')}
              </p>
            )}
            {(details.error || capabilities.error) && (
              <div className="flex items-center justify-between gap-3">
                <p role="alert" className="text-destructive">
                  {t('Could not load connection settings.')}
                </p>
                <Button type="button" variant="outline" onClick={() => setRevision((n) => n + 1)}>
                  {t('Retry')}
                </Button>
              </div>
            )}
            {loaded && needsModel && (
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,12rem),1fr))] gap-3">
                <Choice
                  label={t('Model type')}
                  value={modelType}
                  onChange={(value) => {
                    setType(value)
                    setModel('')
                    invalidate()
                  }}
                >
                  {policy.modelTypes?.map((value) => (
                    <option key={value} value={value}>
                      {modelTypeLabel(value)}
                    </option>
                  ))}
                </Choice>
                <label className="flex flex-col gap-2">
                  <span className="font-medium">{t('Test model')}</span>
                  <Input
                    className="h-9"
                    list={listId}
                    value={model}
                    onChange={(e) => {
                      setModel(e.target.value)
                      invalidate()
                    }}
                  />
                  <datalist id={listId}>
                    {policy.models
                      ?.filter((m) => m.modelType === modelType)
                      .map((m) => (
                        <option key={m.model} value={m.model} />
                      ))}
                  </datalist>
                </label>
              </div>
            )}
          </div>
        </fieldset>
        {failed && (
          <p role="alert" className="text-destructive">
            {failed}
          </p>
        )}
        <fieldset disabled={!!busy} className="flex min-w-0 flex-wrap justify-end gap-2 border-t pt-4">
          <Button type="button" className="mr-auto" variant="ghost" onClick={onCancel}>
            {t('Cancel')}
          </Button>
          {shared && (
            <Button type="button" variant="outline" disabled={!canTest || verified} onClick={() => void submit(false)}>
              {busy === 'test' && <LoaderCircle className="size-4 animate-spin" />}
              {verified && <Check className="size-4" />}
              {t(verified ? 'Connection verified' : 'Test connection')}
            </Button>
          )}
          <Button type="button" disabled={!canSave} onClick={() => void submit(true)}>
            {busy === 'save' && <LoaderCircle className="size-4 animate-spin" />}
            {t('Save connection')}
          </Button>
        </fieldset>
      </DialogContent>
    </Dialog>
  )
}
