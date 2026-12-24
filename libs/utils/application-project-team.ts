/** Local UI state shared by the Workbench hosts. Only Assistant ids go into the create request. */
export interface ApplicationProjectTeam {
  assistants: { id: string; name: string; requires?: string[] }[]
  roles?: { key: string; title: string; xpertIds: string[] }[]
}

export function projectTeam(team: ApplicationProjectTeam, entry: string, selected?: string[]) {
  const candidates = new Map(team.assistants.map((item) => [item.id, item]))
  const roots = new Set(selected ?? candidates.keys())
  roots.add(entry)
  const required = new Set([entry])
  const included = new Set(roots)
  // Set iteration visits newly discovered dependencies once, even for cycles.
  for (const id of included) {
    for (const other of candidates.get(id)?.requires ?? []) {
      if (other === id || !candidates.has(other)) continue
      required.add(other)
      included.add(other)
    }
  }
  const assistants = team.assistants.map((item) => ({
    ...item,
    checked: included.has(item.id),
    locked: required.has(item.id)
  }))
  const roles = (team.roles ?? []).map((role) => {
    const ids = role.xpertIds.filter((id) => candidates.has(id))
    const count = ids.filter((id) => included.has(id)).length
    return {
      ...role,
      ids,
      checked: count > 0 && count === ids.length,
      mixed: count > 0 && count < ids.length,
      disabled: ids.every((id) => required.has(id))
    }
  })
  return {
    assistants,
    roles,
    ids: assistants.filter((item) => item.checked).map((item) => item.id),
    change(ids: string[], checked: boolean) {
      const next = new Set(roots)
      for (const id of ids) {
        if (id === entry || !candidates.has(id)) continue
        if (checked) next.add(id)
        else next.delete(id)
      }
      return [...next]
    }
  }
}
