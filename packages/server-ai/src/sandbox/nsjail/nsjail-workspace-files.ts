// Invariants: the trusted Volume supplies the lock identity, never tool input.
// File helpers still execute as the jail user. The host only coordinates commits
// with file APIs and legacy shell transactions across API processes.
import { ForbiddenException } from '@nestjs/common'
import type { SandboxWorkspaceBinding } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import path from 'node:path'
import { VolumeHandle } from '../../shared/volume/volume'
import { checkedWorkspacePath } from '../../shared/volume/workspace-file-io'
import { withWorkspaceLock } from '../../shared/volume/workspace-storage-lock'

export class NsjailWorkspaceFiles {
    constructor(
        private readonly volume: VolumeHandle,
        private readonly binding: SandboxWorkspaceBinding,
        private readonly workingDirectory: string
    ) {
        if (path.resolve(binding.volumeRoot) !== path.resolve(volume.serverRoot))
            throw new ForbiddenException(t('server-ai:Error.WorkspaceFilePathRequired'))
        this.path(workingDirectory + '/.binding-check')
    }

    path(filePath: string) {
        const absolute = path.posix.resolve(this.workingDirectory, filePath)
        const relative = path.posix.relative(this.binding.workspaceRoot, absolute)
        checkedWorkspacePath(relative, this.volume.scope.catalog === 'projects')
        return absolute
    }

    async exclusive<T>(operation: () => Promise<T>): Promise<T> {
        // Runtime creation already provisions the directory with the jail's identity.
        // Do not recreate/chown it from the API process.
        return withWorkspaceLock(this.volume.serverRoot, operation, 120_000)
    }
}
