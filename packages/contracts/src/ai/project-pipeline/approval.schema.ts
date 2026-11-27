import { z } from 'zod/v3'

/** Project membership eligible to receive a human decision request. */
export type ApprovalProjectRole =
  /** The accountable project owner. */
  | 'owner'
  /** Members entrusted with project management. */
  | 'manager'
  /** Members entrusted with editing the project. */
  | 'editor'

const unique = <T>(items: T[]) => new Set(items).size === items.length
const ids = z.array(z.string().uuid()).max(100).refine(unique)
export const approvalProjectRoleSchema = z.enum(['owner', 'manager', 'editor'])

/** The union of named users, organization groups and current project roles eligible for a gate. */
export const approvalRuleSchema = z
  .object({
    userIds: ids.optional(),
    groupIds: ids.optional(),
    projectRoles: z.array(approvalProjectRoleSchema).max(3).refine(unique).optional()
  })
  .strict()
  .refine(
    (rule) => Boolean(rule.userIds?.length || rule.groupIds?.length || rule.projectRoles?.length),
    'EMPTY_APPROVAL_RULE'
  )

export type ApprovalRule = z.infer<typeof approvalRuleSchema>
