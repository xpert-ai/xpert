// A dedicated app workspace may be private for authoring even when installed for the organization.
function scopeFor(workspace, installations) {
  const { system, access } = workspace.settings ?? {}
  switch (system?.kind) {
    case 'plugin-app': {
      const installation = installations.get(workspace.id)
      return installation && installation.installationId === system.applicationInstallationId
        ? installation.installationScope
        : null
    }
    case 'user-default':
      return 'personal'
    case 'org-default':
      return 'organization'
    case 'tenant-default':
      return 'tenant'
  }
  if (access?.visibility === 'organization-shared') return 'organization'
  if (access?.visibility === 'tenant-shared') return 'tenant'
  return null
}

async function discoverWorkspaces(service, { ClientError, list, required, text }) {
  const { organizationId, user } = service.profile
  const generation = service.generation
  function checkContext() {
    if (
      generation !== service.generation ||
      organizationId !== service.profile?.organizationId ||
      user?.id !== service.profile?.user?.id
    )
      throw new ClientError('The session changed. Please retry.', 409)
  }
  const result = await service.request('/api/xpert-workspace/my?purpose=runtime', { scope: 'organization' })
  checkContext()
  const visible = list(result?.items).filter(
    (item) => item.organizationId === organizationId && (item.capabilities?.canRead || item.capabilities?.canRun)
  )

  // Optional metadata must never remove a readable workspace or carry over to a new session.
  async function metadata(path) {
    try {
      return await service.request(path, { scope: 'organization', timeout: 3000 })
    } catch {
      return null
    } finally {
      checkContext()
    }
  }
  const installations = new Map()
  if (visible.some((item) => item.settings?.system?.kind === 'plugin-app')) {
    await Promise.all(
      ['organization', 'personal'].map(async (scope) => {
        const rows = await metadata('/api/plugin-applications/status?installationScope=' + scope)
        if (!Array.isArray(rows)) return
        for (const row of rows) {
          if (row?.installationScope === scope && text(row.workspaceId) && text(row.installationId))
            installations.set(row.workspaceId, row)
        }
      })
    )
  }
  const counts = new Map()
  const options = visible.map((item) => {
    const scope = scopeFor(item, installations)
    const name = text(item.name)
    const key = JSON.stringify([scope, name.trim().normalize().toLowerCase()])
    counts.set(key, (counts.get(key) ?? 0) + 1)
    return {
      key,
      id: required(item.id, 'Workspace ID'),
      name,
      scope,
      canWrite: item.capabilities?.canWrite === true,
      canManage: item.capabilities?.canManage === true
    }
  })

  // Resolve only ambiguous creators, once per user, under the current directory permissions.
  const creators = new Map()
  function creatorName(item) {
    const id = text(item.createdById)
    if (!id) return null
    if (id === user?.id) return text(user.name).trim() || null
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return null
    if (!creators.has(id)) {
      creators.set(
        id,
        metadata('/api/user/' + id + '?data=%7B%7D').then((profile) => {
          if (profile?.id !== id) return null
          return (
            text(profile.fullName).trim() ||
            [text(profile.firstName), text(profile.lastName)].join(' ').trim() ||
            text(profile.name).trim() ||
            text(profile.username).trim() ||
            null
          )
        })
      )
    }
    return creators.get(id)
  }
  return Promise.all(
    options.map(async ({ key, ...option }, index) => {
      if (counts.get(key) === 1) return option
      const item = visible[index]
      const date = Date.parse(text(item.createdAt))
      return {
        ...option,
        disambiguation: {
          creator: await creatorName(item),
          createdAt: Number.isFinite(date) ? new Date(date).toISOString() : null
        }
      }
    })
  )
}

module.exports = { discoverWorkspaces }
