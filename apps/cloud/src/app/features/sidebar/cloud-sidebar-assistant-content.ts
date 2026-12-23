import {
  WORKSPACE_FILES_FEATURE,
  type IconDefinition,
  type XpertExtensionViewManifest,
  type IChatConversation
} from '@xpert-ai/contracts'
import { canRenderViewInChatkit, resolveI18nText } from '../chat/bosi/conversation-detail/workspace/fixed-views'

export const ASSISTANT_LIBRARY_VIEW = `${WORKSPACE_FILES_FEATURE}__files`
export const SPACES_VIEW = 'spaces.views__spaces.workspace'
export const ASSISTANT_SETTINGS_VIEW = 'platform.assistant-settings__settings'

export function isLibraryView(key: string | null | undefined) {
  return key === ASSISTANT_LIBRARY_VIEW || key === SPACES_VIEW
}

export type AssistantMenuItem = {
  viewKey: string
  canShare?: boolean
  section?: 'sharing'
  title: string
  icon: IconDefinition | null
  order: number
}

export type AssistantMenuState = {
  loading: boolean
  items: AssistantMenuItem[]
  error: boolean
}

export const EMPTY_ASSISTANT_MENU_STATE: AssistantMenuState = {
  loading: false,
  items: [],
  error: false
}

export type AssistantConversationState = {
  loading: boolean
  loaded: boolean
  items: IChatConversation[]
  total: number
  error: boolean
}

export const EMPTY_ASSISTANT_CONVERSATION_STATE: AssistantConversationState = {
  loading: false,
  loaded: false,
  items: [],
  total: 0,
  error: false
}

function visible(manifest: XpertExtensionViewManifest) {
  return (
    manifest.visible !== false && manifest.workbench?.menu?.enabled !== false && canRenderViewInChatkit(manifest.view)
  )
}

/** Project menus inherit only Settings from the assistant root, never its files or other resources. */
export function assistantMenuItems(
  root: XpertExtensionViewManifest[],
  project: XpertExtensionViewManifest[] | null,
  language: string
): AssistantMenuItem[] {
  const scoped = (project ?? root).filter(visible)
  const library =
    (project && scoped.find((item) => item.key === SPACES_VIEW)) ||
    scoped.find((item) => item.key === ASSISTANT_LIBRARY_VIEW)
  const settings = root.find((item) => item.key === ASSISTANT_SETTINGS_VIEW && visible(item))
  const items = scoped.filter((item) => !isLibraryView(item.key) && item.key !== ASSISTANT_SETTINGS_VIEW)
  if (library) items.push(library)
  if (settings) items.push(settings)
  return items
    .map((manifest) => {
      const menu = manifest.workbench?.menu
      return {
        viewKey: manifest.key,
        ...(manifest === settings &&
        scoped.some(
          (item) =>
            item.key === ASSISTANT_SETTINGS_VIEW &&
            item.source.provider === 'platform.assistant-settings' &&
            !item.source.plugin &&
            item.actions?.some((action) => action.key === 'saveSharing')
        )
          ? { canShare: true }
          : {}),
        title: resolveI18nText(menu?.label ?? manifest.title, manifest.key, language),
        icon: menu?.icon ?? manifest.icon ?? null,
        order: menu?.order ?? manifest.order ?? Number.MAX_SAFE_INTEGER
      }
    })
    .sort((left, right) => left.order - right.order)
}
