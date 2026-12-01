import { BadRequestException } from '@nestjs/common'
import type { ApplicationSetupField, ApprovalRule, OrganizationApplicationSettings } from '@xpert-ai/contracts'

/** Read older member-only installations through the same form as new assignments. */
export function withApprovalSettings(fields: ApplicationSetupField[], settings: OrganizationApplicationSettings) {
    const approvalFields = fields.filter((field) => field.kind === 'approvers')
    if (!approvalFields.length) return settings
    const approvals = { ...settings.approvals }
    const members = { ...settings.members }
    for (const field of approvalFields) {
        const previous = members[field.key]
        if (!approvals[field.key]) {
            if (previous?.length) approvals[field.key] = { userIds: previous }
            else if (field.defaultProjectRoles?.length)
                approvals[field.key] = { projectRoles: field.defaultProjectRoles }
        }
        delete members[field.key]
    }
    return { ...settings, members, approvals }
}

export function validateApprovalSetting(
    field: Extract<ApplicationSetupField, { kind: 'approvers' }>,
    rule: ApprovalRule | undefined,
    userIds: Set<string>,
    groupIds: Set<string>
) {
    if (
        !rule ||
        !(rule.userIds?.length || rule.groupIds?.length || rule.projectRoles?.length) ||
        rule.userIds?.some((id) => !userIds.has(id)) ||
        rule.groupIds?.some((id) => !groupIds.has(id)) ||
        rule.projectRoles?.some((role) => !field.projectRoles.includes(role))
    )
        throw new BadRequestException(`Invalid approval selection for ${field.key}`)
}
