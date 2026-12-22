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

import { useProjectSetup } from './useProjectSetup'
import { ProjectSetupFields, ProjectTypeField } from './ProjectSetupFields'
import { label, type ProjectPreset } from './project-setup'
export function CreateProjectDialog({
  organizationId,
  preset,
  onClose,
  onCreated
}: {
  organizationId: string
  preset?: ProjectPreset
  onClose: () => void
  onCreated: (project: ProjectDirectoryItem, assistantId?: string) => void
}) {
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [managementMode, setManagementMode] = useState<'simple' | 'advanced'>('simple')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [uncertain, setUncertain] = useState(false)
  const details = { organizationId, name: name.trim(), description: description.trim(), managementMode }
  const setup = useProjectSetup(details, preset)
  const [created, setCreated] = useState<ProjectDirectoryItem>()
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
            if (submitting.current || uncertain || !name.trim() || !setup.ready || created) return
            submitting.current = true
            setSaving(true)
            setError('')
            try {
              if (setup.command && setup.type) {
                const { input, preview } = setup.command
                const result = await invoke('createProjectWithSetup', input)
                if (!active.current) return
                if (result.projectId !== preview.projectId) throw new Error(t('Invalid project response.'))
                const project = {
                  ...input.projectType,
                  id: result.projectId,
                  name: input.name,
                  description: input.description,
                  status: 'active',
                  projectTypeSnapshot: {
                    title: label(setup.type.title),
                    applicationTitle: label(setup.type.applicationTitle)
                  }
                }
                if (
                  result.initializationPending ||
                  result.pipeline.status !== 'configured' ||
                  result.pipeline.bindingId !== preview.initialPipeline?.expectedBindingId
                ) {
                  setCreated(project)
                  setError(
                    t('Project created. Check initialization and pipeline settings in the project before starting.')
                  )
                  return
                }
                onCreated(project, preview.launchAssistant?.xpertId)
              } else if (setup.plain) {
                const project = await invoke('createProject', {
                  ...details,
                  ...(setup.type?.general ? {} : { projectType: setup.projectType })
                })
                if (active.current) onCreated(project)
              }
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
            <DialogDescription>{t('Choose a project type and optionally set up a workflow.')}</DialogDescription>
          </DialogHeader>
          <fieldset disabled={saving || uncertain || !!created} className="min-w-0 space-y-4 px-6 py-2">
            <ProjectTypeField setup={setup} />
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
            <ProjectSetupFields setup={setup} />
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
          </fieldset>
          <footer className="flex justify-end gap-2 px-6 py-4">
            <Button type="button" variant="outline" disabled={saving} onClick={onClose}>
              {t('Cancel')}
            </Button>
            {created ? (
              <Button type="button" onClick={() => onCreated(created)}>
                {t('Open project')}
              </Button>
            ) : (
              <Button type="submit" disabled={saving || uncertain || !name.trim() || !setup.ready}>
                {saving && <LoaderCircle className="size-4 animate-spin" />}
                {setup.type && !setup.plain ? t('Create and configure project') : t('Create project')}
              </Button>
            )}
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  )
}
