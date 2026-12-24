import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, Dialog, DialogContent, DialogHeader, DialogTitle, Input, Label } from '@xpert-ai/shadcn-ui'
import { LoaderCircle } from '@/icons/hugeicons'
import { projectTeam, type ApplicationProjectTeam } from '../../../../libs/utils/application-project-team'
import type { ProjectDirectoryItem, XpertProjectTypeRef } from '@xpert-ai/contracts'
import { HostError, invoke } from '../host'
import { t } from '../i18n'

export interface ApplicationProjectTarget {
  assistantId: string
  projectId: string | null
  organizationId: string
  viewKey: string
  team: ApplicationProjectTeam & { projectType: XpertProjectTypeRef }
}

export type ComposerTeamTarget = Pick<ApplicationProjectTarget, 'assistantId' | 'organizationId' | 'team'> & {
  name: string
  confirm: (ids?: string[]) => void
}

export function ApplicationProjectDialog({
  botId,
  target,
  onClose,
  onCreated,
  onOpen
}: {
  botId: string
  target: ApplicationProjectTarget | ComposerTeamTarget
  onClose: (ids?: string[]) => void
  onCreated?: () => void
  onOpen: (project: ProjectDirectoryItem) => Promise<boolean>
}) {
  const [name, setName] = useState('name' in target ? target.name : '')
  const [selected, setSelected] = useState<string[]>()
  const team = projectTeam(target.team, target.assistantId, selected)
  const hasChoice = projectTeam(target.team, target.assistantId, []).ids.length < team.assistants.length
  const allSelected = team.ids.length === team.assistants.length
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const [created, setCreated] = useState<ProjectDirectoryItem>()
  const active = useRef(true)
  const submitting = useRef(false)
  useEffect(() => {
    active.current = true
    return () => {
      active.current = false
    }
  }, [])

  const openCreated = async (project: ProjectDirectoryItem) => {
    try {
      const opened = await onOpen(project)
      if (!active.current) return
      if (opened) {
        onClose()
        return
      }
      setCreated(project)
      setError(t('The operation failed. Please retry.'))
    } catch (reason) {
      if (!active.current) return
      setCreated(project)
      setError(reason instanceof Error ? reason.message : t('The operation failed. Please retry.'))
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting.current) onClose()
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="p-0 sm:max-w-md"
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
            const trimmed = name.trim()
            if (submitting.current || uncertain || !trimmed || created) return
            if ('confirm' in target) {
              onClose(team.ids)
              return
            }
            submitting.current = true
            setSaving(true)
            setError('')
            let project: ProjectDirectoryItem
            try {
              project = await invoke('createApplicationProject', {
                organizationId: target.organizationId,
                botId,
                assistantId: target.assistantId,
                projectId: target.projectId,
                viewKey: target.viewKey,
                projectType: target.team.projectType,
                xpertIds: team.ids,
                name: trimmed
              })
            } catch (reason) {
              submitting.current = false
              if (!active.current) return
              setSaving(false)
              setError(reason instanceof Error ? reason.message : t('The operation failed. Please retry.'))
              setUncertain(!(reason instanceof HostError) || reason.status >= 500 || reason.status === 409)
              return
            }
            onCreated?.()
            try {
              await openCreated(project)
            } finally {
              submitting.current = false
              if (active.current) setSaving(false)
            }
          }}
        >
          <DialogHeader className="px-6 pt-6 pb-4">
            <DialogTitle>{t('New project')}</DialogTitle>
          </DialogHeader>
          <fieldset
            disabled={saving || uncertain || !!created}
            className="max-h-[60dvh] min-w-0 space-y-4 overflow-y-auto px-6 py-2"
          >
            {'confirm' in target ? (
              <p className="break-words text-sm font-medium">{name}</p>
            ) : (
              <div className="space-y-2">
                <Label htmlFor="application-project-name">{t('Project name')}</Label>
                <Input
                  id="application-project-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('Project name')}
                  required
                  maxLength={120}
                  autoFocus
                  disabled={saving || uncertain || !!created}
                />
              </div>
            )}
            {team.roles.length > 0 && (
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">{t('Select by role')}</legend>
                {team.roles.map((role) => (
                  <Label key={role.key} className="flex items-center gap-2">
                    <Checkbox
                      checked={role.mixed ? 'indeterminate' : role.checked}
                      disabled={role.disabled}
                      onCheckedChange={(value) => setSelected(team.change(role.ids, value === true))}
                    />
                    {role.title}
                    {!role.ids.length && <span className="text-muted-foreground">{t('No available experts')}</span>}
                  </Label>
                ))}
              </fieldset>
            )}
            <fieldset className="grid gap-2">
              <legend className="mb-2 w-full">
                <span className="flex items-center justify-between gap-2 text-sm font-medium">
                  {t('Digital experts')} ({team.ids.length})
                  {hasChoice && (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() =>
                        setSelected(
                          team.change(
                            team.assistants.map((item) => item.id),
                            !allSelected
                          )
                        )
                      }
                    >
                      {allSelected ? t('Clear optional selections') : t('Select all')}
                    </Button>
                  )}
                </span>
              </legend>
              {team.assistants.map((expert) => (
                <Label key={expert.id} className="flex items-center gap-2">
                  <Checkbox
                    checked={expert.checked}
                    disabled={expert.locked}
                    onCheckedChange={(value) => setSelected(team.change([expert.id], value === true))}
                  />
                  {expert.name}
                  {expert.locked && (
                    <span className="text-muted-foreground">
                      {expert.id === target.assistantId ? t('Current expert') : t('Required dependency')}
                    </span>
                  )}
                </Label>
              ))}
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
          </fieldset>
          <footer className="flex justify-end gap-2 px-6 py-4">
            <Button type="button" variant="outline" disabled={saving} onClick={() => onClose()}>
              {t('Cancel')}
            </Button>
            {created ? (
              <Button
                type="button"
                disabled={saving}
                onClick={async () => {
                  if (submitting.current) return
                  submitting.current = true
                  setSaving(true)
                  setError('')
                  try {
                    await openCreated(created)
                  } finally {
                    submitting.current = false
                    if (active.current) setSaving(false)
                  }
                }}
              >
                {saving && <LoaderCircle className="size-4 animate-spin" />}
                {t('Open project')}
              </Button>
            ) : (
              <Button type="submit" disabled={saving || uncertain || !name.trim()}>
                {saving && <LoaderCircle className="size-4 animate-spin" />}
                {t('Create project')}
              </Button>
            )}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
