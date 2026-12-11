import { useEffect, useRef, useState } from 'react'
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  Textarea
} from '@xpert-ai/shadcn-ui'
import { LoaderCircle } from '@/icons/hugeicons'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { HostError, invoke } from '../host'
import { t } from '../i18n'

export function CreateProjectDialog({
  organizationId,
  onClose,
  onCreated
}: {
  organizationId: string
  onClose: () => void
  onCreated: (project: ProjectDirectoryItem) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [managementMode, setManagementMode] = useState<'simple' | 'advanced'>('simple')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const active = useRef(true)
  const submitting = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose()
      }}
    >
      <DialogContent
        className="max-h-[85vh] overflow-y-auto p-0 sm:max-w-lg"
        onInteractOutside={(event) => {
          if (saving) event.preventDefault()
        }}
        onEscapeKeyDown={(event) => {
          if (saving) event.preventDefault()
        }}
      >
        <form
          onSubmit={async (event) => {
            event.preventDefault()
            if (submitting.current || uncertain || !name.trim()) return
            submitting.current = true
            setSaving(true)
            setError('')
            try {
              const project = await invoke('createProject', {
                organizationId,
                name: name.trim(),
                description,
                managementMode
              })
              if (active.current) onCreated(project)
            } catch (reason) {
              if (!active.current) return
              setError(reason instanceof Error ? reason.message : t('The operation failed. Please retry.'))
              // A lost response can follow a committed create. Require inspection before another submission.
              setUncertain(!(reason instanceof HostError) || reason.status >= 500 || reason.status === 409)
            } finally {
              submitting.current = false
              if (active.current) setSaving(false)
            }
          }}
        >
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>{t('New project')}</DialogTitle>
            <DialogDescription>
              {t('Create a general project in the current organization. Configure its experts after creation.')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 px-6 py-2">
            <div className="space-y-2">
              <Label htmlFor="new-project-name">{t('Project name')}</Label>
              <Input
                id="new-project-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                required
                maxLength={120}
                autoFocus
                disabled={saving || uncertain}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="new-project-description">{t('Project goal')}</Label>
              <Textarea
                id="new-project-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={4000}
                rows={3}
                disabled={saving || uncertain}
              />
            </div>
            <fieldset disabled={saving || uncertain} className="space-y-2">
              <legend className="text-sm font-medium">{t('Project management mode')}</legend>
              <div className="flex gap-4">
                {(['simple', 'advanced'] as const).map((mode) => (
                  <label key={mode} className="flex items-center gap-2 text-sm">
                    <input
                      type="radio"
                      name="project-mode"
                      value={mode}
                      checked={managementMode === mode}
                      onChange={() => setManagementMode(mode)}
                      className="accent-primary"
                    />
                    {t(mode === 'simple' ? 'Simple project' : 'Advanced project')}
                  </label>
                ))}
              </div>
            </fieldset>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {uncertain && (
              <p role="status" className="text-sm text-muted-foreground">
                {t(
                  'Creation result is uncertain. Close this dialog and refresh the project list before creating again.'
                )}
              </p>
            )}
          </div>
          <footer className="flex justify-end gap-2 px-6 py-4">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t('Cancel')}
            </Button>
            <Button type="submit" disabled={saving || uncertain || !name.trim()}>
              {saving && <LoaderCircle className="size-4 animate-spin" />}
              {t('Create project')}
            </Button>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
