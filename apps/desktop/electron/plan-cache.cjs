// Cache only the read-only projection. Model execution always checks current access on the server.
const directories = new WeakMap()
const lifetime = 30_000

function invalidatePlan(service) {
  directories.delete(service)
}

function readPlan(service, ctx, refresh, project) {
  const { apiUrl, locale } = service.config
  const key = JSON.stringify([apiUrl, ctx.generation, ctx.tenantId, ctx.userId, ctx.organizationId, locale])
  const current = directories.get(service)
  if (current?.key === key && (current.pending || (!refresh && current.expires > Date.now()))) {
    return current.result
  }

  const entry = { key, pending: true }
  directories.set(service, entry)
  // Older servers provide only the full catalog. Never fall back on an authorization or network error.
  entry.result = ctx
    .request('model-access/catalog/plan')
    .catch((error) => {
      if (error.status !== 404) throw error
      return ctx.request('model-access/catalog')
    })
    .then((catalog) => {
      const result = project(catalog, locale)
      entry.pending = false
      entry.expires = Date.now() + lifetime
      return result
    })
    .catch((error) => {
      if (directories.get(service) === entry) invalidatePlan(service)
      throw error
    })
  return entry.result
}

module.exports = { readPlan, invalidatePlan }
