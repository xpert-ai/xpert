const { z } = require('zod/v3')
const { readPlan } = require('./plan-cache.cjs')
const { localizedText } = require('./i18n/index.mjs')
const { usageContext, scoped } = require('./usage-context.cjs')

const id = z.string().uuid()
const name = z.string().trim().min(1).max(512)
const provider = name.refine((s) => s !== '.' && s !== '..' && !/[\\/]/.test(s))
const target = z.object({ model: name, modelType: name }).strict()
const scalar = z.union([z.string(), z.boolean(), z.number().finite()])
const fieldKey = z
  .string()
  .min(1)
  .refine((k) => !['constructor', 'prototype', '__proto__'].includes(k))
const credentials = z.record(fieldKey, scalar)
const reference = { ...scoped, id }
const editor = { ...scoped, provider, credentials, validationTarget: target.optional() }
const revision = z.string().regex(/^\d+\.\d+$/)
const edit = {
  ...reference,
  provider,
  revision,
  changes: z.record(fieldKey, scalar.nullable()).optional(),
  validationTarget: target.optional()
}
const check = z.union([z.object(editor).strict(), z.object(edit).strict()])
const connectionName = z.string().trim().min(1).max(100)
const save = z.union([z.object({ ...editor, connectionName }).strict(), z.object({ ...edit, connectionName }).strict()])
const selection = z.object(reference).strict()
const validationPath = (p) => 'ai-model/provider/' + encodeURIComponent(p) + '/credential-validation'
const listQuery = 'copilot?data=' + encodeURIComponent(JSON.stringify({ where: { visibility: 'private' } }))
const showOn = z.array(z.object({ variable: name, value: scalar })).nullish()
const schemaField = z.object({
  variable: name,
  type: name,
  required: z.boolean().nullish(),
  default: scalar.nullish(),
  max_length: z.number().positive().nullish(),
  show_on: showOn
})

function fields(schema, label) {
  return (schema?.credential_form_schemas ?? []).map((raw) => {
    const field = schemaField.parse(raw)
    if (
      /(?:^key$|api[_-]?key|access[_-]?key|secret|(?:^|[_-])token$|password|credential|authorization)/i.test(
        field.variable
      )
    )
      field.type = 'secret-input'
    if (field.type === 'secret-input') delete field.default
    return {
      ...field,
      label: label(raw.label) || field.variable,
      placeholder: label(raw.placeholder),
      options: (raw.options ?? []).map((option) => ({
        value: scalar.parse(option.value),
        label: label(option.label) || String(option.value),
        show_on: showOn.parse(option.show_on)
      }))
    }
  })
}
function installed(raw, locale) {
  const label = (value) => localizedText(value, locale) || ''
  return raw
    .filter((p) => !p.not_implemented && provider.safeParse(p.provider).success)
    .map((p) => ({
      provider: p.provider,
      label: label(p.label) || p.provider,
      modelScoped: require('@xpert-ai/contracts').usesModelScopedCredentials(p),
      modelTypes: z.array(name).parse(p.supported_model_types ?? []),
      fields: fields(p.provider_credential_schema, label),
      modelFields: fields(p.model_credential_schema, label),
      custom: p.configurate_methods?.includes('customizable-model') === true
    }))
}
async function mine(ctx) {
  const result = await ctx.request(listQuery)
  return result.items
    .filter(
      (c) =>
        c.visibility === 'private' &&
        c.createdById === ctx.userId &&
        c.organizationId === ctx.organizationId &&
        (!c.tenantId || c.tenantId === ctx.tenantId) &&
        c.modelProvider?.id &&
        (!c.modelProvider.copilotId || c.modelProvider.copilotId === c.id)
    )
    .map((c) => ({
      id: id.parse(c.id),
      name: name.parse(c.name),
      providerId: id.parse(c.modelProvider.id),
      provider: provider.parse(c.modelProvider.providerName),
      enabled: c.enabled === true,
      valid: c.modelProvider.isValid !== false
    }))
}
// Project only the caller's plan entitlements. Never fetch provider settings
// or expose provider IDs, grants or credentials through this read-only catalog.
function planDirectory(catalog, locale) {
  const {
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessUnavailableReasonEnum,
    modelIdentityKey
  } = require('@xpert-ai/contracts')
  const reason = z.nativeEnum(ModelAccessUnavailableReasonEnum)
  const groups = new Map()
  for (const item of catalog.items) {
    if (
      item.channel !== ModelAccessChannelEnum.Xpert ||
      item.ownershipScope !== ModelAccessOwnershipScopeEnum.Tenant ||
      item.planIncluded !== true
    )
      continue
    const key = JSON.stringify([provider.parse(item.provider), name.parse(item.copilotId)])
    if (!groups.has(key)) {
      const label = localizedText(item.providerLabel, locale) || item.provider
      groups.set(key, {
        provider: item.provider,
        label,
        name: item.copilotName?.trim() || label,
        models: new Map()
      })
    }
    const models = groups.get(key).models
    const model = target.parse({ model: item.model, modelType: item.modelType })
    const identity = modelIdentityKey(model)
    if (models.has(identity)) continue
    const unavailable = reason.safeParse(item.unavailableReason)
    models.set(identity, {
      ...model,
      label: localizedText(item.modelLabel, locale) || model.model,
      available: item.allowed === true && !item.unavailableReason,
      unavailableReason: unavailable.success ? unavailable.data : null
    })
  }
  return Array.from(groups.values(), ({ models, ...group }) => ({ ...group, models: [...models.values()] }))
}

function modelList(catalog, locale) {
  const { modelIdentityKey, isProviderModelEnabled, isConfiguredModelAvailable } = require('@xpert-ai/contracts')
  const entries = new Map()
  const options = { modelDiscovery: catalog.modelDiscovery, enabledModels: catalog.enabledModels ?? undefined }
  function append(item, custom) {
    const model = target.parse(
      custom ? { model: item.modelName, modelType: item.modelType } : { model: item.model, modelType: item.model_type }
    )
    const key = modelIdentityKey(model)
    if (item.isValid === false || item.deprecated || !isConfiguredModelAvailable({ options }, custom ? item : null)) {
      entries.delete(key)
      return
    }
    entries.set(key, {
      ...model,
      label: localizedText(item.label, locale) || model.model,
      enabled: isProviderModelEnabled({ options }, model)
    })
  }
  for (const m of catalog.builtin) append(m, false)
  for (const m of catalog.custom) append(m, true)
  return { models: [...entries.values()], discoverySupported: catalog.discoverySupported === true }
}

function createConnectionMethods(ClientError) {
  const context = (service, input) => usageContext(service, ClientError, input.generation)
  const forbidden = () => new ClientError('This account does not have access.', 403)
  // Resolve both IDs from the current private list, even for organization administrators.
  async function owned(ctx, id) {
    const connection = (await mine(ctx)).find((c) => c.id === id)
    if (!connection) throw forbidden()
    return { ...connection, path: 'copilot-provider/' + connection.providerId }
  }
  async function getProvider(ctx, key) {
    const found = (await ctx.request('copilot/providers')).find((p) => p.provider === key && !p.not_implemented)
    if (!found) throw forbidden()
    return found
  }
  async function settingsPath(ctx, data) {
    const current = await owned(ctx, data.id)
    if (current.provider !== data.provider) throw forbidden()
    return current.path + '/connection-settings'
  }
  function delta({ revision, changes, validationTarget }) {
    return { revision, ...(changes && { changes }), ...(validationTarget && { validationTarget }) }
  }
  return {
    ...require('./default-models.cjs').createDefaultModelMethods(ClientError),
    async planConnections(input) {
      const ctx = usageContext(this, ClientError)
      const options = z.object({ refresh: z.boolean() }).strict().optional().parse(input)
      return readPlan(this, ctx, options?.refresh, planDirectory)
    },
    async personalConnections() {
      const ctx = usageContext(this, ClientError)
      const [providers, connections] = await Promise.all([ctx.request('copilot/providers'), mine(ctx)])
      return {
        generation: ctx.generation,
        providers: installed(providers, this.config.locale),
        connections: connections.map(({ providerId, ...entry }) => entry)
      }
    },
    async connectionSettings(input) {
      const data = z
        .object({ ...reference, provider })
        .strict()
        .parse(input)
      const ctx = context(this, data)
      const path = await settingsPath(ctx, data)
      const [response, schema] = await Promise.all([ctx.request(path), getProvider(ctx, data.provider)])
      const metadata = fields(schema.provider_credential_schema, () => '')
      const secrets = new Set(metadata.filter((f) => f.type === 'secret-input').map((f) => f.variable))
      const visible = new Set(metadata.map((f) => f.variable).filter((key) => !secrets.has(key)))
      // Never pass an arbitrary server object (including values of write-only fields) into the renderer.
      const result = z
        .object({
          revision,
          connectionName: name,
          values: credentials,
          configuredSecrets: z.array(fieldKey),
          endpointFields: z.array(fieldKey)
        })
        .parse(response)
      return {
        revision: result.revision,
        connectionName: result.connectionName,
        values: Object.fromEntries(Object.entries(result.values).filter(([key]) => visible.has(key))),
        configuredSecrets: result.configuredSecrets.filter((key) => secrets.has(key)),
        endpointFields: result.endpointFields.filter((key) => visible.has(key))
      }
    },
    async connectionValidation(input) {
      const data = z
        .object({ ...scoped, provider })
        .strict()
        .parse(input)
      const result = await context(this, data).request(validationPath(data.provider))
      return z
        .object({
          method: z.enum(['provider', 'discovery', 'model']),
          modelTypes: z.array(name).optional(),
          models: z.array(target).optional()
        })
        .parse(result)
    },
    async checkConnection(input) {
      const data = check.parse(input)
      const ctx = context(this, data)
      if ('id' in data) {
        const path = await settingsPath(ctx, data)
        const result = await ctx.request(path + '/test', 'POST', delta(data))
        return result?.verified === true
      }
      await getProvider(ctx, data.provider)
      const body = require('@xpert-ai/contracts').providerCredentialCheckSchema.parse({
        credentials: data.credentials,
        validationTarget: data.validationTarget
      })
      const result = await ctx.request(validationPath(data.provider), 'POST', body)
      z.enum(['provider', 'discovery', 'model']).parse(result.method)
      return true
    },
    async saveConnection(input) {
      const data = save.parse(input)
      const ctx = context(this, data)
      if ('id' in data) {
        const path = await settingsPath(ctx, data)
        const result = await ctx.request(path, 'PATCH', { ...delta(data), connectionName: data.connectionName })
        z.literal(true).parse(result?.updated)
        return { id: data.id }
      }
      const schema = await getProvider(ctx, data.provider)
      const { usesModelScopedCredentials, providerCredentialCheckSchema } = require('@xpert-ai/contracts')
      const auth = usesModelScopedCredentials(schema)
        ? {}
        : providerCredentialCheckSchema.parse({
            credentials: data.credentials,
            validationTarget: data.validationTarget
          })
      const result = await ctx.request('copilot-provider', 'POST', {
        providerName: data.provider,
        connectionName: data.connectionName,
        ...auth,
        visibility: 'private'
      })
      return { id: id.safeParse(result?.copilotId).success ? result.copilotId : null }
    },
    async enableConnection(input) {
      const data = z
        .object({ ...reference, enabled: z.boolean() })
        .strict()
        .parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      await ctx.request('copilot/' + current.id, 'PUT', { enabled: data.enabled })
    },
    async deleteConnection(input) {
      const data = selection.parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      if (current.enabled) throw new ClientError('Disable the connection before deleting it.', 409)
      await ctx.request('copilot/' + current.id, 'DELETE')
    },
    async connectionModels(input) {
      const data = selection.parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      return modelList(await ctx.request(current.path + '/model'), this.config.locale)
    },
    async enableConnectionModels(input) {
      const data = z
        .object({ ...reference, models: z.array(target) })
        .strict()
        .parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      const body = require('@xpert-ai/contracts').enabledModelsSchema.parse({ models: data.models })
      await ctx.request(current.path + '/enabled-models', 'PUT', body)
    },
    async discoverConnectionModels(input) {
      const data = selection.parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      const { models } = await ctx.request(current.path + '/model-discovery')
      const { modelConfigurationSchema } = require('@xpert-ai/contracts')
      return models
        .filter((m) => m.available && !m.configured)
        .map((m) => ({
          model: name.parse(m.model),
          modelType: m.modelType ? name.parse(m.modelType) : null,
          label: localizedText(m.label, this.config.locale) || m.model,
          configuration: modelConfigurationSchema.safeParse(m.configuration).data
        }))
    },
    async importConnectionModels(input) {
      const data = z
        .object({ ...reference, models: z.array(target.extend({ configuration: z.unknown().optional() })).min(1) })
        .strict()
        .parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      const { modelImportSchema, defaultModelConfiguration } = require('@xpert-ai/contracts')
      const body = modelImportSchema.parse({
        models: data.models.map(({ model, modelType, configuration }) => ({
          model,
          configuration: configuration?.modelType === modelType ? configuration : defaultModelConfiguration(modelType)
        }))
      })
      return z
        .object({ added: z.number(), skipped: z.number() })
        .parse(await ctx.request(current.path + '/model-discovery', 'POST', body))
    },
    async addConnectionModel(input) {
      const data = z
        .object({ ...reference, model: name, modelType: name, credentials })
        .strict()
        .parse(input)
      const ctx = context(this, data)
      const current = await owned(ctx, data.id)
      const schema = await getProvider(ctx, current.provider)
      if (
        !schema.configurate_methods?.includes('customizable-model') ||
        !schema.supported_model_types.includes(data.modelType)
      )
        throw forbidden()
      await ctx.request(current.path + '/model', 'POST', {
        providerName: current.provider,
        modelName: data.model,
        modelType: data.modelType,
        modelProperties: data.credentials
      })
    }
  }
}
module.exports = { createConnectionMethods }
