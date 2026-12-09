// Credentials and organization scope stay in the host. Only named Project operations cross IPC.
const { z } = require('zod/v3')
const scopeSchema = z.object({ organizationId: z.string().uuid(), projectId: z.string().uuid() }).strict()
const text = z.string().nullish()
const taskSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  title: text,
  description: text,
  status: z.string(),
  priority: text,
  assigneeXpertId: text,
  dueDate: text,
  progress: z.number().nullish(),
  steps: z
    .array(z.object({ description: z.string(), status: z.string() }))
    .nullish()
    .transform((items) => items ?? [])
})
const conversationSchema = z.object({
  id: z.string().uuid(),
  projectId: z.string().uuid(),
  threadId: text,
  xpertId: text,
  title: text,
  updatedAt: text
})
const accessSchema = z.object({
  role: z.string(),
  capabilities: z.object({
    canRead: z.boolean(),
    canEdit: z.boolean(),
    canManage: z.boolean(),
    canUse: z.boolean()
  })
})
const projectSchema = z.object({ id: z.string().uuid(), name: z.string(), description: text, status: text })
const defaultAssistantSchema = z.object({ assistantId: z.string().uuid().nullable() })
const expertSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  title: text,
  titleCN: text,
  description: z.unknown().optional(),
  avatar: z.unknown().optional()
})
const overviewSchema = z.object({
  project: projectSchema,
  tasks: z.object({ items: z.array(taskSchema), total: z.number().int().nonnegative() }),
  automations: z.object({ total: z.number().int().nonnegative() }),
  activities: z.object({ items: z.array(z.object({ id: z.string(), summary: z.string(), createdAt: text })) })
})
function createProjectPageMethods(ClientError, parseBots) {
  function parse(schema, value, status = 400) {
    const result = schema.safeParse(value)
    if (!result.success) throw new ClientError(status === 400 ? 'Invalid input.' : 'Invalid project response.', status)
    return result.data
  }
  function parseConversations(value, projectId) {
    const result = parse(
      z.object({ items: z.array(conversationSchema), total: z.number().int().nonnegative() }),
      value,
      502
    )
    if (result.items.some((item) => item.projectId !== projectId))
      throw new ClientError('Invalid project response.', 502)
    return result
  }
  function begin(service, schema, input) {
    const data = parse(schema, input)
    if (
      !service.credentials ||
      !service.profile?.organizationId ||
      data.organizationId !== service.profile.organizationId
    )
      throw new ClientError('The organization changed. Select an assistant again.', 409)
    const generation = service.generation
    const current = () => {
      if (generation !== service.generation || data.organizationId !== service.profile?.organizationId)
        throw new ClientError('The workspace changed. Please retry.', 409)
    }
    const request = async (suffix, options) => {
      current()
      const result = await service.request(`/api/xpert-project/${data.projectId}${suffix}`, options)
      current()
      return result
    }
    return { data, request, current }
  }
  return {
    async projectPage(input) {
      const { data, request, current } = begin(this, scopeSchema, input)
      const [raw, rawAccess, rawExperts, rawDefault, rawConversations] = await Promise.all([
        this.request(`/api/xpert-project/overview?projectId=${data.projectId}`),
        request('/access'),
        request('/xperts'),
        request('/default-assistant'),
        request('/conversations')
      ])
      current()
      const overview = parse(overviewSchema, raw, 502)
      if (overview.project.id !== data.projectId) throw new ClientError('Invalid project response.', 502)
      const experts = parse(z.object({ items: z.array(expertSchema), total: z.number() }), rawExperts, 502)
      return {
        project: overview.project,
        defaultAssistantId: parse(defaultAssistantSchema, rawDefault, 502).assistantId,
        access: parse(accessSchema, rawAccess, 502),
        experts: parseBots(experts, this.config.locale).items.map((expert) => ({
          ...expert,
          assistantId: expert.id
        })),
        tasks: overview.tasks.items,
        taskTotal: overview.tasks.total,
        conversationTotal: parseConversations(rawConversations, data.projectId).total,
        automationTotal: overview.automations.total,
        activities: overview.activities.items
      }
    },
    async setProjectDefaultAssistant(input) {
      const { data, request } = begin(this, scopeSchema.extend({ assistantId: z.string().uuid() }), input)
      return parse(
        z.object({ assistantId: z.string().uuid() }),
        await request('/default-assistant', {
          method: 'PUT',
          includeServerMessage: true,
          body: { assistantId: data.assistantId }
        }),
        502
      )
    },
    async projectConversations(input) {
      const { data, request } = begin(this, scopeSchema, input)
      return parseConversations(await request('/conversations'), data.projectId).items
    },
    async projectConversation(input) {
      const { data, current } = begin(this, scopeSchema.extend({ conversationId: z.string().uuid() }), input)
      const items = await this.projectConversations({ projectId: data.projectId, organizationId: data.organizationId })
      current()
      const conversation = items.find((item) => item.id === data.conversationId)
      if (!conversation?.threadId || !conversation.xpertId)
        throw new ClientError('Conversation is no longer available.', 404)
      return conversation
    }
  }
}
module.exports = { createProjectPageMethods }
