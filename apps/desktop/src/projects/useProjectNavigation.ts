import { useEffect, useRef, useState } from 'react'
import type { ProjectDirectoryItem } from '@xpert-ai/contracts'
import type { Bot, DesktopNavigation } from '../types'
import { invoke } from '../host'
import type { ProjectLeaveGuard } from './content-bridge'

type ChatPosition = NonNullable<DesktopNavigation['project']>['chat']

export function useProjectNavigation(binding: string, organizationId: string | null) {
  const version = useRef(0)
  const leaveGuard = useRef<ProjectLeaveGuard['current']>(null)
  const bindingRef = useRef(binding)
  bindingRef.current = binding
  const [state, setState] = useState<{
    binding: string
    project: ProjectDirectoryItem
    bot?: Bot
    position?: ChatPosition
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
  async function openChat(projectId: string, position: NonNullable<ChatPosition>) {
    if (!organizationId) return
    const revision = ++version.current
    const stale = () => revision !== version.current || bindingRef.current !== binding
    const scope = { projectId, organizationId }
    setError('')
    setBusy(true)
    try {
      const { conversationId, threadId, executionId } = position
      const conversation = conversationId
        ? await invoke('projectConversation', { ...scope, conversationId })
        : threadId
          ? (await invoke('projectConversations', scope)).find(
              (item) => item.threadId === threadId && item.xpertId === position.assistantId
            )
          : undefined
      if (stale()) return
      const assistantId = conversation?.xpertId || position.assistantId
      const bot = await invoke('projectExpert', { ...scope, assistantId })
      if (stale()) return
      const chat = {
        assistantId,
        threadId: conversation?.threadId || undefined,
        conversationId: conversation?.id,
        executionId
      }
      setState((state) => state && { ...state, ...chat, bot, position: chat, chat: true, active: true })
    } catch (error) {
      if (stale()) return
      setState((state) => (state && !state.bot ? { ...state, chat: false, position: undefined } : state))
      setError(error instanceof Error ? error.message : String(error))
    } finally {
      if (!stale()) setBusy(false)
    }
  }

  return {
    leaveGuard,
    current,
    error,
    busy,
    active: current?.active ?? false,
    async open(project: ProjectDirectoryItem, restore?: ChatPosition) {
      const revision = ++version.current
      if (current?.project.id !== project.id && leaveGuard.current && !(await leaveGuard.current())) return false
      if (revision !== version.current || bindingRef.current !== binding) return false
      setError('')
      setBusy(false)
      setState((state) =>
        state?.binding === binding && state.project.id === project.id
          ? { ...state, project, active: true, chat: false }
          : { binding, project, active: true, chat: !!restore, position: restore }
      )
      if (restore) void openChat(project.id, restore)
      return true
    },
    async leave() {
      const revision = ++version.current
      if (leaveGuard.current && !(await leaveGuard.current())) return false
      if (revision !== version.current || bindingRef.current !== binding) return false
      setBusy(false)
      setState((state) => state && { ...state, active: false })
      return true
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
    expert(assistantId: string, conversationId?: string, executionId?: string) {
      if (current) return openChat(current.project.id, { assistantId, conversationId, executionId })
    },
    trackThread(threadId: string | null) {
      setState((state) => {
        if (
          !state?.active ||
          !state.chat ||
          !state.bot ||
          state.bot !== current?.bot ||
          (state.position?.threadId ?? null) === threadId
        )
          return state
        // Do not change the mounted ChatPanel key when ChatKit assigns its first thread.
        return { ...state, position: { assistantId: state.bot.id, threadId: threadId ?? undefined } }
      })
    }
  }
}
