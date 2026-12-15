import { useMemo, useState } from 'react'
import type { WorkbenchViewLocation } from '@xpert-ai/contracts'
import { Button } from '@xpert-ai/shadcn-ui'
import { ArrowLeft } from '@/icons/hugeicons'
import { localizedText } from '../../electron/i18n/index.mjs'
import { invoke } from '../host'
import { t, useLocale } from '../i18n'
import { RemoteProfileView } from '../profile/RemoteProfileView'
import type { ContentHost, ProjectLeaveGuard } from './content-bridge'
import type { ProjectScope } from './project-types'
import { Empty, ResourceState, useProjectResource } from './project-ui'

const idle = () => {}

export function ProjectLibrary({
  scope,
  active,
  guard
}: {
  scope: ProjectScope
  active: boolean
  guard: ProjectLeaveGuard
}) {
  const locale = useLocale()
  const resource = useProjectResource(
    () => invoke('projectContentViews', scope),
    `${scope.organizationId}:${scope.projectId}`
  )
  const [entry, setEntry] = useState<WorkbenchViewLocation>()
  const [editor, setEditor] = useState<WorkbenchViewLocation>()
  const [saveError, setSaveError] = useState(false)
  const host = useMemo<ContentHost>(
    () => ({
      guard,
      onSaveError: setSaveError,
      async navigate(target) {
        const view = resource.data?.find((view) => view.key === target?.viewKey)
        if (target && !view) return false
        if (guard.current && !(await guard.current())) return false
        // Keep the initial query stable for an already mounted iframe.
        const select = (current?: WorkbenchViewLocation) =>
          JSON.stringify(current) === JSON.stringify(target) ? current : target
        if (view?.workbench?.openMode === 'on-demand') setEditor(select)
        else {
          if (target) setEntry(select)
          setEditor(undefined)
        }
        return true
      }
    }),
    [guard, resource.data]
  )
  const entries = resource.data?.filter((view) => view.workbench?.openMode !== 'on-demand')
  const home = entries?.find((view) => view.key === entry?.viewKey) ?? entries?.[0]
  const document = resource.data?.find((view) => view.key === editor?.viewKey)
  const entryQuery = useMemo(() => entry && { selectionId: entry.selectionId, parameters: entry.parameters }, [entry])
  const editorQuery = useMemo(
    () => editor && { selectionId: editor.selectionId, parameters: editor.parameters },
    [editor]
  )
  if (resource.loading || resource.error)
    return (
      <div className="px-5">
        <ResourceState {...resource} />
      </div>
    )
  if (!home)
    return (
      <Empty>
        {t('No library is available for this project.')}{' '}
        <Button variant="link" onClick={resource.refresh}>
          {t('Retry')}
        </Button>
      </Empty>
    )
  return (
    <div className="flex h-full min-h-0 flex-col">
      {saveError && (
        <p role="alert" className="px-4 py-2 text-sm text-destructive">
          {t('Changes could not be saved. Retry before leaving.')}
        </p>
      )}
      {document ? (
        <header className="flex shrink-0 items-center gap-3 border-b px-3 py-2">
          <Button variant="ghost" size="sm" onClick={() => void host.navigate()}>
            <ArrowLeft className="size-4" />
            {localizedText(home.title, locale)}
          </Button>
          <span className="truncate text-sm text-muted-foreground">{localizedText(document.title, locale)}</span>
        </header>
      ) : (
        entries &&
        entries.length > 1 && (
          <nav
            aria-label={t('Library')}
            className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-3 py-2"
          >
            {entries.map((view) => (
              <Button
                key={view.key}
                variant={view === home ? 'secondary' : 'ghost'}
                size="sm"
                aria-pressed={view === home}
                onClick={() => void host.navigate({ viewKey: view.key })}
              >
                {localizedText(view.title, locale)}
              </Button>
            ))}
          </nav>
        )
      )}
      <div className={document ? 'hidden' : 'min-h-0 flex-1'}>
        <RemoteProfileView
          key={JSON.stringify([home.key, entryQuery])}
          scope="project"
          project={scope}
          content={host}
          manifest={home}
          active={active && !document}
          query={entryQuery}
          onBusy={idle}
          onClose={idle}
        />
      </div>
      {document && (
        <div className="min-h-0 flex-1">
          <RemoteProfileView
            key={JSON.stringify([document.key, editorQuery])}
            scope="project"
            project={scope}
            content={host}
            manifest={document}
            active={active}
            query={editorQuery}
            onBusy={idle}
            onClose={idle}
          />
        </div>
      )}
    </div>
  )
}
