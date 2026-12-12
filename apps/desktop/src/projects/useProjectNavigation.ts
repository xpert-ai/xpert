import { useEffect, useRef, useState } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import type { Bot } from '../types'
import { invoke } from '../host'

export function useProjectNavigation(binding: string, organizationId: string | null) {
  const version = useRef(0)
  const bindingRef = useRef(binding)
  bindingRef.current = binding
  const [state, setState] = useState<{
    binding: string
    project: ProjectDirectoryItem
    bot?: Bot
    threadId?: string
    conversationId?: string
    executionId?: string
    chat: boolean
    active: boolean
  }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    version.current++
    setState(undefined)
    setError('')
    setBusy(false)
  }, [binding])
  const current = state?.binding === binding ? state : undefined
  return {
    current,
    error,
    busy,
    active: current?.active ?? false,
    open(project: ProjectDirectoryItem) {
      version.current++
      setError('')
      setBusy(false)
      setState((state) =>
        state?.binding === binding && state.project.id === project.id
          ? { ...state, project, active: true, chat: false }
          : { binding, project, active: true, chat: false }
      )
    },
    leave() {
      version.current++
      setBusy(false)
      setState((state) => state && { ...state, active: false })
    },
    page() {
      version.current++
      setError('')
      setBusy(false)
      setState((state) => state && { ...state, active: true, chat: false })
    },
    chat() {
      setState((state) => state && { ...state, active: true, chat: true })
    },
    async expert(assistantId: string, conversationId?: string, executionId?: string) {
      if (!current || !organizationId) return
      const revision = ++version.current
      setError('')
      setBusy(true)
      try {
        const conversation = conversationId
          ? await invoke('projectConversation', { projectId: current.project.id, organizationId, conversationId })
          : undefined
        if (revision !== version.current || bindingRef.current !== binding) return
        assistantId = conversation?.xpertId || assistantId
        const bot = await invoke('projectExpert', { projectId: current.project.id, organizationId, assistantId })
        if (revision !== version.current || bindingRef.current !== binding) return
        setState(
          (state) =>
            state && {
              ...state,
              bot,
              threadId: conversation?.threadId || undefined,
              conversationId: conversation?.id,
              executionId,
              chat: true,
              active: true
            }
        )
      } catch (error) {
        if (revision === version.current && bindingRef.current === binding)
          setError(error instanceof Error ? error.message : String(error))
      } finally {
        if (revision === version.current && bindingRef.current === binding) setBusy(false)
      }
    }
  }
}
