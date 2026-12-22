const { randomUUID } = require('node:crypto')
const { createEntry } = require('./profile-entry.cjs')
const { usageContext } = require('./usage-context.cjs')

const actions = [
  'team',
  'request-expert',
  'expert-sharing',
  'expert-requests',
  'review-expert-request',
  'expert-candidates',
  'save-expert-sharing',
  'cover',
  'detail',
  'initialize',
  'role-sharing',
  'share-users',
  'share-groups',
  'initialize-with-sharing',
  'prepare-connector',
  'bind-connector',
  'discard',
  'settings',
  'model-setup',
  'notifications',
  'save-settings',
  'save-notifications'
]
const detailActions = ['overview', 'update-progress', 'update', 'management', 'reset-preview', 'reset']
const setupActions = ['ensure-plugin', 'progress', 'defer', 'complete']

// Only the host selects the organization, endpoint and view. The frame never receives credentials.
function createApplicationViewMethods(ClientError) {
  const sessions = new WeakMap()
  const reject = () => {
    throw new ClientError('This profile operation is not available.', 403)
  }
  function entries(service) {
    if (!sessions.has(service)) sessions.set(service, new Map())
    return sessions.get(service)
  }
  function context(service, id) {
    const ctx = usageContext(service, ClientError)
    if (!id || id !== ctx.organizationId) reject()
    return ctx
  }
  return {
    async organizationEntry(id) {
      const data = await context(this, id).request('organization-onboarding')
      const allowed =
        data?.organization?.id === id &&
        data.enabled === true &&
        data.canManageApplications === true &&
        !!data.applications
      return {
        allowed,
        show:
          allowed &&
          ['not_started', 'in_progress'].includes(data.applications.status) &&
          !data.personal?.applicationsDeferred
      }
    },
    async openApplicationView({ organizationId, mode } = {}) {
      const ctx = context(this, organizationId)
      if (mode !== 'setup' && mode !== 'discover') reject()
      const key = 'platform.application-management__' + mode
      const path = 'organization/application-views/' + encodeURIComponent(organizationId) + '/' + mode
      const manifest = await ctx.request(path + '/manifest')
      if (
        manifest?.key !== key ||
        manifest.hostType !== 'organization' ||
        manifest.slot !== 'organization.applications' ||
        manifest.view?.type !== 'remote_component' ||
        manifest.view.protocolVersion !== 1
      )
        reject()
      const entry = await ctx.request(path + '/entry')
      if (entry?.key !== key || !entry.html || typeof entry.html !== 'string' || entry.html.length > 15 * 1024 * 1024)
        reject()
      const views = entries(this)
      for (const [id, item] of views) if (!item.valid()) this.closeApplicationView(id)
      if (views.size >= 8) reject()
      const sessionId = randomUUID()
      const valid = () =>
        views.has(sessionId) &&
        this.generation === ctx.generation &&
        this.profile?.organizationId === organizationId &&
        this.profile?.user?.id === ctx.userId &&
        this.credentials?.tenantId === ctx.tenantId
      const session = { valid, path, mode, manifest }
      views.set(sessionId, session)
      try {
        const frame = await createEntry(entry.html, valid)
        session.revoke = frame.revoke
        if (!valid()) reject()
        return { sessionId, entryUrl: frame.url, manifest }
      } catch (error) {
        session.revoke?.()
        views.delete(sessionId)
        throw error
      }
    },
    closeApplicationView(sessionId) {
      const views = entries(this)
      views.get(sessionId)?.revoke?.()
      views.delete(sessionId)
      return { closed: true }
    },
    async applicationViewRequest({ sessionId, operation, actionKey, input } = {}) {
      const session = entries(this).get(sessionId)
      if (!session?.valid()) reject()
      const action = operation === 'action'
      if (action) {
        if (
          !(
            actions.includes(actionKey) || (session.mode === 'setup' ? setupActions : detailActions).includes(actionKey)
          ) ||
          !session.manifest.actions?.some((item) => item.key === actionKey)
        )
          reject()
      } else if (operation !== 'data') reject()
      const result = await this.request('/api/' + session.path + '/' + operation, {
        scope: 'organization',
        ...(action ? { method: 'POST', body: { actionKey, input: input ?? {} }, timeout: 180000 } : {})
      })
      if (!session.valid()) reject()
      return result
    }
  }
}
module.exports = { createApplicationViewMethods }
