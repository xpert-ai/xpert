import {
  EVENT_INBOX_VIEW_KEY,
  WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND,
  parseOpenConversationAction,
  type OpenConversationAction
} from '@xpert-ai/contracts'
import { isAudioCaptureCommand } from '@xpert-ai/desktop-protocol'
import type { ChatKitWorkbenchClientCommandRequest, WorkspaceConnectorConnectHandler } from '@xpert-ai/chatkit-types'
import { parseProjectNavigation } from '../electron/project-navigation.mjs'
import type { DesktopWorkbenchTarget, WorkbenchNavigation } from './workbench-entry'
import { platformCommandUrl } from '../electron/workbench-platform.mjs'
import { invoke, HostError } from './host'
import type { WorkbenchSession } from './types'

function value(payload: unknown, key: string): string | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const item: unknown = Reflect.get(payload, key)
  return typeof item === 'string' && item.trim() ? item.trim() : undefined
}

function pipelinePresentation(params: object) {
  const parameters: NonNullable<DesktopWorkbenchTarget['parameters']> = {}
  for (const key of ['pipelineLane', 'selectedLane']) {
    const item: unknown = Reflect.get(params, key)
    if (typeof item === 'string' && item.length <= 200) parameters[key] = item
  }
  for (const key of ['showApprovalSteps', 'onlyBlocked']) {
    const item: unknown = Reflect.get(params, key)
    if (typeof item === 'boolean') parameters[key] = item
  }
  for (const key of ['pipelineScale', 'scrollLeft', 'scrollTop']) {
    const item: unknown = Reflect.get(params, key)
    if (
      typeof item === 'number' &&
      Number.isFinite(item) &&
      item >= 0 &&
      (key !== 'pipelineScale' || (item >= 0.1 && item <= 2))
    )
      parameters[key] = item
  }
  if ('pipelineMode' in params && (params.pipelineMode === 'stage' || params.pipelineMode === 'time'))
    parameters.pipelineMode = params.pipelineMode
  return parameters
}

function pipelineSource(
  request: ChatKitWorkbenchClientCommandRequest,
  session: WorkbenchSession,
  sourceAssistant?: string
): DesktopWorkbenchTarget | undefined {
  if (
    request.viewKey !== 'platform.project-tasks__timeline' ||
    request.hostId !== sourceAssistant ||
    !session.projectId ||
    !request.payload ||
    typeof request.payload !== 'object'
  )
    return
  // ChatKit forwards a cross-thread execution as a conversation with its normalized View query.
  const query = 'query' in request.payload ? request.payload.query : request.payload
  if (!query || typeof query !== 'object' || !('parameters' in query)) return
  const params = query.parameters
  if (
    !params ||
    typeof params !== 'object' ||
    !('pipelineReturn' in params) ||
    (params.pipelineReturn !== 'canvas' && params.pipelineReturn !== 'detail')
  )
    return
  const focus = parseProjectNavigation({
    target: 'project.pipelines',
    projectId: session.projectId,
    pipelineInstanceId: value(params, 'pipelineInstanceId'),
    pipelineRoundId: value(params, 'pipelineRoundId'),
    pipelineNodeId: value(params, 'pipelineNodeId')
  })
  if (!focus?.pipelineInstanceId || !focus.pipelineRoundId || !focus.pipelineNodeId) return
  const parameters: NonNullable<DesktopWorkbenchTarget['parameters']> = {
    ...pipelinePresentation(params),
    initialTab: 'pipeline',
    pipelineReturn: params.pipelineReturn,
    pipelineInstanceId: focus.pipelineInstanceId,
    pipelineRoundId: focus.pipelineRoundId,
    pipelineNodeId: focus.pipelineNodeId
  }
  return {
    assistantId: request.hostId,
    organizationId: session.organizationId ?? null,
    projectId: session.projectId,
    viewKey: request.viewKey,
    parameters,
    restoreLayout: true
  }
}

export function createWorkbenchHandler(
  botId: string,
  webUrl: string,
  onSession: (session: WorkbenchSession, sourceView?: DesktopWorkbenchTarget) => void,
  connection?: {
    assistantId: () => string | undefined
    projectId?: () => string | null | undefined
    connect: WorkspaceConnectorConnectHandler
    source?: () => WorkbenchNavigation | undefined
    projectEntry?: () => { projectId: string; assistantId: string; organizationId: string } | undefined
    sourceAssistantId?: () => string | undefined
    createProject?: (preset: import('./projects/project-setup').ProjectPreset) => boolean
    createApplicationProject?: (target: {
      assistantId: string
      projectId: string | null
      organizationId: string
      viewKey: string
    }) => boolean
    isApplicationProjectOpen?: () => boolean
    updateHistory?: (visit: string, parameters: NonNullable<DesktopWorkbenchTarget['parameters']>) => void
  },
  openConversation?: (action: OpenConversationAction) => void,
  openWorkbench?: (target: WorkbenchNavigation) => Promise<boolean>
) {
  let navigationRevision = 0
  let lastSessionScope: string | undefined
  let activeAssistantId: string | undefined
  let connecting: { assistantId: string; provider: string; result: Promise<unknown> } | undefined
  let openingApplicationProject = false
  return async (request: ChatKitWorkbenchClientCommandRequest) => {
    const { commandKey, payload } = request
    try {
      if (commandKey === 'workbench.host.action') {
        const assistantId = connection?.assistantId()
        const projectId = connection?.projectId?.()
        if (
          !assistantId ||
          request.hostType !== 'agent' ||
          request.hostId !== assistantId ||
          request.viewKey !== 'platform.assistant-settings__settings' ||
          request.resourceCard
        ) {
          return { success: false, code: 'forbidden' }
        }
        const result = await invoke('workbenchHostAction', {
          commandKey,
          botId,
          assistantId,
          projectId,
          viewKey: request.viewKey,
          payload
        })
        if (connection?.assistantId() !== assistantId || connection?.projectId?.() !== projectId)
          return { success: false, code: 'stale_context' }
        return result
      }
      if (commandKey === WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND) {
        const assistantId = connection?.assistantId()
        const projectId = connection?.projectId?.() ?? null
        if (
          !assistantId ||
          request.hostType !== 'agent' ||
          request.hostId !== assistantId ||
          request.resourceCard ||
          !request.viewKey ||
          !connection?.createApplicationProject
        )
          return { success: false, code: 'forbidden' }
        if (openingApplicationProject || connection.isApplicationProjectOpen?.())
          return { success: false, code: 'busy' }
        openingApplicationProject = true
        try {
          const preview = await invoke('previewApplicationProject', {
            botId,
            assistantId,
            projectId,
            viewKey: request.viewKey
          })
          if (connection.assistantId() !== assistantId || (connection.projectId?.() ?? null) !== projectId)
            return { success: false, code: 'context_changed' }
          if (!preview.ok) return preview.result
          return connection.createApplicationProject({
            assistantId,
            projectId,
            organizationId: preview.organizationId,
            viewKey: request.viewKey
          })
            ? { success: true, status: 'opened' }
            : { success: false, code: 'busy' }
        } finally {
          openingApplicationProject = false
        }
      }
      if (commandKey === 'project.create.open') {
        const assistantId = connection?.assistantId()
        if (
          !assistantId ||
          request.hostType !== 'agent' ||
          request.hostId !== assistantId ||
          !connection?.createProject
        )
          return { success: false, code: 'stale_context' }
        const applicationKey = value(payload, 'applicationKey'),
          projectTypeKey = value(payload, 'projectTypeKey'),
          sopKey = value(payload, 'sopKey')
        if (
          !applicationKey ||
          applicationKey.length > 255 ||
          !projectTypeKey ||
          projectTypeKey.length > 255 ||
          !sopKey ||
          sopKey.length > 512 ||
          !/@[1-9][0-9]*$/.test(sopKey) ||
          !payload ||
          typeof payload !== 'object' ||
          Object.keys(payload).length !== 3
        )
          return { success: false, code: 'invalid_input' }
        return connection.createProject({ applicationKey, projectTypeKey, sopKey })
          ? { success: true }
          : { success: false, code: 'stale_context' }
      }
      if (commandKey === 'project.pipeline.history.update') {
        const visit = value(payload, 'visit')
        if (
          request.hostType !== 'agent' ||
          request.hostId !== connection?.assistantId() ||
          request.viewKey !== 'platform.project-tasks__timeline' ||
          !connection?.updateHistory ||
          !visit ||
          !payload ||
          typeof payload !== 'object' ||
          !('parameters' in payload) ||
          !payload.parameters ||
          typeof payload.parameters !== 'object'
        )
          return { success: false, code: 'stale_context' }
        connection.updateHistory(visit, pipelinePresentation(payload.parameters))
        return { success: true }
      }
      if (commandKey === 'open_conversation') {
        const assistantId = connection?.assistantId()
        if (
          !assistantId ||
          request.hostType !== 'agent' ||
          request.hostId !== assistantId ||
          request.viewKey !== EVENT_INBOX_VIEW_KEY ||
          !openConversation
        )
          return { success: false, code: 'forbidden' }
        const action = await invoke('workbenchInboxConversation', { assistantId, viewKey: request.viewKey, payload })
        if (connection?.assistantId() !== assistantId) return { success: false, code: 'stale_context' }
        openConversation(parseOpenConversationAction(action))
        return { success: true }
      }
      if (commandKey === 'artifact.use-grants.manage') {
        const assistantId = connection?.assistantId()
        if (!assistantId || request.hostType !== 'agent' || request.hostId !== assistantId)
          return { success: false, code: 'stale_context' }
        const result = await invoke('manageArtifactGrant', {
          botId,
          hostId: assistantId,
          viewKey: request.viewKey,
          payload
        })
        return connection?.assistantId() === assistantId ? result : { success: false, code: 'stale_context' }
      }
      if (commandKey === 'workspace.connector.connect') {
        if (!connection) return { success: false, code: 'unsupported' }
        const provider = value(payload, 'provider')
        if (request.hostType !== 'agent' || !provider || !/^[a-z][a-z0-9_-]{0,63}$/.test(provider))
          return { success: false, code: 'invalid_payload' }
        const assistantId = connection.assistantId()
        if (!assistantId || request.hostId !== assistantId) return { success: false, code: 'context_changed' }
        if (connecting)
          return connecting.assistantId === assistantId && connecting.provider === provider
            ? await connecting.result
            : { success: false, code: 'connection_in_progress' }
        const result = (async () => {
          const prepared = await invoke('preparePluginConnection', { assistantId, provider })
          if (connection.assistantId() !== assistantId) return { success: false, code: 'context_changed' }
          if (!prepared.success) return prepared
          const data = await connection.connect(prepared.data)
          if (connection.assistantId() !== assistantId) return { success: false, code: 'context_changed' }
          return { success: true, data }
        })()
        connecting = { assistantId, provider, result }
        try {
          return await result
        } finally {
          connecting = undefined
        }
      }
      if (isAudioCaptureCommand(commandKey)) {
        if (!window.xpertDesktop?.audioCapture) return { success: false, code: 'desktop_required' }
        // Activation is supplied by ChatKit's trusted shell, never by an iframe payload.
        const userActivated = 'userActivated' in request && request.userActivated === true
        return window.xpertDesktop.audioCapture({
          botId,
          hostId: request.hostId,
          viewKey: request.viewKey,
          commandKey,
          payload,
          userActivated
        })
      }
      if (commandKey === 'workbench.navigation.open') {
        const target = value(payload, 'target')
        if (target === 'project.pipelines') {
          const navigation = parseProjectNavigation(payload)
          if (!navigation || !openWorkbench) return { success: false, code: 'unsupported_target' }
          const source = connection?.source?.()
          if (source && navigation.organizationId !== undefined && navigation.organizationId !== source.organizationId)
            return { success: false, code: 'forbidden' }
          const opened = await openWorkbench({
            ...navigation,
            ...(source ? { organizationId: source.organizationId } : {})
          })
          return { success: opened, status: opened ? 'opened' : 'cancelled', external: false }
        }
        if (target === 'assistant.conversation' || target === 'assistant.project') {
          const revision = ++navigationRevision
          const sourceAssistant = connection?.assistantId()
          const setup = request.viewKey === 'chatkit.project-setup'
          const launchAssistant = setup && value(payload, 'xpertId')
          if (
            setup &&
            (target !== 'assistant.project' ||
              !launchAssistant ||
              !value(payload, 'projectId') ||
              request.hostType !== 'agent' ||
              !sourceAssistant ||
              request.hostId !== sourceAssistant ||
              !('userActivated' in request) ||
              request.userActivated !== true ||
              value(payload, 'conversationId') ||
              value(payload, 'threadId'))
          )
            return { success: false, code: 'forbidden' }
          // Only the explicit setup action requests a different member. The session endpoint
          // authorizes the exact project and Assistant before the host accepts a transition.
          const session = await invoke('workbenchSession', {
            botId,
            target,
            source: connection?.source?.(),
            projectEntry: connection?.projectEntry?.(),
            sourceAssistantId: connection?.sourceAssistantId?.(),
            // Only the authenticated host response may change the active Assistant.
            // Restored conversations already have a canonical Assistant before this handler navigates once.
            ...(target === 'assistant.project'
              ? { assistantId: launchAssistant || activeAssistantId || sourceAssistant }
              : {}),
            conversationId: value(payload, 'conversationId'),
            projectId: value(payload, 'projectId'),
            threadId: value(payload, 'threadId')
          })
          if (revision !== navigationRevision || connection?.assistantId() !== sourceAssistant)
            return { success: false, code: 'stale_context' }
          if (setup && (session.assistantId !== launchAssistant || session.projectId !== value(payload, 'projectId')))
            return { success: false, code: 'navigation_mismatch' }
          activeAssistantId = session.assistantId
          const scope = JSON.stringify([
            session.assistantId,
            session.projectId,
            session.threadId,
            session.conversationId,
            session.organizationId
          ])
          if (scope !== lastSessionScope) {
            onSession(session, pipelineSource(request, session, sourceAssistant))
            lastSessionScope = scope
          }
          // ChatKit consumes this host-only response and strips credentials from the plugin result.
          return { success: true, session }
        }
      }
      if (commandKey === 'workbench.navigation.open' || commandKey === 'platform.data-source.create') {
        const navigation = commandKey === 'platform.data-source.create' ? { target: commandKey } : payload
        const url = platformCommandUrl(webUrl, navigation)
        if (!url) return { success: false, code: 'unsupported_target' }
        let opened: boolean
        if (window.xpertDesktop) opened = await window.xpertDesktop.openPlatform(navigation)
        else {
          const tab = window.open('about:blank', '_blank')
          opened = Boolean(tab)
          if (tab) {
            tab.opener = null
            tab.location.href = url
          }
        }
        // Opening platform management does not claim that a data source has been created.
        return opened
          ? { success: true, status: 'opened', external: true }
          : { success: false, code: 'navigation_cancelled' }
      }
      return { success: false, code: 'unsupported', commandKey }
    } catch (error) {
      return {
        success: false,
        code:
          commandKey === 'workspace.connector.connect'
            ? connectionErrorCode(error)
            : error instanceof HostError && error.status === 403
              ? 'forbidden'
              : commandKey === WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND
                ? 'unavailable'
                : 'navigation_failed',
        message: error instanceof Error ? error.message : undefined
      }
    }
  }
}

function connectionErrorCode(error: unknown) {
  if (!(error instanceof HostError)) return 'connection_failed'
  if (error.key === 'connection_navigation_failed') return error.key
  if (error.status === 401) return 'authentication_required'
  if (error.status === 403) return 'forbidden'
  if (error.status === 408) return 'connection_timeout'
  if (error.status === 409) return 'context_changed'
  return 'connection_failed'
}
