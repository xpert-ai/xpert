// Organization-scoped remote Views. The Desktop host keeps credentials here and
// exposes only the declared catalog manifests to the renderer iframe.
const { randomUUID } = require('node:crypto')
const { createEntry } = require('./profile-entry.cjs')

const enc = encodeURIComponent
const catalogSlots = new Set([
  'organization.explore-catalog',
  'organization.explore-all',
  'organization.explore-connectors',
  'organization.explore-skills',
  'organization.explore-templates'
])
const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256
const object = (value) => value && typeof value === 'object' && !Array.isArray(value)

function reject(ClientError) {
  throw new ClientError('This organization view operation is not available.', 403)
}

function queryString(query, parametersOnly = false, ClientError) {
  const search = new URLSearchParams()
  if (!object(query)) return search
  const keys = parametersOnly
    ? ['search', 'parameters']
    : ['page', 'pageSize', 'cursor', 'search', 'sortBy', 'sortDirection', 'selectionId', 'parameters', 'filters']
  for (const key of keys) {
    const value = query[key]
    if (value === undefined || value === null) continue
    if (key === 'parameters' || key === 'filters') search.set(key, JSON.stringify(value))
    else if (typeof value === 'string' || typeof value === 'number') search.set(key, String(value))
    else reject(ClientError)
  }
  if (search.toString().length > 20000) reject(ClientError)
  return search
}

function createOrganizationViewMethods(ClientError) {
  const sessions = new WeakMap()
  const ensureOrganization = (service, organizationId) => {
    if (!identifier(organizationId) || service.profile?.organizationId !== organizationId) reject(ClientError)
    if (!service.profile?.user?.id) reject(ClientError)
    return JSON.stringify([service.profile.user.tenantId, service.profile.user.id, organizationId])
  }
  const entries = (service) => {
    if (!sessions.has(service)) sessions.set(service, new Map())
    return sessions.get(service)
  }
  const listViews = async (service, organizationId, slot) => {
    ensureOrganization(service, organizationId)
    if (!catalogSlots.has(slot)) reject(ClientError)
    const result = await service.request(
      `/api/view-hosts/organization/${enc(organizationId)}/slots/${enc(slot)}/views`,
      { scope: 'organization' }
    )
    if (!Array.isArray(result)) throw new ClientError('Invalid service response. Check the API URL.', 502)
    return result.filter(
      (view) =>
        identifier(view?.key) &&
        view.hostType === 'organization' &&
        view.slot === slot &&
        view.visible !== false &&
        object(view.view)
    )
  }
  return {
    async openOrganizationView({ organizationId, slot, viewKey } = {}) {
      const generation = this.generation
      const identity = ensureOrganization(this, organizationId)
      if (!catalogSlots.has(slot) || !identifier(viewKey)) reject(ClientError)
      const manifest = (await listViews(this, organizationId, slot)).find((view) => view.key === viewKey)
      if (!manifest || manifest.view?.type !== 'remote_component' || manifest.view.protocolVersion !== 1)
        reject(ClientError)
      const base = `/api/view-hosts/organization/${enc(organizationId)}/views/${enc(viewKey)}`
      const viewSessions = entries(this)
      for (const [id, session] of viewSessions) {
        if (!session.valid()) {
          session.revoke?.()
          viewSessions.delete(id)
        }
      }
      if (viewSessions.size >= 32) reject(ClientError)
      const sessionId = randomUUID()
      const session = { organizationId, slot, generation, identity, manifest }
      session.valid = () =>
        viewSessions.get(sessionId) === session &&
        this.generation === generation &&
        JSON.stringify([this.profile?.user?.tenantId, this.profile?.user?.id, this.profile?.organizationId]) ===
          identity
      viewSessions.set(sessionId, session)
      try {
        const html = await this.request(`${base}/remote-component/entry`, {
          scope: 'organization',
          responseType: 'text'
        })
        if (!session.valid() || typeof html !== 'string' || html.length > 15 * 1024 * 1024) reject(ClientError)
        const entry = await createEntry(html, session.valid)
        session.revoke = entry.revoke
        session.entryUrl = entry.url
        session.base = base
        if (!session.valid()) reject(ClientError)
        return { sessionId, entryUrl: session.entryUrl, manifest }
      } catch (error) {
        session.revoke?.()
        viewSessions.delete(sessionId)
        throw error
      }
    },
    closeOrganizationView(sessionId) {
      const viewSessions = entries(this)
      viewSessions.get(sessionId)?.revoke?.()
      viewSessions.delete(sessionId)
      return { closed: true }
    },
    async organizationViewRequest({
      sessionId,
      operation,
      query,
      actionKey,
      parameterKey,
      targetId,
      input,
      parameters
    } = {}) {
      const viewSessions = entries(this)
      const session = viewSessions.get(sessionId)
      if (!session?.valid()) reject(ClientError)
      const manifest = (await listViews(this, session.organizationId, session.slot)).find(
        (view) => view.key === session.manifest.key
      )
      if (!manifest || viewSessions.get(sessionId) !== session || !session.valid()) reject(ClientError)
      const request = (path, options) => this.request(`${session.base}${path}`, { scope: 'organization', ...options })
      if (operation === 'data') return request(`/data?${queryString(query, false, ClientError)}`)
      if (operation === 'options') {
        if (!manifest.parameters?.some((parameter) => parameter.key === parameterKey && parameter.optionSource))
          reject(ClientError)
        return request(`/parameters/${enc(parameterKey)}/options?${queryString(query, true, ClientError)}`)
      }
      if (operation === 'action') {
        const actions = [...(manifest.actions || []), ...(manifest.view.actions || [])]
        if (!actions.some((action) => action.key === actionKey && (action.transport || 'json') === 'json'))
          reject(ClientError)
        return request(`/actions/${enc(actionKey)}`, { method: 'POST', body: { targetId, input, parameters } })
      }
      reject(ClientError)
    }
  }
}

module.exports = { createOrganizationViewMethods }
