import { createContext } from 'react'
import type { ProjectPreset } from './project-setup'

// A view can suggest a project type and SOP. Only the human dialog can create a project.
export const ProjectCreationContext = createContext<{
  open?: (preset: ProjectPreset, organizationId: string | null) => boolean
  refresh?: () => void
  revision: number
}>({ revision: 0 })
