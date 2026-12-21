import { useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import { invoke } from './host'
import type { DesktopNavigation, ProjectPosition } from './types'
import type { useGroupList } from './groups/useGroupList'
import type { useProjectNavigation } from './projects/useProjectNavigation'

type Resume = {
  binding: string
  version: number
  groupId?: string
  project?: DesktopNavigation['project']
  projects: ProjectPosition[]
}

// A directory tab and the visible page are independent: browsing another directory
// does not leave the open conversation or project.
export function useLastNavigation({
  binding,
  saved,
  version,
  groupList,
  groupId,
  restoreGroup,
  projectNavigation,
  tab,
  workspaceId,
  onError
}: {
  binding: string
  saved?: DesktopNavigation
  version: RefObject<number>
  groupList: ReturnType<typeof useGroupList>
  groupId: string | null
  restoreGroup: (id: string) => void
  projectNavigation: ReturnType<typeof useProjectNavigation>
  tab: DesktopNavigation['tab']
  workspaceId: string
  onError: (message: string) => void
}) {
  const [resume, setResume] = useState<Resume>()
  const previous = useRef('')
  useEffect(() => {
    setResume({
      binding,
      version: version.current,
      groupId: saved?.groupId,
      project: saved?.project,
      projects: saved?.projects ?? []
    })
    previous.current = JSON.stringify(saved ?? { tab: 'experts', workspaceId: '', projects: [] })
    // A profile refresh can include a new snapshot. Only hydrate on entry into a scope.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding])

  const scoped = resume?.binding === binding ? resume : undefined
  const pending = scoped?.version === version.current ? scoped : undefined
  useEffect(() => {
    if (!pending?.groupId || !groupList.loaded || pending.version !== version.current) return
    const id = pending.groupId
    if (groupList.items.some((item) => item.id === id && item.purpose === 'group')) restoreGroup(id)
    setResume((value) => value && { ...value, groupId: undefined })
  }, [pending, groupList.loaded, groupList.items, restoreGroup, version])

  const onDirectory = pending?.project
    ? (items: ProjectDirectoryItem[]) => {
        if (pending.version !== version.current) return
        const project = items.find((item) => item.id === pending.project?.id)
        if (project) void projectNavigation.open(project, pending.project?.chat)
        setResume((value) => value && { ...value, project: undefined })
      }
    : undefined

  const current = projectNavigation.current
  const navigation = useMemo<DesktopNavigation | undefined>(() => {
    if (!scoped) return
    return {
      tab,
      workspaceId,
      groupId: groupId ?? pending?.groupId,
      project: current?.active
        ? { id: current.project.id, chat: current.chat ? current.position : undefined }
        : pending?.project,
      projects: scoped.projects
    }
  }, [scoped, tab, workspaceId, groupId, pending, current])

  useEffect(() => {
    if (!navigation) return
    const encoded = JSON.stringify(navigation)
    if (previous.current === encoded) return
    previous.current = encoded
    void invoke('rememberNavigation', { scope: binding, navigation }).catch((error: Error) => {
      if (previous.current === encoded) onError(error.message)
    })
  }, [binding, navigation, onError])

  const position = scoped?.projects.find((item) => item.id === current?.project.id)
  const updatePosition = (patch: Partial<Omit<ProjectPosition, 'id'>>) => {
    if (!current?.active) return
    const id = current.project.id
    setResume((value) => {
      if (!value || value.binding !== binding) return value
      const previous = value.projects.find((item) => item.id === id)
      const next = { id, tab: 'overview', ...previous, ...patch }
      if (previous && next.tab === previous.tab && next.tasks === previous.tasks && next.settings === previous.settings)
        return value
      return { ...value, projects: [next, ...value.projects.filter((item) => item.id !== id)].slice(0, 32) }
    })
  }
  return { onDirectory, position, updatePosition }
}
