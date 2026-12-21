const { z } = require('zod/v3')

const scoped = { generation: z.number().int().nonnegative() }

// Check the same account at every step, including gaps between reads and writes.
function usageContext(service, ClientError, expected = service.generation) {
  const { profile, credentials } = service
  if (!credentials || !profile?.user?.id) throw new ClientError('Please sign in first.', 401)
  const organizationId = profile.organizationId
  if (!organizationId || !profile.organizations.some((org) => org.id === organizationId))
    throw new ClientError('Select an organization first.', 403)
  function check() {
    if (
      service.generation !== expected ||
      service.profile?.organizationId !== organizationId ||
      service.profile?.user?.id !== profile.user.id ||
      service.credentials?.tenantId !== credentials.tenantId
    )
      throw new ClientError('The session changed. Please retry.', 409)
  }
  check()
  return {
    organizationId,
    userId: profile.user.id,
    tenantId: credentials.tenantId,
    generation: expected,
    async request(path, method = 'GET', body = undefined) {
      check()
      const result = await service.request('/api/' + path, { scope: 'organization', method, body })
      check()
      return result
    }
  }
}
module.exports = { scoped, usageContext }
