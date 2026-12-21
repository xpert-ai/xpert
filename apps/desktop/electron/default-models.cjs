const { createHash } = require('node:crypto')
const { z } = require('zod/v3')
const { localizedText } = require('./i18n/index.mjs')
const { scoped, usageContext } = require('./usage-context.cjs')

const {
  DEFAULT_MODEL_DEFINITIONS,
  defaultModelDefinition,
  defaultModelRoleSchema: role
} = require('@xpert-ai/contracts')
const requestOptions = z.object({ ...scoped, role }).strict()
const change = z.union([
  z.object({ role, mode: z.literal('fixed'), id: z.string().min(1) }).strict(),
  z.object({ role, mode: z.enum(['inherit', 'disabled']) }).strict()
])
const changes = z
  .object({
    ...scoped,
    defaults: z
      .array(change)
      .min(1)
      .max(DEFAULT_MODEL_DEFINITIONS.length)
      .refine((rows) => new Set(rows.map((item) => item.role)).size === rows.length)
  })
  .strict()
const path = 'copilot/role-defaults'
const key = ({ copilotId, modelType, model }) =>
  createHash('sha256')
    .update(JSON.stringify([copilotId, modelType, model]))
    .digest('hex')

async function directory(ctx, locale, modelType) {
  const catalog = await ctx.request('copilot/management-models?type=' + encodeURIComponent(modelType))
  const choices = new Map()
  for (const connection of catalog) {
    if (
      !connection.enabled ||
      connection.deletedAt ||
      connection.modelProvider?.isValid === false ||
      connection.tenantId !== ctx.tenantId ||
      !(
        (connection.visibility === 'tenant' && !connection.organizationId) ||
        (connection.visibility === 'organization' && connection.organizationId === ctx.organizationId)
      )
    )
      continue
    const provider = connection.providerWithModels
    if (!provider?.provider || !connection.id) continue
    for (const item of provider.models ?? []) {
      if (item.model_type !== modelType || !item.model || item.enabled === false) continue
      const binding = { copilotId: connection.id, model: item.model, modelType }
      const id = key(binding)
      choices.set(id, {
        binding,
        option: {
          id,
          model: item.model,
          label: localizedText(item.label, locale) || item.model,
          provider: { id: provider.provider, label: localizedText(provider.label, locale) || provider.provider },
          connectionName: connection.name || provider.provider
        }
      })
    }
  }
  return choices
}

function createDefaultModelMethods(ClientError) {
  return {
    async canManageOrganizationModels() {
      const ctx = usageContext(this, ClientError)
      try {
        const access = await ctx.request(path + '/access')
        return access?.canManage === true
      } catch (error) {
        if (error.status === 403) return false
        throw error
      }
    },
    async organizationModels() {
      const ctx = usageContext(this, ClientError)
      // Recheck authorization on expansion before loading any management data.
      const settings = await ctx.request(path)
      const impact = await ctx.request(path + '/impact')
      const defaults = DEFAULT_MODEL_DEFINITIONS.map(({ role, modelType }) => {
        const safeId = (ref) => (ref?.modelType === modelType ? key(ref) : undefined)
        const row = settings.find((item) => item.role === role)
        const counts = z
          .object({ assistants: z.number().int().nonnegative(), agents: z.number().int().nonnegative() })
          .safeParse(impact.find((item) => item.role === role))
        if (!row || !['fixed', 'inherit', 'disabled', 'legacy'].includes(row.mode))
          throw new ClientError('The operation failed. Please retry.', 502)
        return {
          role,
          modelType,
          mode: row.mode,
          unavailable: Boolean(row.binding && !row.available),
          inheritedUnavailable: Boolean(row.inheritedBinding && !row.inheritedAvailable),
          ...(counts.success && { followers: counts.data }),
          id: (row.available && safeId(row.binding)) || undefined,
          inheritedId: (row.inheritedAvailable && safeId(row.inheritedBinding)) || undefined
        }
      })
      return { generation: ctx.generation, defaults }
    },
    async organizationModelOptions(input) {
      const { generation, role } = requestOptions.parse(input)
      const ctx = usageContext(this, ClientError, generation)
      const choices = await directory(ctx, this.config.locale, defaultModelDefinition(role).modelType)
      return Array.from(choices.values(), (item) => item.option)
    },
    async saveOrganizationModels(input) {
      const data = changes.parse(input)
      const ctx = usageContext(this, ClientError, data.generation)
      // Authorize by the same management endpoint and resolve opaque choices against a fresh scoped catalog.
      const settings = await ctx.request(path)
      const catalogs = new Map()
      for (const item of data.defaults) {
        if (item.mode !== 'fixed') continue
        const { modelType } = defaultModelDefinition(item.role)
        if (!catalogs.has(modelType)) catalogs.set(modelType, await directory(ctx, this.config.locale, modelType))
      }
      const defaults = data.defaults.map((item) => {
        if (item.mode !== 'fixed') return item
        const selected = catalogs.get(defaultModelDefinition(item.role).modelType).get(item.id)
        const binding = selected && { ...selected.binding }
        if (!binding) throw new ClientError('The selected model is unavailable.', 409)
        const previous = settings.find((row) => row.role === item.role)?.binding
        if (previous && key(previous) === item.id && previous.options) binding.options = previous.options
        return { role: item.role, mode: item.mode, binding }
      })
      await ctx.request(path, 'PUT', { defaults })
    }
  }
}
module.exports = { createDefaultModelMethods }
