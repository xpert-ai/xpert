import { assistantGroups, type AssistantRow } from './assistant-list-model.ts'
import type { SidebarState } from './assistant-list-types'
import type { GroupSummary } from './groups/types'

const timestamp = (date?: string | Date | null) => (date ? new Date(date).getTime() || 0 : 0)

export function assistantSections(rows: AssistantRow[], sidebar: SidebarState) {
  const activityAt = (row: AssistantRow) => timestamp(row.activity?.latestConversationAt ?? row.bot.createdAt)
  return assistantGroups(rows, sidebar).map((section) => ({
    ...section,
    rows: section.rows.sort((a, b) => activityAt(b) - activityAt(a))
  }))
}

export function groupRows(items: GroupSummary[], archived: boolean, query: string) {
  const search = query.trim().toLocaleLowerCase()
  const matches = items
    .filter(
      (group) =>
        group.purpose === 'group' &&
        group.archived === archived &&
        `${group.title} ${group.lastMessage}`.toLocaleLowerCase().includes(search)
    )
    .sort((a, b) => timestamp(b.updatedAt) - timestamp(a.updatedAt))
  return {
    pinned: matches.filter((group) => group.pinned && !archived),
    recent: matches.filter((group) => !group.pinned || archived)
  }
}
