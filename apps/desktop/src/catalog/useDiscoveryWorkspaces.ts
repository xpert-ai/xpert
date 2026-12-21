import { useEffect, useRef, useState } from 'react'
import type { DiscoveryWorkspace } from '../catalog-types'
import { invoke } from '../host'

export function useDiscoveryWorkspaces(
  binding: string,
  organizationId: string | null | undefined,
  saved?: string | null
) {
  const [workspaceId, setWorkspaceId] = useState('')
  const workspaceRef = useRef(workspaceId)
  workspaceRef.current = workspaceId
  const [workspaceOptions, setWorkspaceOptions] = useState<DiscoveryWorkspace[]>([])
  const [workspacesLoading, setWorkspacesLoading] = useState(true)
  const [workspaceError, setWorkspaceError] = useState('')
  const [workspaceRevision, setWorkspaceRevision] = useState(0)
  useEffect(() => {
    workspaceRef.current = saved ?? ''
    setWorkspaceId(workspaceRef.current)
    setWorkspaceOptions([])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [binding])
  useEffect(() => {
    let active = true
    setWorkspaceError('')
    setWorkspacesLoading(!!organizationId)
    if (organizationId)
      void invoke('discoveryWorkspaces')
        .then((options) => {
          if (!active) return
          setWorkspaceOptions(options)
          setWorkspaceId((current) => (options.some((item) => item.id === current) ? current : ''))
        })
        .catch((reason: Error) => {
          if (active) setWorkspaceError(reason.message)
        })
        .finally(() => {
          if (active) setWorkspacesLoading(false)
        })
    return () => {
      active = false
    }
  }, [binding, organizationId, workspaceRevision])
  const workspace = workspaceOptions.find((option) => option.id === workspaceId)
  return {
    workspaceId,
    setWorkspaceId,
    workspaceRef,
    workspaceOptions,
    workspacesLoading,
    workspaceError,
    setWorkspaceRevision,
    workspace
  }
}
