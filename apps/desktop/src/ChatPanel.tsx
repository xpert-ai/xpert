import { useVoiceOptions } from './voice/VoiceProvider'
import { useWorkspaceConnection } from './WorkspaceConnection'
import { apiRootUrl } from '../electron/connection/urls.mjs'
import { useDeliveredFile } from './files/DeliveredFile'
import { createWorkbenchHandler } from './workbench'
import { WindowActivity } from './computer-use/WindowActivity'
import { useShellIntegration } from './shell/useShellIntegration'
import { t } from './i18n'
import { ProjectCreationContext } from './projects/ProjectCreationContext'
import { useContext, useEffect, useRef, useState } from 'react'
import '@xpert-ai/chatkit-web-component'
import type { ChatKitOptions, XpertAIChatKit } from '@xpert-ai/chatkit-types'
import { Button } from '@xpert-ai/shadcn-ui'
import { CircleAlert, LoaderCircle } from '@/icons/hugeicons'
import { invoke } from './host'
import { getChatKitMessagePresentation, getChatKitTheme } from './theme'
import type { OpenConversationAction } from '@xpert-ai/contracts'
import type { DesktopWorkbenchTarget, WorkbenchRuntimeScope } from './workbench-entry'
import type { Bot, ConnectionConfig, HostMethods } from './types'
import { AssistantAppearanceDialog } from './avatar/AssistantAppearanceDialog'
import {
  ApplicationProjectDialog,
  type ApplicationProjectTarget,
  type ComposerTeamTarget
} from './projects/ApplicationProjectDialog'
import { assistantAccentColor } from './avatar/color'
import type { DesktopLastSession } from './assistant-list-types'

type FrameState = 'loading' | 'loaded' | 'ready' | 'timeout' | 'unavailable'

// A thin React lifecycle adapter; ChatKit owns every conversation interaction.
export function ChatPanel({
  bot,
  projectContext,
  embedded = false,
  groupId,
  selectionVersion = 0,
  config,
  dark,
  initialThread,
  initialWorkbench,
  initialVoice,
  onConversationRead,
  onOpenConversation,
  onOpenWorkbench,
  organizationId,
  preferencesKey,
  onRuntimeScope,
  onSessionChange,
  onNavigateSession,
  onHistoryUpdate,
  authority,
  onAppearanceSaved
}: {
  bot?: Bot
  embedded?: boolean
  projectContext?: {
    projectId: string
    projectName: string
    organizationId: string
    conversationId?: string
    executionId?: string
  }
  groupId?: string | null
  selectionVersion?: number
  config: ConnectionConfig
  dark: boolean
  initialWorkbench?: DesktopWorkbenchTarget | null
  organizationId: string | null
  preferencesKey?: string
  onRuntimeScope?: (scope: WorkbenchRuntimeScope | null) => void
  initialThread: string | null
  initialVoice?: DesktopLastSession['conversation'] | null
  onConversationRead: (botId: string, threadId: string | null) => void
  onOpenConversation: (action: OpenConversationAction) => void
  onOpenWorkbench: (target: import('./workbench-entry').WorkbenchNavigation) => Promise<boolean>
  onHistoryUpdate?: (visit: string, parameters: NonNullable<DesktopWorkbenchTarget['parameters']>) => void
  authority?: DesktopWorkbenchTarget
  onNavigateSession?: (
    source: DesktopLastSession,
    destination: DesktopLastSession,
    view?: DesktopWorkbenchTarget
  ) => void
  onSessionChange?: (session: DesktopLastSession) => void
  onAppearanceSaved: () => Promise<void>
}) {
  const botId = bot?.id ?? ''
  const accentColor = assistantAccentColor(groupId ? undefined : bot)
  const name = groupId ? t('Group conversation') : (bot?.name ?? '')
  const sessionKey = JSON.stringify([groupId, botId, selectionVersion])
  const creation = useContext(ProjectCreationContext)
  const creationRef = useRef(creation)
  creationRef.current = creation
  const activeSessionKey = useRef(sessionKey)
  activeSessionKey.current = sessionKey
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<XpertAIChatKit | null>(null)
  const optionsRef = useRef<ChatKitOptions | null>(null)
  const [frameState, setFrameState] = useState<FrameState>('loading')
  const frameReady = frameState === 'ready'
  const frameFailed = frameState === 'timeout' || frameState === 'unavailable'
  const [sessionError, setSessionError] = useState('')
  const [retry, setRetry] = useState(0)
  const reconnect = () => setRetry((value) => value + 1)
  const [customizeId, setCustomizeId] = useState<string | null>(null)
  type ProjectDialog = { sessionKey: string; target: ApplicationProjectTarget | ComposerTeamTarget }
  const [applicationProject, setApplicationProject] = useState<ProjectDialog | null>(null)
  const applicationProjectRef = useRef<ProjectDialog | null>(null)
  const updateApplicationProject = (next: ProjectDialog | null) => {
    applicationProjectRef.current = next
    setApplicationProject(next)
  }
  const delivery = useDeliveredFile(sessionKey)
  const deliveryRef = useRef(delivery.open)
  deliveryRef.current = delivery.open
  const shell = useShellIntegration(`${config.apiUrl}:${groupId || botId}`)
  const openLocalComputer = useRef(shell.openComputer)
  openLocalComputer.current = shell.openComputer
  // View APIs and navigation use the public key, including the provider namespace.
  const computers = { cloud: { viewKey: 'ProComputer__pro-computer' }, local: shell.computer }
  const computerState = JSON.stringify(computers)
  const previousComputerState = useRef(computerState)
  const [shellAssistantId, setShellAssistantId] = useState(initialVoice?.assistantId || bot?.assistantId || botId)
  const [threadId, setThreadId] = useState<string | null>(initialThread)
  const voiceOptions = useVoiceOptions(
    { botId, assistantId: shellAssistantId, threadId, name },
    (id) => {
      if (activeSessionKey.current !== sessionKey) return
      setThreadId(id)
      void instance.current?.setThreadId(id)
    },
    !groupId
  )
  const voiceRef = useRef(voiceOptions)
  voiceRef.current = voiceOptions
  const connection = useWorkspaceConnection(config.webUrl, shellAssistantId)
  const connectRef = useRef(connection.connect)
  connectRef.current = connection.connect
  const openWorkbenchRef = useRef(onOpenWorkbench)
  openWorkbenchRef.current = onOpenWorkbench
  const openConversationRef = useRef(onOpenConversation)
  openConversationRef.current = onOpenConversation
  const sessionChangeRef = useRef(onSessionChange)
  sessionChangeRef.current = onSessionChange
  const historyUpdateRef = useRef(onHistoryUpdate)
  historyUpdateRef.current = onHistoryUpdate
  const navigationRef = useRef(onNavigateSession)
  navigationRef.current = onNavigateSession
  const runtimeScopeRef = useRef(onRuntimeScope)
  runtimeScopeRef.current = onRuntimeScope
  const workbenchTargetRef = useRef(initialWorkbench)
  workbenchTargetRef.current = authority ?? initialWorkbench

  useEffect(() => {
    const node = document.createElement('xpertai-chatkit')
    const element = node as XpertAIChatKit
    let disposed = false
    instance.current = element
    setFrameState('loading')
    // Chromium also fires iframe load (chatkit.ready) for its network error page.
    element.addEventListener('chatkit.ready', () => {
      if (!disposed) setFrameState((state) => (state === 'loading' ? 'loaded' : state))
    })
    // StrictMode's discarded effect must not start an iframe navigation.
    queueMicrotask(() => {
      if (!disposed) container.current?.appendChild(node)
    })
    return () => {
      disposed = true
      element.remove()
      instance.current = null
    }
    // Account/organization changes remount the host in App; Assistant navigation only changes options.
  }, [config.apiUrl, config.frameUrl, config.webUrl, retry])

  useEffect(() => {
    if (frameState !== 'loading' && frameState !== 'loaded') return
    const delay = frameState === 'loaded' ? 5000 : 30000
    const failure = frameState === 'loaded' ? 'unavailable' : 'timeout'
    const timer = window.setTimeout(() => {
      setFrameState((state) => (state === frameState ? failure : state))
    }, delay)
    return () => window.clearTimeout(timer)
  }, [frameState, config.apiUrl, config.frameUrl, config.webUrl, retry])

  useEffect(() => {
    const element = instance.current
    if (!element) return
    let disposed = false
    const listeners = new AbortController()
    let activeThread = groupId ? null : initialThread
    let activeAssistant = groupId ? '' : initialVoice?.assistantId || bot?.assistantId || botId
    let activeProject = projectContext?.projectId ?? initialWorkbench?.projectId ?? initialVoice?.projectId ?? null
    let activeOrganization = initialWorkbench ? initialWorkbench.organizationId : organizationId
    const publishScope = () => {
      if (!disposed)
        runtimeScopeRef.current?.(
          groupId
            ? null
            : {
                assistantId: activeAssistant,
                projectId: activeProject,
                organizationId: activeOrganization ?? null
              }
        )
    }
    let activeConversation = initialThread ? (initialVoice ?? undefined) : undefined
    const remember = () => {
      if (disposed || groupId || (activeAssistant !== (bot?.assistantId || botId) && !activeConversation)) return
      sessionChangeRef.current?.({
        botId,
        threadId: activeThread,
        ...(activeConversation ? { conversation: activeConversation } : {})
      })
    }
    setShellAssistantId(activeAssistant)
    setThreadId(activeThread)
    setCustomizeId(null)
    updateApplicationProject(null)
    setSessionError('')
    const header = {
      enabled: true,
      windowDrag: !embedded && !!window.xpertDesktop,
      title: { text: name },
      character: { enabled: true, customizable: true, computers }
    }
    let creatingProject = false
    const workbench: NonNullable<ChatKitOptions['workbench']> = {
      ...(initialWorkbench && !groupId && initialWorkbench.assistantId === activeAssistant
        ? {
            navigation: {
              requestId: initialWorkbench.requestId,
              projectId: initialWorkbench.projectId,
              view: {
                viewKey: initialWorkbench.viewKey,
                selectionId: initialWorkbench.selectionId,
                parameters: initialWorkbench.parameters,
                ...(initialWorkbench.restoreLayout ? {} : { layout: 'maximized' as const })
              }
            }
          }
        : {}),
      enabled: true,
      viewRail: { enabled: true },
      preferencesKey,
      onClientCommand: groupId
        ? undefined
        : createWorkbenchHandler(
            botId,
            config.webUrl,
            (session, sourceView) => {
              if (!disposed) {
                const returnView =
                  sourceView && (!activeProject || activeProject === sourceView.projectId) ? sourceView : undefined
                const source = {
                  botId,
                  threadId: activeThread,
                  ...(activeConversation ? { conversation: activeConversation } : {})
                }
                activeAssistant = session.assistantId
                activeThread = session.threadId
                activeProject = session.projectId
                activeOrganization = session.organizationId ?? null
                publishScope()
                activeConversation =
                  session.conversationId && session.threadId
                    ? {
                        assistantId: session.assistantId,
                        conversationId: session.conversationId,
                        ...(session.projectId ? { projectId: session.projectId } : {})
                      }
                    : undefined
                navigationRef.current?.(
                  source,
                  {
                    botId,
                    threadId: activeThread,
                    ...(activeConversation ? { conversation: activeConversation } : {})
                  },
                  returnView
                )
                setShellAssistantId(session.assistantId)
                setThreadId(session.threadId)
                remember()
              }
            },
            {
              assistantId: () => (disposed ? undefined : activeAssistant),
              projectId: () => activeProject,
              createProject: (preset) => !disposed && !!creationRef.current.open?.(preset, activeOrganization ?? null),
              isApplicationProjectOpen: () => !disposed && applicationProjectRef.current?.sessionKey === sessionKey,
              createApplicationProject: (target) => {
                if (disposed || creatingProject || applicationProjectRef.current?.sessionKey === sessionKey)
                  return false
                updateApplicationProject({ sessionKey, target })
                return true
              },
              updateHistory: (visit, parameters) => {
                if (!disposed) historyUpdateRef.current?.(visit, parameters)
              },
              source: () => workbenchTargetRef.current?.source,
              projectEntry: () => (projectContext ? { ...projectContext, assistantId: activeAssistant } : undefined),
              sourceAssistantId: () => workbenchTargetRef.current?.assistantId,
              connect: (request) => connectRef.current(request)
            },
            (action) => openConversationRef.current(action),
            (target) => openWorkbenchRef.current(target)
          )
    }
    const locked = Boolean(projectContext || initialWorkbench?.source || (initialThread && initialVoice?.projectId))
    const creationScope = (assistantId: string) => {
      if (
        disposed ||
        groupId ||
        locked ||
        activeConversation ||
        !activeOrganization ||
        assistantId !== activeAssistant ||
        assistantId !== (bot?.assistantId || botId)
      )
        throw new Error('Project creation context changed')
      return { organizationId: activeOrganization, botId, assistantId }
    }
    const hostCreation = {
      async listTypes({ assistantId }: { assistantId: string }) {
        const scope = creationScope(assistantId)
        const result = await invoke('chatProjectTypes', scope)
        if (creationScope(assistantId).organizationId !== scope.organizationId)
          throw new Error('Project creation context changed')
        return result
      },
      async create(request: Omit<HostMethods['createChatProject']['input'], 'organizationId' | 'botId' | 'xpertIds'>) {
        const { assistantId, kind, projectType, name } = request
        const scope = creationScope(assistantId)
        const project = activeProject
        const thread = activeThread
        const check = () => {
          if (
            creationScope(assistantId).organizationId !== scope.organizationId ||
            project !== activeProject ||
            thread !== activeThread ||
            applicationProjectRef.current
          )
            throw new Error('Project creation context changed')
        }
        check()
        if (creatingProject) throw new Error('A project is already being created.')
        creatingProject = true
        try {
          let xpertIds: string[] | undefined
          if (kind === 'application') {
            const team = await invoke('chatProjectTeam', scope)
            check()
            if (
              team.projectType.applicationKey !== projectType.applicationKey ||
              team.projectType.projectTypeKey !== projectType.projectTypeKey
            )
              throw new Error('Project creation context changed')
            xpertIds =
              team.assistants.length === 1
                ? [assistantId]
                : await new Promise<string[] | undefined>((confirm) =>
                    updateApplicationProject({
                      sessionKey,
                      target: { assistantId, organizationId: scope.organizationId, name, team, confirm }
                    })
                  )
            if (!xpertIds) throw new DOMException('Cancelled', 'AbortError')
            check()
          }
          const result = await invoke('createChatProject', { ...scope, name, kind, projectType, xpertIds })
          check()
          creationRef.current.refresh?.()
          return result
        } finally {
          creatingProject = false
        }
      }
    }
    const options: ChatKitOptions = {
      ...(!groupId
        ? {
            ...shell.handlers,
            onClientTool: async (call) => {
              if (call.name !== 'desktop_window_control') return shell.handlers.onClientTool!(call)
              const id = call.tool_call_id || call.id
              const args = call.params
              const bridge = window.xpertDesktop
              if (
                disposed ||
                !bridge ||
                !bridge.supportsWindowControl ||
                args?.assistantId !== activeAssistant ||
                !activeThread ||
                args.threadId !== activeThread ||
                args.toolCallId !== id
              )
                return {
                  tool_call_id: id,
                  name: call.name,
                  status: 'error',
                  content: 'Window control is unavailable in this conversation.'
                }
              try {
                const result = await bridge.windowControl('run', args)
                return { tool_call_id: id, name: call.name, status: 'success', content: JSON.stringify(result) }
              } catch {
                return {
                  tool_call_id: id,
                  name: call.name,
                  status: 'error',
                  content: 'Window control stopped or unavailable.'
                }
              }
            }
          }
        : {}),
      sessionKey,
      group: groupId ? { id: groupId } : undefined,
      frameUrl: config.frameUrl,
      displayMode: 'chat',
      pet: false,
      realtimeVoice: groupId ? undefined : voiceRef.current,
      api: {
        apiUrl: `${apiRootUrl(config.apiUrl)}/api/ai`,
        xpertId: activeAssistant || undefined,
        projectId:
          projectContext?.projectId ??
          initialWorkbench?.projectId ??
          (initialThread ? initialVoice?.projectId : undefined),
        getClientSecret: async () => {
          // The session request proves ChatKit started, independently of API latency or authorization.
          if (!disposed && activeSessionKey.current === sessionKey) setFrameState('ready')
          const recovered = <T,>(value: T): T => {
            if (!disposed && activeSessionKey.current === sessionKey) {
              setSessionError('')
              publishScope()
            }
            return value
          }
          try {
            if (groupId)
              return recovered(
                await invoke('chatSession', { scope: { kind: 'conversation', conversationId: groupId } })
              )
            if (projectContext)
              return recovered(await invoke('projectChatSession', { ...projectContext, assistantId: activeAssistant }))
            const destination = workbenchTargetRef.current
            if (initialVoice && initialThread) {
              const session = await invoke('workbenchSession', {
                botId,
                target: 'assistant.conversation',
                source: destination?.source,
                sourceAssistantId: destination?.assistantId,
                conversationId: initialVoice.conversationId,
                projectId: initialVoice.projectId,
                threadId: initialThread
              })
              if (session.assistantId !== initialVoice.assistantId)
                throw new Error(t('Could not create a chat session.'))
              return recovered({ secret: session.secret, organizationId: session.organizationId })
            }
            if (destination?.source || destination?.projectId) {
              const session = await invoke('workbenchSession', {
                botId,
                target: destination.source ? 'workbench.view' : 'assistant.project',
                assistantId: activeAssistant,
                source: destination.source,
                sourceAssistantId: destination.assistantId,
                projectId: destination.projectId ?? undefined
              })
              return recovered({ secret: session.secret, organizationId: session.organizationId })
            }
            return recovered(await invoke('chatSession', botId))
          } catch (error) {
            if (!disposed && activeSessionKey.current === sessionKey) {
              setSessionError((error instanceof Error && error.message) || t('Could not create a chat session.'))
            }
            throw error
          }
        }
      },
      locale: config.locale,
      theme: getChatKitTheme(document.documentElement.classList.contains('dark'), config.appearance, accentColor),
      messagePresentation: groupId ? { mode: 'bubbles' } : getChatKitMessagePresentation(config.appearance),
      layout: { maxWidth: embedded ? '100%' : 960 },
      initialThread: activeThread,
      header,
      history: { enabled: true },
      taskSummary: { enabled: true },
      composer: {
        projects: {
          enabled: true,
          locked,
          ...(!groupId && !locked ? { hostCreation } : {}),
          label: projectContext?.projectName
        },
        attachments: { enabled: true, maxCount: 5, maxSize: 50 * 1024 * 1024 },
        resources: { enabled: true, onConnect: (request) => connectRef.current(request) },
        connectors: { enabled: true }
      },
      workbench,
      toolOutputAttachments: {
        onRequestPreview: ({ attachment }) => invoke('toolOutputPreview', attachment)
      },
      request: {
        context: {
          source: 'desktop',
          ...(projectContext?.executionId
            ? {
                env: {
                  projectId: projectContext.projectId,
                  ...(projectContext.conversationId ? { conversationId: projectContext.conversationId } : {}),
                  ...(initialThread ? { threadId: initialThread } : {}),
                  executionId: projectContext.executionId
                }
              }
            : {})
        }
      }
    }
    element.setOptions(options)
    optionsRef.current = options
    element.addEventListener(
      'chatkit.project.change',
      (event) => {
        if (!disposed) {
          activeProject = event.detail.projectId
          publishScope()
        }
      },
      { signal: listeners.signal }
    )
    element.addEventListener(
      'chatkit.thread.change',
      (event) => {
        if (!disposed) {
          if (activeThread !== event.detail.threadId) {
            activeConversation = undefined
            if (activeThread) void window.xpertDesktop?.windowControl?.('stop').catch(() => {})
          }
          activeThread = event.detail.threadId
          setThreadId(event.detail.threadId)
          remember()
        }
      },
      { signal: listeners.signal }
    )
    element.addEventListener(
      'chatkit.effect',
      (event) => {
        if (disposed) return
        const { name, data } = event.detail
        if (
          name === 'assistant.customize' &&
          data &&
          typeof data === 'object' &&
          'assistantId' in data &&
          data.assistantId === activeAssistant
        )
          setCustomizeId(activeAssistant)
        else if (
          name === 'assistant.computer.open' &&
          data &&
          typeof data === 'object' &&
          'assistantId' in data &&
          data.assistantId === activeAssistant &&
          'kind' in data &&
          data.kind === 'local'
        )
          openLocalComputer.current()
        else deliveryRef.current(event.detail)
      },
      { signal: listeners.signal }
    )
    const read = () => {
      remember()
      if (!disposed && !groupId && activeAssistant === (bot?.assistantId || botId))
        onConversationRead(botId, activeThread)
    }
    element.addEventListener('chatkit.thread.load.end', read, { signal: listeners.signal })
    element.addEventListener('chatkit.response.end', read, { signal: listeners.signal })
    return () => {
      disposed = true
      const target = applicationProjectRef.current?.target
      if (target && 'confirm' in target) target.confirm()
      void window.xpertDesktop?.windowControl?.('stop').catch(() => {})
      listeners.abort()
      runtimeScopeRef.current?.(null)
    }
    // Presentation changes are applied separately without resetting the logical session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionKey, config.apiUrl, config.frameUrl, config.webUrl, retry])

  useEffect(() => {
    if (!initialWorkbench || !instance.current || !optionsRef.current) return
    // Refocusing an authorized View must not reset the current conversation or recreate ChatKit.
    const options = {
      ...optionsRef.current,
      workbench: {
        ...optionsRef.current.workbench,
        navigation: {
          requestId: initialWorkbench.requestId,
          projectId: initialWorkbench.projectId,
          view: {
            viewKey: initialWorkbench.viewKey,
            selectionId: initialWorkbench.selectionId,
            parameters: initialWorkbench.parameters,
            ...(initialWorkbench.restoreLayout ? {} : { layout: 'maximized' as const })
          }
        }
      }
    }
    optionsRef.current = options
    instance.current.setOptions(options)
  }, [initialWorkbench])

  useEffect(() => {
    if (frameReady && instance.current && optionsRef.current) {
      const theme = getChatKitTheme(dark, config.appearance, accentColor)
      const messagePresentation = groupId
        ? { mode: 'bubbles' as const }
        : getChatKitMessagePresentation(config.appearance)
      if (
        JSON.stringify(optionsRef.current.theme) === JSON.stringify(theme) &&
        JSON.stringify(optionsRef.current.messagePresentation) === JSON.stringify(messagePresentation) &&
        optionsRef.current.locale === config.locale &&
        optionsRef.current.header?.title?.text === name &&
        previousComputerState.current === computerState
      )
        return
      previousComputerState.current = computerState
      const options = {
        ...optionsRef.current,
        theme,
        messagePresentation,
        locale: config.locale,
        header: {
          ...optionsRef.current.header,
          title: { text: name },
          character: { enabled: true, customizable: true, computers }
        }
      }
      optionsRef.current = options
      instance.current.setOptions(options)
    }
  }, [dark, frameReady, config.appearance, config.locale, name, groupId, computerState, accentColor])

  useEffect(() => {
    if (!frameReady || !instance.current || !optionsRef.current) return
    const options = { ...optionsRef.current, realtimeVoice: groupId ? undefined : voiceOptions }
    optionsRef.current = options
    instance.current.setOptions(options)
  }, [frameReady, voiceOptions, groupId])

  return (
    <section
      aria-label={groupId ? t('Group conversation') : t('Chat with {{name}}', { name })}
      className="relative flex h-full min-w-0 flex-1 flex-col bg-background"
    >
      {connection.status}
      {delivery.dialog}
      <WindowActivity />
      {shell.dialog}
      {customizeId && (
        <AssistantAppearanceDialog
          botId={customizeId}
          onClose={() => setCustomizeId(null)}
          onSaved={async () => {
            await onAppearanceSaved()
            if (optionsRef.current) instance.current?.setOptions(optionsRef.current)
          }}
        />
      )}
      {applicationProject?.sessionKey === sessionKey && (
        <ApplicationProjectDialog
          key={sessionKey}
          botId={botId}
          target={applicationProject.target}
          onClose={(ids) => {
            if ('confirm' in applicationProject.target) applicationProject.target.confirm(ids)
            updateApplicationProject(null)
          }}
          onCreated={() => creationRef.current.refresh?.()}
          onOpen={(project) =>
            'viewKey' in applicationProject.target
              ? openWorkbenchRef.current({
                  target: 'workbench.view',
                  assistantId: applicationProject.target.assistantId,
                  organizationId: applicationProject.target.organizationId,
                  projectId: project.id,
                  viewKey: applicationProject.target.viewKey
                })
              : Promise.resolve(false)
          }
        />
      )}
      {frameReady && sessionError && (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-3 border-b bg-destructive/5 px-6 py-3 text-sm text-destructive"
        >
          <span className="flex-1">{sessionError}</span>
          <Button variant="outline" size="sm" onClick={reconnect}>
            {t('Reconnect')}
          </Button>
        </div>
      )}
      {frameFailed && (
        <div
          role="alert"
          className="absolute inset-0 z-10 flex flex-col items-center overflow-auto bg-background p-4 text-center"
        >
          <div className="my-auto flex w-full max-w-sm shrink-0 flex-col items-center gap-3">
            <CircleAlert aria-hidden="true" className="size-7 text-destructive" />
            <p className="text-sm font-medium text-foreground">
              {frameState === 'timeout'
                ? t('ChatKit took too long to load. Check the ChatKit URL and retry.')
                : t('ChatKit could not connect. Check your connection settings.')}
            </p>
            <p className="max-w-full break-all font-mono text-xs text-muted-foreground">{config.frameUrl}</p>
            <Button size="sm" onClick={reconnect}>
              {t('Reconnect')}
            </Button>
          </div>
        </div>
      )}
      {!frameReady && !frameFailed && (
        <div
          role="status"
          className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center gap-3 bg-background text-sm text-muted-foreground"
        >
          <LoaderCircle className="size-4 animate-spin" />
          {t('Connecting to {{name}}…', { name })}
        </div>
      )}
      <div ref={container} inert={!frameReady} className="min-h-0 flex-1" />
    </section>
  )
}
