import { ForbiddenException } from '@nestjs/common'
import { templateManifestSchema } from '@xpert-ai/contracts'
import { t } from 'i18next'
import { resolveXpertDataVolumeScope } from '../../shared/volume'
import { assistantTemplateDependencyLocks } from '../assistant-template/assistant-template-dependencies'
import type { Xpert } from '../xpert.entity'
import type { AssistantFileAccess, AssistantFileEntry } from './commands/index'

// Assistant files belong to the Assistant's data volume, independently of its authoring workspace.
export function resolveFileAccess(
    xpert: Xpert,
    entry: AssistantFileEntry,
    tenantId: string,
    userId: string
): AssistantFileAccess {
    if (xpert.tenantId !== tenantId) throw assistantFileAccessDenied()

    const scope = resolveXpertDataVolumeScope({
        tenantId,
        userId,
        xpertId: xpert.id,
        workspaceDataScope: xpert.workspaceDataScope
    })
    const options = entry === 'authoring' ? (xpert.draft?.team?.options ?? xpert.options) : xpert.options
    const source = options?.templateSource
    const declaredManifest = options?.templateDefinition?.manifest ?? source?.manifest
    const manifest = declaredManifest === undefined ? undefined : templateManifestSchema.parse(declaredManifest)
    if (manifest?.files && manifest.files.scope !== xpert.workspaceDataScope) throw assistantFileAccessDenied()
    // Explicit file policy: authorized users collaborate with full CRUD in shared volumes;
    // user-isolated volumes grant the same operations only within the current user's root.
    return {
        scope,
        dependencyLocks: assistantTemplateDependencyLocks(options),
        initialFiles: manifest?.files,
        capabilities: { canList: true, canRead: true, canWrite: true, canDelete: true }
    }
}

export function assistantFileAccessDenied() {
    return new ForbiddenException(
        t('server-ai:Error.WorkspaceFileAccessDenied', { defaultValue: 'Workspace file access was denied.' })
    )
}
