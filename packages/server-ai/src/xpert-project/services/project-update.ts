import { BadRequestException } from '@nestjs/common'
import { t } from 'i18next'
import type { ProjectUpdateInputDTO } from '../dto/project-update.dto'
import type { XpertProject } from '../entities/project.entity'

// Write only requested fields. A pre-existing entity may contain a revoked visibility flag.
export function projectUpdatePatch(project: XpertProject, input: ProjectUpdateInputDTO) {
    const patch: Partial<Pick<XpertProject, 'name' | 'description' | 'avatar' | 'settings' | 'isPublic'>> = {}
    if (input.isPublic !== undefined) patch.isPublic = input.isPublic
    const nextMode = input.settings?.managementMode
    if (project.settings?.managementMode === 'advanced' && nextMode === 'simple') {
        throw new BadRequestException(
            t('server-ai:Error.ProjectAdvancedModeDowngradeUnsupported', {
                defaultValue: 'Advanced Projects cannot be downgraded to simple mode.'
            })
        )
    }

    if (input.name !== undefined) {
        patch.name = input.name
        if (project.settings?.conversationBootstrap) {
            patch.settings = {
                ...project.settings,
                conversationBootstrap: { ...project.settings.conversationBootstrap, nameResolved: true }
            }
        }
    }
    if (input.avatar !== undefined) patch.avatar = input.avatar
    if (input.description !== undefined) patch.description = input.description
    if (input.settings) {
        patch.settings = {
            ...(patch.settings ?? project.settings ?? { instruction: '' }),
            ...(input.settings.mode !== undefined ? { mode: input.settings.mode } : {}),
            ...(input.settings.managementMode !== undefined ? { managementMode: input.settings.managementMode } : {})
        }
    }
    return patch
}
