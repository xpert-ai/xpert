import { IsNull, Raw, type FindOptionsWhere } from 'typeorm'
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'
import type { ProjectUpdateInputDTO } from '../dto/project-update.dto'
import type { XpertProject } from '../entities/project.entity'

// Write only requested fields. A pre-existing entity may contain a revoked visibility flag.
export function projectUpdatePatch(project: XpertProject, input: ProjectUpdateInputDTO) {
    const patch: Partial<Pick<XpertProject, 'name' | 'description' | 'avatar' | 'settings' | 'isPublic'>> = {}
    if (input.isPublic !== undefined) patch.isPublic = input.isPublic
    // Require the same owner-checked visibility mutation. Ordinary settings updates cannot switch sharing modes.
    if (input.publicWorkbenchOnly !== undefined && input.isPublic !== true) throw new BadRequestException()
    const history = project.settings?.publicConversationHistory === true
    if (
        input.publicConversationHistory !== undefined &&
        (input.publicWorkbenchOnly !== true ||
            typeof input.publicConversationHistory !== 'boolean' ||
            typeof input.expectedPublicConversationHistory !== 'boolean')
    )
        throw new BadRequestException()
    // The original public/private switch has no scope argument. Scope changes must
    // carry a complete confirmation snapshot, including when opening a private project.
    if (
        input.publicWorkbenchOnly !== undefined ||
        input.expectedIsPublic !== undefined ||
        input.expectedPublicWorkbenchOnly !== undefined ||
        input.expectedPublicConversationHistory !== undefined
    ) {
        if (
            typeof input.isPublic !== 'boolean' ||
            typeof input.expectedIsPublic !== 'boolean' ||
            typeof input.expectedPublicWorkbenchOnly !== 'boolean'
        )
            throw new BadRequestException()
        if (
            input.expectedIsPublic !== project.isPublic ||
            input.expectedPublicWorkbenchOnly !== (project.settings?.publicWorkbenchOnly === true) ||
            (input.expectedPublicConversationHistory ?? false) !== history
        )
            throw new ConflictException(t('server-ai:Error.ProjectConfigurationConflict'))
    }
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
    if (input.publicWorkbenchOnly !== undefined) {
        patch.settings = { ...(patch.settings ?? project.settings), publicWorkbenchOnly: input.publicWorkbenchOnly }
    }
    // An old public/private switch may still revoke access. Reopening never restores a previous consent.
    const revoke =
        input.isPublic === false || input.publicWorkbenchOnly === false || (!project.isPublic && input.isPublic)
    if (input.publicConversationHistory !== undefined || (history && revoke)) {
        patch.settings = {
            ...(patch.settings ?? project.settings),
            publicConversationHistory: input.publicConversationHistory === true
        }
    }
    return patch
}

// Guard visibility and the settings read
// by a scope change or rename so a stale write cannot restore a broader share.
export function projectUpdateGuard(project: XpertProject, patch: ReturnType<typeof projectUpdatePatch>) {
    const condition: FindOptionsWhere<XpertProject> = {}
    if (patch.isPublic !== undefined) condition.isPublic = project.isPublic
    if (patch.settings || patch.isPublic !== undefined) {
        condition.settings =
            project.settings == null
                ? IsNull()
                : Raw((column) => `CAST(${column} AS jsonb) = CAST(:settingsAtRead AS jsonb)`, {
                      settingsAtRead: JSON.stringify(project.settings)
                  })
    }
    return condition
}

export function requireProjectUpdate(affected: number | undefined | null, input: ProjectUpdateInputDTO) {
    if (affected === 1) return
    if (input.expectedIsPublic !== undefined)
        throw new ConflictException(t('server-ai:Error.ProjectConfigurationConflict'))
    throw new ForbiddenException()
}
