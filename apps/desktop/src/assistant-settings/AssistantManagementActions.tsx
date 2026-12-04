import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  Input,
  Label
} from '@xpert-ai/shadcn-ui'
import { Archive, LoaderCircle, Trash2 } from 'lucide-react'
import { invoke } from '../host'
import { t } from '../i18n'
import type { HostMethods } from '../types'

export function AssistantManagementActions({
  botId,
  disabled,
  onBusy,
  onRemoved
}: {
  botId: string
  disabled: boolean
  onBusy: (busy: boolean) => void
  onRemoved: () => Promise<void>
}) {
  const [access, setAccess] = useState<HostMethods['assistantManagement']['output']>()
  const [request, setRequest] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [action, setAction] = useState<'archive' | 'delete' | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [completed, setCompleted] = useState(false)
  const [cleanupIncomplete, setCleanupIncomplete] = useState(false)
  const pending = useRef(false)
  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError('')
    invoke('assistantManagement', { botId })
      .then((result) => {
        if (active) setAccess(result)
      })
      .catch((error) => {
        if (active) setLoadError(error instanceof Error ? error.message : t('The operation failed. Please retry.'))
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [botId, request])
  const allowed = !loading && !loadError && access?.canManage === true
  const name = access?.canManage ? access.name : ''
  const ready =
    allowed && !disabled && !busy && !completed && (action === 'archive' || (name.length > 0 && confirmation === name))
  async function run(finish = false) {
    if (pending.current || (!finish && !ready)) return
    pending.current = true
    setBusy(true)
    onBusy(true)
    setError('')
    try {
      if (finish) {
        await onRemoved()
      } else if (action === 'archive') {
        const result = await invoke('archiveAssistant', { botId })
        if (result.archived !== true)
          throw new Error(t('The operation result is not confirmed. Refresh before retrying.'))
        setCleanupIncomplete(!result.triggerCleanupComplete)
        setCompleted(true)
      } else {
        await invoke('deleteAssistant', { botId, confirmation })
        setCompleted(true)
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : t('The operation failed. Please retry.'))
    } finally {
      pending.current = false
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <section className="mt-6 space-y-4 border-t pt-5" aria-label={t('Assistant lifecycle')}>
      <h3 className="text-sm font-semibold">{t('Assistant lifecycle')}</h3>
      <p className="text-sm text-muted-foreground">
        {t('These actions affect the shared assistant and all its users.')}
      </p>
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('Loading…')}
        </p>
      )}
      {access?.canManage === false && (
        <p className="text-sm text-muted-foreground">{t('Managing this assistant requires workspace edit access.')}</p>
      )}
      {loadError && (
        <div role="alert" className="space-y-2 text-sm text-destructive">
          <p>{loadError}</p>
          <Button
            type="button"
            variant="outline"
            disabled={loading || disabled}
            onClick={() => setRequest((value) => value + 1)}
          >
            {t('Refresh')}
          </Button>
        </div>
      )}
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {t(
            'Archive stops new executions for all users and disables triggers. Settings and history are kept. Restore from the Archived list in the web workspace.'
          )}
        </p>
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          disabled={!allowed || disabled || busy || (access?.canManage && access.archived)}
          onClick={() => {
            setError('')
            setAction('archive')
          }}
        >
          <Archive className="size-4" />
          {t('Archive assistant')}
        </Button>
      </div>
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted-foreground">
          {t('Permanently deleting this shared assistant cannot be undone.')}
        </p>
        <Button
          type="button"
          variant="destructive"
          className="shrink-0"
          disabled={!allowed || disabled || busy}
          onClick={() => {
            setError('')
            setConfirmation('')
            setAction('delete')
          }}
        >
          <Trash2 className="size-4" />
          {t('Permanently delete')}
        </Button>
      </div>
      <Dialog
        open={action !== null}
        onOpenChange={(open) => {
          if (open || pending.current) return
          if (completed) void run(true)
          else setAction(null)
        }}
      >
        <DialogContent
          onEscapeKeyDown={(event) => {
            if (busy) event.preventDefault()
          }}
          onInteractOutside={(event) => {
            if (busy) event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>{t(action === 'delete' ? 'Permanently delete' : 'Archive assistant')}</DialogTitle>
            <DialogDescription>
              {t(
                action === 'delete'
                  ? 'Permanently delete “{{name}}” for all users? This cannot be undone.'
                  : 'Archive “{{name}}” for all users? Existing executions are not cancelled.',
                { name }
              )}
            </DialogDescription>
          </DialogHeader>
          {completed ? (
            <div role="status" className="space-y-2 text-sm">
              <p>{t(action === 'delete' ? 'Assistant permanently deleted.' : 'Assistant archived for all users.')}</p>
              {cleanupIncomplete && (
                <p>
                  {t(
                    'New executions are blocked, but some triggers could not be stopped. Check the trigger configuration in Xpert Studio.'
                  )}
                </p>
              )}
            </div>
          ) : (
            action === 'delete' && (
              <div className="space-y-2">
                <Label htmlFor="delete-assistant-confirmation">
                  {t('Enter the assistant name to confirm permanent deletion.')}
                </Label>
                <Input
                  id="delete-assistant-confirmation"
                  value={confirmation}
                  disabled={busy}
                  autoComplete="off"
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </div>
            )
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            {completed ? (
              <Button type="button" disabled={busy} onClick={() => void run(true)}>
                {t('Done')}
              </Button>
            ) : (
              <>
                <Button type="button" variant="outline" disabled={busy} onClick={() => setAction(null)}>
                  {t('Cancel')}
                </Button>
                <Button
                  type="button"
                  variant={action === 'delete' ? 'destructive' : 'default'}
                  disabled={!ready}
                  onClick={() => void run()}
                >
                  {busy && <LoaderCircle className="size-4 animate-spin" />}
                  {t(action === 'delete' ? 'Permanently delete' : 'Archive assistant')}
                </Button>
              </>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </section>
  )
}
