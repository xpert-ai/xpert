import { useCallback, useMemo } from 'react'
import { invoke } from '../host'
import { RemoteProfileView } from '../profile/RemoteProfileView'
import { ResourceState, useProjectResource } from './project-ui'
import type { ProjectScope } from './project-types'
import type { ProjectViewNavigation, ProjectViewQuery } from './project-view-types'

export function ProjectWorkbenchView({
  scope,
  viewKey,
  active,
  query,
  onNavigate
}: {
  scope: ProjectScope
  viewKey: string
  active: boolean
  query?: ProjectViewQuery
  onNavigate: (target: ProjectViewNavigation) => void
}) {
  const resource = useProjectResource(
    () => invoke('projectViewManifest', { ...scope, viewKey }),
    `${scope.organizationId}:${scope.projectId}:${viewKey}`
  )
  const initialQuery = useMemo(
    () => (query ? { selectionId: query.selectionId, parameters: query.parameters } : undefined),
    [query]
  )
  const idle = useCallback(() => {}, [])
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ResourceState {...resource} />
      {resource.data && (
        <RemoteProfileView
          scope="project"
          project={scope}
          manifest={resource.data}
          query={initialQuery}
          active={active && !Boolean(resource.error)}
          onBusy={idle}
          onClose={idle}
          onProjectNavigation={onNavigate}
        />
      )}
    </div>
  )
}
