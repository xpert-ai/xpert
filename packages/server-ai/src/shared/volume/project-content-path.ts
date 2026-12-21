import { ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'
import path from 'node:path'
import type { VolumeCatalog } from './volume'

/** Paths authored through Project Content and protected from generic runtime/file writes. */
export function isProjectGovernedContentPath(filePath: string) {
    const normalized = normalizeContentPath(filePath)
    return normalized === 'project.md' || isSkillsPath(normalized)
}

/** Workspace skills share the volume with runtime files, but are authored separately. */
export function isWorkspaceGovernedContentPath(filePath: string) {
    return isSkillsPath(normalizeContentPath(filePath))
}

function normalizeContentPath(filePath: string) {
    return path.posix.normalize(filePath.replace(/\\/g, '/').replace(/^\/+/, ''))
}

function isSkillsPath(normalized: string) {
    return normalized === 'skills' || normalized.startsWith('skills/')
}

export function assertWorkspaceSkillsProtected(catalog: VolumeCatalog, filePath: string) {
    if (catalog === 'workspaces' && isWorkspaceGovernedContentPath(filePath)) {
        throw new ForbiddenException(t('server-ai:Error.WorkspaceSkillsReadOnly'))
    }
}
