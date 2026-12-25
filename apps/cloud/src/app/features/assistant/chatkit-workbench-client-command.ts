import type { ChatKitWorkbenchOptions, ChatKitWorkbenchClientCommandRequest } from '@xpert-ai/chatkit-types'
import { z } from 'zod'
import {
  AGENT_WORKBENCH_SLOT,
  WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND,
  parseResourceCardContent,
  type XpertViewRuntimeScopeInput
} from '@xpert-ai/contracts'
import {
  ACTIVITY_VIEW_KEY,
  ANALYTICS_PROVIDER,
  ANALYTICS_VIEW_KEY,
  type ActivityCenterService
} from '../../@core/services/activity-center.service'
import type { ChatConversationService } from '../../@core/services/chat-conversation.service'
import { firstValueFrom } from 'rxjs'
import type { ViewExtensionApiService } from '../../@core/services/view-extension-api.service'
import type { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import type { createChatkitWorkbenchNavigation } from '../chat/bosi/chatkit-workbench-navigation'

type ChatkitWorkbenchScope = {
  assistantId: string | null
  organizationId?: string | null
  assistantSlug?: string | null
  runtimeScope: XpertViewRuntimeScopeInput
}

/** Bridge embedded views to the same host commands used by platform Workbench views. */
export function createChatkitWorkbenchClientCommandHandler(options: {
  getScope: () => ChatkitWorkbenchScope
  views: Pick<ViewExtensionApiService, 'getSlotViews'>
  commands: Pick<ViewClientCommandRegistry, 'execute'>
  conversations?: Pick<ChatConversationService, 'getMessages'>
  activity?: Pick<ActivityCenterService, 'readPersonal' | 'link'>
  openProject?: ReturnType<typeof createChatkitWorkbenchNavigation>['openProject']
  openView?: ReturnType<typeof createChatkitWorkbenchNavigation>['openView']
  settings?: {
    hostAction?: (
      assistantId: string,
      viewKey: string,
      runtimeScope: XpertViewRuntimeScopeInput,
      payload: unknown,
      active: () => boolean
    ) => Promise<unknown>
    target?: (payload: unknown) => Promise<unknown>
    published: (assistantId: string) => void
    open: (route: string[]) => void
    close?: () => Promise<boolean> | boolean
  }
}): NonNullable<ChatKitWorkbenchOptions['onClientCommand']> {
  return async (
    request: ChatKitWorkbenchClientCommandRequest & {
      resourceCard?: { messageId: string; id: string }
    }
  ) => {
    const scope = options.getScope()
    if (!scope.assistantId || request.hostType !== 'agent' || request.hostId !== scope.assistantId) {
      return { success: false, code: 'stale_context' }
    }

    // Card clicks carry a persisted identity, never authority to invent a navigation target.
    let payload = request.payload
    let viewKey = request.viewKey
    let manifestScope = scope.runtimeScope
    const receipt = request.resourceCard
    if (receipt) {
      if (
        request.commandKey !== 'workbench.navigation.open' ||
        !scope.runtimeScope.conversationId ||
        !options.conversations
      )
        return { success: false, code: 'forbidden' }
      const history = await firstValueFrom(options.conversations.getMessages(scope.runtimeScope.conversationId))
      const message = history.items.find(
        (item) => item.id === receipt.messageId && ['ai', 'assistant'].includes(item.role)
      )
      const card = (Array.isArray(message?.content) ? message.content : [])
        .map(parseResourceCardContent)
        .find((item) => item?.id === receipt.id)
      if (!card) return { success: false, code: 'forbidden' }
      payload = card.data.open
      viewKey = card.data.open.viewKey
      if (card.data.open.target === 'assistant.project') {
        manifestScope = { projectId: card.data.open.projectId }
      }
    }
    // Re-resolve the server manifest; an iframe cannot grant itself host commands.
    const views = await firstValueFrom(
      options.views.getSlotViews('agent', scope.assistantId, AGENT_WORKBENCH_SLOT, {
        runtimeScope: manifestScope
      })
    )
    const current = options.getScope()
    if (
      current.organizationId !== scope.organizationId ||
      current.assistantId !== scope.assistantId ||
      current.runtimeScope.projectId !== scope.runtimeScope.projectId ||
      current.runtimeScope.groupId !== scope.runtimeScope.groupId ||
      current.runtimeScope.conversationId !== scope.runtimeScope.conversationId
    ) {
      return { success: false, code: 'stale_context' }
    }
    const manifest = views.find((view) => view.key === viewKey && view.visible !== false)
    // Only a verified persisted receipt can offer view-configuration guidance.
    if (receipt && !manifest) return { success: false, code: 'view_unavailable' }
    if (
      !manifest ||
      (!request.resourceCard && !manifest.clientCommands?.some((command) => command.key === request.commandKey))
    ) {
      return { success: false, code: 'forbidden' }
    }
    if (request.commandKey === WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND) {
      const target = z.object({ projectId: z.string().uuid() }).strict().safeParse(payload)
      if (!target.success || scope.runtimeScope.groupId || !options.openProject)
        return { success: false, code: 'forbidden' }
      const opened = await options.openProject({ projectId: target.data.projectId, view: { viewKey: manifest.key } })
      return { success: opened !== false }
    }
    if (request.commandKey === 'activity_center_link') {
      const center = views.find(
        (v) =>
          v.visible !== false &&
          v.key === ACTIVITY_VIEW_KEY &&
          v.source.provider === 'platform.activity-center' &&
          !v.source.plugin
      )
      const analytics = views.find(
        (v) =>
          v.visible !== false &&
          v.key === ANALYTICS_VIEW_KEY &&
          v.source.provider === ANALYTICS_PROVIDER &&
          v.source.plugin === '@xpert-ai/plugin-execution-observability'
      )
      if ((manifest !== center && manifest !== analytics) || receipt) return { success: false, code: 'forbidden' }
      if (!options.activity) return { success: false, code: 'unsupported' }
      const assistantId = scope.assistantId
      const destination = manifest === center ? analytics : center
      return options.activity.link(
        manifest === center ? 'activity' : 'analytics',
        assistantId,
        scope.runtimeScope,
        payload,
        () => {
          const active = options.getScope()
          return (
            active.assistantId === scope.assistantId &&
            active.runtimeScope.projectId === scope.runtimeScope.projectId &&
            active.runtimeScope.conversationId === scope.runtimeScope.conversationId
          )
        },
        {
          slug: scope.assistantSlug,
          hasCenter: !!center,
          openView: async (view) => {
            if (!options.openView || destination?.key !== view.viewKey) return false
            return options.openView(view, { assistantId, manifests: [destination] })
          }
        }
      )
    }
    if (request.commandKey === 'activity_center_read') {
      if (
        manifest.key !== ACTIVITY_VIEW_KEY ||
        manifest.source.provider !== 'platform.activity-center' ||
        manifest.source.plugin
      )
        return { success: false, code: 'forbidden' }
      if (!options.activity) return { success: false, code: 'unsupported' }
      const result = await options.activity.readPersonal(scope.assistantId, scope.runtimeScope, payload)
      const active = options.getScope()
      if (
        active.assistantId !== scope.assistantId ||
        active.runtimeScope.projectId !== scope.runtimeScope.projectId ||
        active.runtimeScope.conversationId !== scope.runtimeScope.conversationId
      )
        return { success: false, code: 'stale_context' }
      return result
    }
    if (request.commandKey === 'workbench.host.action') {
      const handle = options.settings?.hostAction
      if (
        !scope.organizationId ||
        scope.runtimeScope.groupId ||
        manifest.key !== 'platform.assistant-settings__settings' ||
        !manifest.actions?.some((action) => action.key === 'hostAction') ||
        manifest.source.provider !== 'platform.assistant-settings' ||
        manifest.source.plugin ||
        request.resourceCard ||
        !handle
      ) {
        return { success: false, code: 'forbidden' }
      }
      const matches = () => {
        const active = options.getScope()
        return (
          active.organizationId === scope.organizationId &&
          active.assistantId === scope.assistantId &&
          active.runtimeScope.projectId === scope.runtimeScope.projectId &&
          !active.runtimeScope.groupId &&
          active.runtimeScope.conversationId === scope.runtimeScope.conversationId
        )
      }
      const result = await handle(scope.assistantId, manifest.key, scope.runtimeScope, payload, matches)
      if (!matches()) return { success: false, code: 'stale_context' }
      return result
    }
    if (request.commandKey === 'assistant_settings_target') {
      if (
        manifest.source.provider !== 'platform.assistant-settings' ||
        scope.runtimeScope.projectId ||
        !options.settings?.target
      )
        return { success: false, code: 'forbidden' }
      return options.settings.target(payload)
    }
    if (
      request.commandKey === 'assistant_settings_published' ||
      request.commandKey === 'assistant_settings_open' ||
      request.commandKey === 'assistant_settings_close'
    ) {
      if (
        manifest.source.provider !== 'platform.assistant-settings' ||
        scope.runtimeScope.projectId ||
        !options.settings
      )
        return { success: false, code: 'forbidden' }
      if (request.commandKey === 'assistant_settings_published') {
        options.settings.published(scope.assistantId)
        return { success: true }
      }
      if (request.commandKey === 'assistant_settings_close') {
        if (!options.settings.close) return { success: false, code: 'unsupported' }
        return { success: await options.settings.close() }
      }
      if (!payload || typeof payload !== 'object' || !('target' in payload)) return { success: false, code: 'invalid' }
      if (payload.target === 'integration') options.settings.open(['/settings/integration/create'])
      else if (
        payload.target === 'orchestration' &&
        'id' in payload &&
        typeof payload.id === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(payload.id)
      )
        options.settings.open(['/chat/assistant-settings', payload.id])
      else return { success: false, code: 'invalid' }
      return { success: true }
    }
    return options.commands.execute(request.commandKey, payload, {
      hostType: 'agent',
      hostId: scope.assistantId,
      viewKey: manifest.key,
      manifest,
      runtimeScope: scope.runtimeScope
    })
  }
}
