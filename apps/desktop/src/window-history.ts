import type { DesktopLastSession } from './assistant-list-types'
import type { Bot } from './types'
import type { DesktopWorkbenchTarget } from './workbench-entry'

/** Session credentials are resolved again when visiting a position. */
export interface ChatPosition extends DesktopLastSession {
  workspaceId: string
  entryBot?: Bot
  /** Original authorized Workbench entry for delegated conversations. */
  authority?: DesktopWorkbenchTarget
  view?: DesktopWorkbenchTarget
}

export type WindowPosition = ChatPosition | { groupId: string; workspaceId: string }

export interface WindowHistory {
  entries: WindowPosition[]
  index: number
}
export const emptyHistory: WindowHistory = { entries: [], index: -1 }

function address(position: WindowPosition) {
  if ('groupId' in position) return JSON.stringify(['group', position.groupId])
  const view = position.view
  // Request IDs refocus a mounted View and do not create a new place in history.
  return JSON.stringify([
    position.botId,
    position.threadId,
    position.conversation?.assistantId,
    position.conversation?.conversationId,
    position.conversation?.projectId,
    position.authority?.source,
    view?.projectId,
    view?.viewKey,
    view?.selectionId,
    view?.parameters
  ])
}

export function visit(history: WindowHistory, position: WindowPosition, source?: WindowPosition): WindowHistory {
  const entries = history.entries.slice(0, history.index + 1)
  if (source) {
    if (entries.length) entries[entries.length - 1] = source
    else entries.push(source)
  }
  const current = entries.at(-1)
  if (current && address(current) === address(position)) return history
  entries.push(position)
  const bounded = entries.slice(-50)
  return { entries: bounded, index: bounded.length - 1 }
}

export function updatePosition(history: WindowHistory, position: ChatPosition): WindowHistory {
  if (history.index < 0) return visit(history, position)
  const entries = history.entries.slice()
  entries[history.index] = position
  return { entries, index: history.index }
}
