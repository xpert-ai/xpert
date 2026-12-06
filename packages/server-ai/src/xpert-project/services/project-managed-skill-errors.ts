import { ConflictException } from '@nestjs/common'
import { t } from 'i18next'

const messages = {
    skill_adoption_package_mismatch: 'The package does not match the adopted skill version.',
    skill_adoption_receipt_mismatch: 'This adoption ID was already used with different version details.',
    skill_local_changes_preserved:
        'Skill files have local changes or failed integrity checks. Your files were preserved.',
    skill_adoption_revision_conflict: 'The adopted version changed. Refresh and retry.',
    skill_adoption_identity_mismatch: 'The adoption refers to a different skill.',
    skill_execution_version_changed:
        'The adopted skill version changed. Start a new execution to use the current version.',
    skill_package_limit: 'The skill package exceeds the permitted file or size limit.',
    skill_managed_binding_requires_adoption: 'Use version adoption to update a managed skill.'
} as const

export function managedSkillConflict(code: keyof typeof messages) {
    return new ConflictException({ code, message: t(`server-ai:Error.${code}`, { defaultValue: messages[code] }) })
}
