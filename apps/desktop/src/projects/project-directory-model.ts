import type { ProjectDirectoryItem } from '@xpert-ai/contracts'

export interface ProjectDirectoryPreferences {
  display: 'grouped' | 'merged'
  sort: 'updated' | 'manual'
  order: string[]
  pinned: string[]
}
export const defaultProjectPreferences: ProjectDirectoryPreferences = {
  display: 'grouped',
  sort: 'updated',
  order: [],
  pinned: []
}

export function sortDirectoryProjects(items: ProjectDirectoryItem[], preferences: ProjectDirectoryPreferences) {
  const ranks = new Map(preferences.order.map((id, index) => [id, index]))
  const updated = (item: ProjectDirectoryItem) => {
    const value = item.updatedAt ? Date.parse(item.updatedAt) : 0
    return Number.isFinite(value) ? value : 0
  }
  return [...items].sort((a, b) => {
    if (preferences.sort === 'manual') {
      const rank = (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity)
      if (rank) return rank
    }
    return updated(b) - updated(a) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  })
}

export function moveDirectoryProject(order: string[], source: string, target: string, after = false) {
  if (source === target || !order.includes(source) || !order.includes(target)) return order
  const next = order.filter((id) => id !== source)
  next.splice(next.indexOf(target) + Number(after), 0, source)
  return next
}
