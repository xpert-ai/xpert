import {
  WORKBENCH_AGENT_EVOLUTION_TARGET,
  WORKBENCH_AGENT_EVOLUTION_CHANGE_TARGET,
  WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
  WORKBENCH_ASSISTANT_EXECUTION_TARGET,
  WORKBENCH_ASSISTANT_PROJECT_TARGET,
  WORKBENCH_EXTENSION_VIEW_TARGET,
  WORKBENCH_PROJECT_APPLICATION_TARGET,
  WORKBENCH_PROJECT_PIPELINES_TARGET,
  WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
  WORKBENCH_NAVIGATION_OPEN_COMMAND,
  type WorkbenchAssistantConversationOpenRequest,
  type WorkbenchAssistantProjectOpenRequest,
  type WorkbenchExtensionViewOpenRequest,
  type XpertViewScalar
} from '@xpert-ai/contracts'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'

export {
  WORKBENCH_AGENT_EVOLUTION_TARGET,
  WORKBENCH_AGENT_EVOLUTION_CHANGE_TARGET,
  WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
  WORKBENCH_ASSISTANT_EXECUTION_TARGET,
  WORKBENCH_ASSISTANT_PROJECT_TARGET,
  WORKBENCH_EXTENSION_VIEW_TARGET,
  WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
  type WorkbenchAssistantConversationOpenRequest,
  type WorkbenchAssistantProjectOpenRequest,
  type WorkbenchExtensionViewOpenRequest,
  type WorkbenchNavigationOpenPayload,
  type WorkbenchNavigationOpenTarget
} from '@xpert-ai/contracts'

type WorkbenchNavigationOpenCommandOptions = {
  active?: () => boolean
  navigate?: (
    commands: string[],
    options?: { queryParams?: Record<string, string>; state?: Record<string, unknown> }
  ) => Promise<unknown> | unknown
  openAssistantConversation?: (
    request: WorkbenchAssistantConversationOpenRequest,
    view?: WorkbenchExtensionViewOpenRequest
  ) => Promise<unknown> | unknown
  /** Host-owned navigation for selecting an Assistant Project workspace. */
  openAssistantProject?: (
    request: WorkbenchAssistantProjectOpenRequest,
    context?: { assistantId?: string }
  ) => Promise<unknown> | unknown
  openWorkbenchView?: (
    request: WorkbenchExtensionViewOpenRequest,
    context?: { assistantId?: string; projectId?: string }
  ) => Promise<unknown> | unknown
}

export function registerWorkbenchNavigationOpenCommand(
  registry: ViewClientCommandRegistry,
  options: WorkbenchNavigationOpenCommandOptions = {}
) {
  const handle = async (payload: unknown) => {
    const target = getString(payload, 'target')
    if (!target) {
      return {
        success: false,
        code: 'bad_request',
        message: 'Navigation target is required.'
      }
    }

    if (target === WORKBENCH_PROJECT_APPLICATION_TARGET || target === WORKBENCH_PROJECT_PIPELINES_TARGET) {
      const projectId = getString(payload, 'projectId')
      if (
        !projectId ||
        !/^[a-zA-Z0-9_.:-]{1,200}$/.test(projectId) ||
        ['.', '..'].includes(projectId) ||
        !options.navigate
      )
        return { success: false, code: 'bad_request', message: 'A valid Project and host navigation are required.' }
      const focus: Record<string, string> = {}
      for (const key of ['pipelineNodeId', 'pipelineInstanceId', 'pipelineRoundId']) {
        if (!payload || typeof payload !== 'object' || !(key in payload)) continue
        const value = getString(payload, key)
        if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))
          return { success: false, code: 'bad_request' }
        focus[key] = value
      }
      if (
        target === WORKBENCH_PROJECT_APPLICATION_TARGET &&
        (focus.pipelineInstanceId || focus.pipelineRoundId) &&
        !(focus.pipelineInstanceId && focus.pipelineRoundId && focus.pipelineNodeId)
      )
        return { success: false, code: 'bad_request' }
      const commands = [
        '/project',
        projectId,
        target === WORKBENCH_PROJECT_APPLICATION_TARGET ? 'application' : 'pipelines'
      ]
      const opened = Object.keys(focus).length
        ? await options.navigate(commands, { queryParams: focus })
        : await options.navigate(commands)
      return opened === false
        ? { success: false, code: 'navigation_cancelled' }
        : { success: true, status: 'opened', target, projectId }
    }

    const conversationTarget =
      target === WORKBENCH_ASSISTANT_CONVERSATION_TARGET || target === WORKBENCH_ASSISTANT_EXECUTION_TARGET
    if (target === WORKBENCH_ASSISTANT_EXECUTION_TARGET && !getString(payload, 'executionId')) {
      return { success: false, code: 'bad_request', message: 'Execution id is required.' }
    }

    if (target === WORKBENCH_AGENT_EVOLUTION_CHANGE_TARGET) {
      const changeId = getString(payload, 'changeId')
      if (!changeId || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(changeId) || !options.navigate) {
        return {
          success: false,
          code: 'bad_request',
          message: 'A valid evolution change and host navigation are required.'
        }
      }
      await options.navigate(['/agent-evolution', 'evaluation'], { queryParams: { changeId } })
      return { success: true }
    }

    if (target === WORKBENCH_AGENT_EVOLUTION_TARGET) {
      const targetId = getString(payload, 'targetId')
      if (!targetId || !/^[a-zA-Z0-9_.:-]{1,200}$/.test(targetId) || !options.navigate) {
        return {
          success: false,
          code: 'bad_request',
          message: 'A valid evolution target and host navigation are required.'
        }
      }
      await options.navigate(['/agent-evolution', 'targets', targetId])
      return { success: true }
    }

    if (
      target !== WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET &&
      !conversationTarget &&
      target !== WORKBENCH_ASSISTANT_PROJECT_TARGET &&
      target !== WORKBENCH_EXTENSION_VIEW_TARGET
    ) {
      return {
        success: false,
        code: 'unsupported_target',
        message: `Navigation target '${target}' is not supported.`
      }
    }

    const resourceId = conversationTarget
      ? getString(payload, 'conversationId')
      : target === WORKBENCH_ASSISTANT_PROJECT_TARGET
        ? getString(payload, 'projectId')
        : target === WORKBENCH_EXTENSION_VIEW_TARGET
          ? getString(payload, 'viewKey')
          : getString(payload, 'knowledgebaseId')
    if (!resourceId) {
      return {
        success: false,
        code: 'bad_request',
        message: conversationTarget
          ? 'Conversation id is required.'
          : target === WORKBENCH_ASSISTANT_PROJECT_TARGET
            ? 'Project id is required.'
            : target === WORKBENCH_EXTENSION_VIEW_TARGET
              ? 'Workbench view key is required.'
              : 'Knowledgebase id is required.'
      }
    }

    if (target === WORKBENCH_EXTENSION_VIEW_TARGET) {
      if (!options.openWorkbenchView) {
        return {
          success: false,
          code: 'unsupported',
          message: 'Workbench view opening is not available in this host.'
        }
      }

      const selectionId = getString(payload, 'selectionId')
      const parameters = getScalarParameters(payload, 'parameters')
      const request = {
        viewKey: resourceId,
        ...(selectionId ? { selectionId } : {}),
        ...(parameters ? { parameters } : {})
      }
      // Project task navigation carries the server-resolved Assistant and Project
      // alongside the View. Preserve those identities for a project host so it can
      // perform the normal Workbench entry authorization before routing. Existing
      // Assistant hosts keep the one-argument callback for compatibility.
      const assistantId = getString(payload, 'xpertId')
      const projectId = getString(payload, 'projectId')
      const opened =
        assistantId || projectId
          ? await options.openWorkbenchView(request, {
              ...(assistantId ? { assistantId } : {}),
              ...(projectId ? { projectId } : {})
            })
          : await options.openWorkbenchView(request)
      if (opened === false) return { success: false, code: 'navigation_cancelled' }

      return {
        success: true,
        status: 'opened',
        target,
        viewKey: resourceId,
        ...(selectionId ? { selectionId } : {}),
        ...(parameters ? { parameters } : {})
      }
    }

    if (conversationTarget) {
      if (!options.openAssistantConversation) {
        return {
          success: false,
          code: 'unsupported',
          message: 'Assistant conversation opening is not available in this host.'
        }
      }

      const messageId = getString(payload, 'messageId')
      const preserveView = getBoolean(payload, 'preserveView') === true
      const threadId = getString(payload, 'threadId')
      const executionId = getString(payload, 'executionId')
      const xpertId = getString(payload, 'xpertId')
      const projectId = getString(payload, 'projectId')
      const viewKey = getString(payload, 'viewKey')
      const selectionId = getString(payload, 'selectionId')
      const parameters = getScalarParameters(payload, 'parameters')
      const request: WorkbenchAssistantConversationOpenRequest = {
        conversationId: resourceId,
        ...(messageId ? { messageId } : {}),
        ...(preserveView ? { preserveView } : {}),
        ...(threadId ? { threadId } : {}),
        ...(executionId ? { executionId } : {}),
        ...(xpertId ? { xpertId } : {}),
        ...(projectId ? { projectId } : {})
      }
      const opened = viewKey
        ? await options.openAssistantConversation(request, {
            viewKey,
            ...(selectionId ? { selectionId } : {}),
            ...(parameters ? { parameters } : {})
          })
        : await options.openAssistantConversation(request)
      const canonicalConversationId = getString(opened, 'conversationId') ?? resourceId
      const canonicalThreadId = getString(opened, 'threadId') ?? threadId
      const canonicalXpertId = getString(opened, 'xpertId') ?? xpertId
      const canonicalProjectId = getString(opened, 'projectId') ?? projectId
      const isExternalAssistant = getBoolean(opened, 'isExternalAssistant')

      return {
        success: true,
        status: 'opened',
        target,
        conversationId: canonicalConversationId,
        ...(canonicalThreadId ? { threadId: canonicalThreadId } : {}),
        ...(executionId ? { executionId } : {}),
        ...(canonicalXpertId ? { xpertId: canonicalXpertId } : {}),
        ...(canonicalProjectId ? { projectId: canonicalProjectId } : {}),
        ...(isExternalAssistant !== null ? { isExternalAssistant } : {})
      }
    }

    if (target === WORKBENCH_ASSISTANT_PROJECT_TARGET) {
      if (!options.openAssistantProject) {
        return {
          success: false,
          code: 'unsupported',
          message: 'Assistant Project opening is not available in this host.'
        }
      }
      const viewKey = getString(payload, 'viewKey')
      const selectionId = getString(payload, 'selectionId')
      const parameters = getScalarParameters(payload, 'parameters')
      const view = viewKey
        ? { viewKey, ...(selectionId ? { selectionId } : {}), ...(parameters ? { parameters } : {}) }
        : undefined
      const assistantId = getString(payload, 'xpertId')
      const request = { projectId: resourceId, ...(view ? { view } : {}) }
      const opened = assistantId
        ? await options.openAssistantProject(request, { assistantId })
        : await options.openAssistantProject(request)
      if (opened === false)
        return { success: false, code: 'navigation_cancelled', message: 'Project navigation was cancelled.' }
      return {
        success: true,
        status: 'opened',
        target,
        projectId: resourceId
      }
    }

    if (!options.navigate) {
      return {
        success: false,
        code: 'unsupported',
        message: 'Workbench navigation is not available in this host.'
      }
    }

    const documentId = getString(payload, 'documentId')
    const parentId = getString(payload, 'parentId')
    const chunkId = getString(payload, 'chunkId')
    const page = getPositiveInteger(payload, 'page')
    const sourceBlockIds = getStringArray(payload, 'sourceBlockIds')
    const evidenceText = getString(payload, 'evidenceText')
    const queryParams: Record<string, string> = {}
    if (parentId) queryParams['parentId'] = parentId
    if (chunkId) queryParams['chunkId'] = chunkId
    if (page) {
      queryParams['view'] = 'analysis'
      queryParams['page'] = String(page)
    } else if (chunkId) {
      queryParams['view'] = 'chunks'
    }
    if (sourceBlockIds?.[0]) queryParams['block'] = sourceBlockIds[0]
    const navigationState = evidenceText
      ? {
          knowledgeEvidence: {
            text: evidenceText.slice(0, 4000),
            ...(chunkId ? { chunkId } : {}),
            ...(page ? { page } : {}),
            ...(sourceBlockIds?.length ? { sourceBlockIds } : {})
          }
        }
      : undefined
    await options.navigate(
      ['/xpert/knowledges', resourceId, 'documents', ...(documentId ? [documentId] : [])],
      Object.keys(queryParams).length || navigationState
        ? {
            ...(Object.keys(queryParams).length ? { queryParams } : {}),
            ...(navigationState ? { state: navigationState } : {})
          }
        : undefined
    )

    return {
      success: true,
      status: 'opened',
      target,
      knowledgebaseId: resourceId,
      ...(documentId ? { documentId } : {}),
      ...(parentId ? { parentId } : {}),
      ...(chunkId ? { chunkId } : {}),
      ...(page ? { page } : {}),
      ...(sourceBlockIds?.length ? { sourceBlockIds } : {})
    }
  }
  return registry.register(WORKBENCH_NAVIGATION_OPEN_COMMAND, handle, options.active)
}

function getScalarParameters(
  payload: unknown,
  key: string
): Record<string, XpertViewScalar | XpertViewScalar[]> | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const parameters: Record<string, XpertViewScalar | XpertViewScalar[]> = {}
  for (const [parameterKey, item] of Object.entries(value)) {
    if (isScalar(item)) parameters[parameterKey] = item
    else if (Array.isArray(item) && item.every(isScalar)) parameters[parameterKey] = item
  }
  return Object.keys(parameters).length ? parameters : undefined
}

function getBoolean(payload: unknown, key: string): boolean | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'boolean' ? value : null
}

function isScalar(value: unknown): value is XpertViewScalar {
  return value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
}

function getString(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return undefined
  }

  const value = (payload as Record<string, unknown>)[key]
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function getPositiveInteger(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN
  return Number.isInteger(number) && number > 0 ? number : undefined
}

function getStringArray(payload: unknown, key: string) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return undefined
  const value = (payload as Record<string, unknown>)[key]
  if (!Array.isArray(value)) return undefined
  const items = value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, 20)
  return items.length ? items : undefined
}
