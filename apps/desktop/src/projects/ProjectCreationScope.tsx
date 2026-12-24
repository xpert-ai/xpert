import { useState, type ReactNode } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { ProjectCreationContext } from './ProjectCreationContext'
import { CreateProjectDialog } from './CreateProjectDialog'
import type { ProjectPreset } from './project-setup'

export function ProjectCreationScope({
  organizationId,
  onCreated,
  children
}: {
  organizationId?: string | null
  onCreated: (project: ProjectDirectoryItem, assistantId?: string) => void
  children: ReactNode
}) {
  const [preset, setPreset] = useState<ProjectPreset>()
  const [revision, setRevision] = useState(0)
  return (
    <ProjectCreationContext.Provider
      value={{
        revision,
        refresh: () => setRevision((n) => n + 1),
        open: (next, organization) => {
          if (!organizationId || organization !== organizationId || preset) return false
          setPreset(next)
          return true
        }
      }}
    >
      {organizationId && preset && (
        <CreateProjectDialog
          key={organizationId}
          organizationId={organizationId}
          preset={preset}
          onClose={() => setPreset(undefined)}
          onCreated={(project, assistantId) => {
            setPreset(undefined)
            setRevision((n) => n + 1)
            onCreated(project, assistantId)
          }}
        />
      )}
      <div className="flex h-full">{children}</div>
    </ProjectCreationContext.Provider>
  )
}
