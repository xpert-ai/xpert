import {
  approvalProjectRoleSchema,
  type ApprovalProjectRole,
  type ApprovalRule
} from './ai/project-pipeline/approval.schema'

/** UI selection identity shared by organization setup clients. */
export interface ApprovalChoice {
  key: string
  label: string
  kind: keyof ApprovalRule
}

export function approvalChoices(
  users: { id: string; label: string }[],
  groups: { id: string; label: string }[],
  roles: ApprovalProjectRole[]
): ApprovalChoice[] {
  return [
    ...users.map((u) => ({ key: 'user:' + u.id, label: u.label, kind: 'userIds' as const })),
    ...groups.map((g) => ({ key: 'group:' + g.id, label: g.label, kind: 'groupIds' as const })),
    ...roles.map((role) => ({ key: 'role:' + role, label: role, kind: 'projectRoles' as const }))
  ]
}

export function approvalChoiceKeys(rule?: ApprovalRule): string[] {
  return [
    ...(rule?.userIds ?? []).map((id) => 'user:' + id),
    ...(rule?.groupIds ?? []).map((id) => 'group:' + id),
    ...(rule?.projectRoles ?? []).map((role) => 'role:' + role)
  ]
}

export function unavailableApprovalChoices(rule: ApprovalRule | undefined, choices: ApprovalChoice[]): string[] {
  const available = new Set(choices.map((choice) => choice.key))
  return approvalChoiceKeys(rule).filter((key) => !available.has(key))
}

export function approvalFromChoices(keys: readonly string[]): ApprovalRule {
  const values = (prefix: string) => [
    ...new Set(keys.filter((key) => key.startsWith(prefix)).map((key) => key.slice(prefix.length)))
  ]
  return {
    userIds: values('user:'),
    groupIds: values('group:'),
    projectRoles: values('role:').map((role) => approvalProjectRoleSchema.parse(role))
  }
}
