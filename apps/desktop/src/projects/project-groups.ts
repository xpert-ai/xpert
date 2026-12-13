import type { ProjectDirectoryItem } from '@xpert-ai/contracts'

export function projectTypeTitle(project: ProjectDirectoryItem) {
  return project.projectTypeSnapshot?.title.trim() || project.projectTypeKey?.trim() || ''
}

export function projectGroups(items: ProjectDirectoryItem[], search: string) {
  const groups = new Map<string, { key: string; title: string; application: string; items: ProjectDirectoryItem[] }>()
  const query = search.trim().toLocaleLowerCase()
  for (const item of items) {
    if (query && !`${item.name} ${item.description ?? ''}`.toLocaleLowerCase().includes(query)) continue
    const classified = !!(item.applicationKey && item.projectTypeKey)
    const key = classified ? JSON.stringify([item.applicationKey, item.projectTypeKey]) : 'unclassified'
    let group = groups.get(key)
    if (!group) {
      group = {
        key,
        title: classified ? projectTypeTitle(item) : '',
        application: item.projectTypeSnapshot?.applicationTitle || item.applicationKey || '',
        items: []
      }
      groups.set(key, group)
    }
    group.items.push(item)
  }
  return [...groups.values()].sort((a, b) =>
    a.key === 'unclassified' ? 1 : b.key === 'unclassified' ? -1 : a.title.localeCompare(b.title)
  )
}
