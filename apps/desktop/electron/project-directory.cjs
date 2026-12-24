const { localizedText } = require('./i18n/index.mjs')
const { z } = require('zod/v3')
const {
  GENERAL_PROJECT_TYPE,
  projectSetupNewPreviewInputSchema,
  projectSetupCreateInputSchema,
  projectSetupPreviewSchema,
  projectSetupCreateResultSchema
} = require('@xpert-ai/contracts')
const projectType = projectSetupNewPreviewInputSchema.shape.projectType
const preferencesSchema = z
  .object({
    display: z.enum(['grouped', 'merged']),
    sort: z.enum(['updated', 'manual']),
    order: z.array(z.string().uuid()).max(10000),
    pinned: z.array(z.string().uuid()).max(10000).default([])
  })
  .strict()
const createSchema = z
  .object({
    organizationId: z.string().uuid(),
    projectType: projectType.optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(4000),
    managementMode: z.enum(['simple', 'advanced'])
  })
  .strict()
const details = createSchema.pick({ description: true, managementMode: true }).shape
const setupPreview = projectSetupNewPreviewInputSchema.extend(details)
const setupCreate = projectSetupCreateInputSchema.extend(details)
const label = z.record(z.string())
const options = z.object({
  declared: z.boolean(),
  installations: z.array(
    z.object({
      scope: z.enum(['personal', 'organization']),
      scenarios: z.array(
        z.object({
          sopKey: z.string().min(1),
          title: label,
          entries: z.array(z.object({ xpertId: z.string().uuid(), title: z.string() })).min(1),
          targets: z
            .array(
              z.object({
                contributionKey: z.string(),
                templateRef: z.string(),
                title: z.union([label, z.string()]),
                version: z.string()
              })
            )
            .min(1)
        })
      )
    })
  )
})
// The host reauthorizes each Project expert before issuing a ChatKit session.
const uuid = (value) => typeof value === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)
function directoryItem(item, locale) {
  return {
    id: item.id,
    name: item.name,
    updatedAt:
      typeof item.updatedAt === 'string' && Number.isFinite(Date.parse(item.updatedAt)) ? item.updatedAt : null,
    description: localizedText(item.description, locale),
    status: typeof item.status === 'string' ? item.status : null,
    applicationKey: typeof item.applicationKey === 'string' ? item.applicationKey : null,
    projectTypeKey: typeof item.projectTypeKey === 'string' ? item.projectTypeKey : null,
    projectTypeSnapshot: item.projectTypeSnapshot
      ? {
          title: localizedText(item.projectTypeSnapshot.title, locale),
          applicationTitle: localizedText(item.projectTypeSnapshot.applicationTitle, locale)
        }
      : null
  }
}
function createProjectDirectoryMethods(ClientError) {
  const creating = new WeakSet()
  function context(service, input) {
    if (
      !service.credentials ||
      !service.profile?.organizationId ||
      input?.organizationId !== service.profile.organizationId
    )
      throw new ClientError('The organization changed. Select an assistant again.', 409)
    return service.generation
  }
  function current(service, generation) {
    if (generation !== service.generation) throw new ClientError('The workspace changed. Please retry.', 409)
  }
  function project(input) {
    if (!uuid(input?.projectId)) throw new ClientError('Invalid input.', 400)
    return encodeURIComponent(input.projectId)
  }
  function setupRequest(path, schema, response, writing = false) {
    return async function (input) {
      const generation = context(this, input)
      const { organizationId, ...body } = input
      const parsed = schema.safeParse(body)
      if (!parsed.success) throw new ClientError('Invalid input.', 400)
      if (writing && creating.has(this)) throw new ClientError('A project is already being created.', 409)
      if (writing) creating.add(this)
      try {
        const result = await this.request('/api/xpert-project/pipeline-setup/' + path, {
          method: 'POST',
          scope: 'organization',
          body: parsed.data,
          includeServerMessage: true
        })
        current(this, generation)
        const checked = response.safeParse(result)
        if (!checked.success) throw new ClientError('Invalid project response.', 502)
        return checked.data
      } finally {
        if (writing) creating.delete(this)
      }
    }
  }
  return {
    async projectCreationTypes(input) {
      const generation = context(this, input)
      const result = await this.request('/api/xpert-project/types', { scope: 'organization' })
      current(this, generation)
      if (!Array.isArray(result?.items)) throw new ClientError('Invalid catalog response.', 502)
      return result.items
        .filter((item) => item?.available && item.binding?.kind === 'project')
        .map((item) => {
          const type = projectType.safeParse({
            applicationKey: item.applicationKey,
            projectTypeKey: item.projectTypeKey
          })
          if (!type.success) throw new ClientError('Invalid catalog response.', 502)
          return {
            ...type.data,
            general:
              item.applicationKey === GENERAL_PROJECT_TYPE.applicationKey &&
              item.projectTypeKey === GENERAL_PROJECT_TYPE.projectTypeKey,
            title: item.title,
            applicationTitle: item.applicationTitle
          }
        })
    },
    projectSetupOptions: setupRequest('options', z.object({ projectType }).strict(), options),
    previewProjectSetup: setupRequest('preview', setupPreview, projectSetupPreviewSchema),
    createProjectWithSetup: setupRequest('create', setupCreate, projectSetupCreateResultSchema, true),
    projectDirectoryPreferences(input) {
      context(this, input)
      const parsed = preferencesSchema.safeParse(this.sidebarState().projects)
      return parsed.success ? parsed.data : { display: 'grouped', sort: 'updated', order: [], pinned: [] }
    },
    saveProjectDirectoryPreferences(input) {
      context(this, input)
      const parsed = preferencesSchema.safeParse(input?.preferences)
      if (!parsed.success) throw new ClientError('Invalid sidebar settings.', 400)
      const key = JSON.stringify([
        this.config.apiUrl,
        this.profile.user.tenantId,
        this.profile.user.id,
        this.profile.organizationId
      ])
      this.sidebars[key] = {
        ...this.sidebarState(),
        projects: { ...parsed.data, order: [...new Set(parsed.data.order)], pinned: [...new Set(parsed.data.pinned)] }
      }
      this.persist()
      return this.projectDirectoryPreferences(input)
    },
    async createProject(input) {
      const generation = context(this, input)
      const parsed = createSchema.safeParse(input)
      if (!parsed.success) throw new ClientError('Invalid input.', 400)
      if (creating.has(this)) throw new ClientError('A project is already being created.', 409)
      creating.add(this)
      try {
        const { name, description, managementMode, projectType } = parsed.data
        const result = await this.request('/api/xpert-project', {
          method: 'POST',
          scope: 'organization',
          includeServerMessage: true,
          body: {
            name,
            description,
            ...(projectType ? { projectType } : {}),
            status: 'active',
            settings: { managementMode }
          }
        })
        current(this, generation)
        if (!uuid(result?.id) || typeof result.name !== 'string')
          throw new ClientError('Invalid project response.', 502)
        return directoryItem(result, this.config.locale)
      } finally {
        creating.delete(this)
      }
    },
    async projectDirectory(input) {
      const generation = context(this, input)
      const items = new Map()
      let skip = 0
      do {
        const page = await this.request(`/api/xpert-project/desktop/directory?skip=${skip}&take=100`)
        current(this, generation)
        if (!Array.isArray(page?.items) || !Number.isSafeInteger(page.total) || page.total < 0)
          throw new ClientError('Invalid catalog response.', 502)
        for (const item of page.items) {
          if (!uuid(item.id) || typeof item.name !== 'string') throw new ClientError('Invalid catalog response.', 502)
          items.set(item.id, directoryItem(item, this.config.locale))
        }
        skip += page.items.length
        if (skip >= page.total) return [...items.values()]
        if (!page.items.length || skip >= 10000)
          throw new ClientError('Project directory changed or is too large. Please retry.', 409)
      } while (true)
    },
    async projectExpert(input) {
      const generation = context(this, input)
      if (!uuid(input?.assistantId)) throw new ClientError('Invalid input.', 400)
      const bot = await this.request(`/api/xpert-project/desktop/${project(input)}/experts/${input.assistantId}`)
      current(this, generation)
      if (bot?.id !== input.assistantId || bot.assistantId !== input.assistantId || typeof bot.name !== 'string')
        throw new ClientError('Invalid catalog response.', 502)
      return bot
    },
    async projectChatSession(input) {
      const generation = context(this, input)
      await this.projectExpert(input)
      const result = await this.request('/api/ai/v1/chatkit/sessions', {
        method: 'POST',
        body: { assistant: { id: input.assistantId }, project: { id: input.projectId } }
      })
      current(this, generation)
      if (!result?.client_secret) throw new ClientError('Could not create a ChatKit session.')
      return { secret: result.client_secret, organizationId: input.organizationId }
    }
  }
}
module.exports = { createProjectDirectoryMethods }
