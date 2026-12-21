const { z } = require('zod/v3')

// Only identifiers and known tabs can survive a restart. Directory entries, access and
// conversation ownership must be resolved again against the current organization.
const id = z
  .string()
  .regex(/^[a-zA-Z0-9_.:-]{1,200}$/)
  .refine((value) => value !== '.' && value !== '..')
const project = z.object({
  id,
  chat: z
    .object({
      assistantId: id,
      conversationId: id.optional(),
      threadId: id.optional(),
      executionId: id.optional()
    })
    .optional()
})
const navigation = z.object({
  tab: z.enum(['experts', 'groups', 'projects']),
  workspaceId: z.union([id, z.literal('')]),
  groupId: id.optional(),
  project: project.optional(),
  projects: z
    .array(
      z.object({
        id,
        tab: z.enum(['overview', 'tasks', 'conversations', 'library', 'settings']),
        tasks: z.enum(['all', 'tree', 'gantt', 'board', 'pipeline', 'execution']).optional(),
        settings: z
          .enum(['instructions', 'type', 'experts', 'members', 'skills', 'connectors', 'automations', 'delete'])
          .optional()
      })
    )
    .max(32)
})

function parseNavigation(value) {
  const result = navigation.safeParse(value)
  return result.success ? result.data : undefined
}

module.exports = { parseNavigation }
