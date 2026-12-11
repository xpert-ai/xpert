import { workspaceRelativeFilePathSchema } from '@xpert-ai/plugin-sdk'
import path from 'node:path'
import { VolumeHandle, type VolumeClient, type VolumeScope } from '../../shared/volume'
import type { XpertRuntimeWorkArea } from '../../shared/volume/work-area'
import type { FileAsset } from '../entities'
import { resolveFileAssetWorkspaceVolumeScope } from './workspace-file'

export function readWorkspaceProjection(metadata?: Record<string, unknown>) {
    const workspace = metadata?.workspace
    if (!workspace || typeof workspace !== 'object' || Array.isArray(workspace)) return null
    return {
        relativePath:
            'relativePath' in workspace && typeof workspace.relativePath === 'string'
                ? workspace.relativePath
                : undefined,
        workspacePath:
            'workspacePath' in workspace && typeof workspace.workspacePath === 'string'
                ? workspace.workspacePath
                : undefined,
        catalog: 'catalog' in workspace && typeof workspace.catalog === 'string' ? workspace.catalog : undefined,
        scopeId: 'scopeId' in workspace && typeof workspace.scopeId === 'string' ? workspace.scopeId : undefined
    }
}

export function resolveProjectionScope(scope: VolumeScope) {
    const scopeId = scope.environmentId ?? scope.projectId ?? scope.xpertId
    if (!scopeId) throw new Error(`Workspace projection scope "${scope.catalog}" does not have an id`)
    return { catalog: scope.catalog, scopeId }
}

/** Only an existing file in this exact volume can become a runtime attachment locator. */
export async function resolveCurrentWorkspaceFile(
    asset: FileAsset,
    area: XpertRuntimeWorkArea,
    volumeClient: VolumeClient
): Promise<string | undefined> {
    if (asset.tenantId !== area.volume.scope.tenantId) return undefined
    const projection = readWorkspaceProjection(asset.metadata)
    if (!projection?.relativePath && !projection?.workspacePath && !asset.workspacePath) return undefined
    const scope = resolveProjectionScope(area.volume.scope)
    if (projection?.catalog || projection?.scopeId) {
        if (projection.catalog !== scope.catalog || projection.scopeId !== scope.scopeId) return undefined
        if (
            (scope.catalog === 'user-xperts' || area.volume.scope.isolateByUser) &&
            (asset.userId ?? asset.createdById) !== area.volume.scope.userId
        )
            return undefined
    } else {
        // Legacy paths without a projection identity require the asset's canonical volume.
        const sourceScope = resolveFileAssetWorkspaceVolumeScope(asset)
        if (!sourceScope || volumeClient.resolve(sourceScope).serverRoot !== area.volume.serverRoot) return undefined
    }

    const relative = normalizeRelativeFilePath(projection?.relativePath)
    if (relative) {
        const existing = await existingVolumeFile(area.volume, relative)
        if (existing) return existing
    }
    for (const location of [projection?.workspacePath, asset.workspacePath]) {
        if (!location) continue
        const relativeLocation = normalizeRelativeFilePath(location)
        const candidates = relativeLocation ? [relativeLocation] : absolutePathCandidates(location, area)
        const existing = new Set<string>()
        for (const candidate of candidates) {
            const canonical = await existingVolumeFile(area.volume, candidate)
            if (canonical) existing.add(canonical)
        }
        // Legacy absolute paths have no namespace discriminator. Never select a
        // prefix by ordering when host and runtime roots address different files.
        if (existing.size > 1) return undefined
        if (existing.size === 1) return existing.values().next().value
    }
    return undefined
}

export function workspacePromptPath(area: XpertRuntimeWorkArea, relativePath: string) {
    const cwd = area.workingDirectory
    if (!path.posix.isAbsolute(cwd) || !path.posix.isAbsolute(area.workspaceRoot)) return undefined
    const cwdRelative = path.posix.relative(area.workspaceRoot, cwd)
    if (cwdRelative && !workspaceRelativeFilePathSchema.safeParse(cwdRelative).success) return undefined
    const result = workspaceRelativeFilePathSchema.safeParse(
        path.posix.relative(cwd, path.posix.join(area.workspaceRoot, relativePath))
    )
    return result.success ? result.data : undefined
}

function normalizeRelativeFilePath(value?: string) {
    if (!value || path.posix.isAbsolute(value)) return undefined
    // Accept harmless legacy dot prefixes, but do not normalize away traversal.
    const result = workspaceRelativeFilePathSchema.safeParse(value.trim().replace(/^(\.\/)+/, ''))
    return result.success ? result.data : undefined
}

function absolutePathCandidates(location: string, area: XpertRuntimeWorkArea): string[] {
    if (!path.posix.isAbsolute(location) || location.split('/').some((part) => part === '.' || part === '..')) return []
    return [...new Set([area.workspaceRoot, area.volume.serverRoot, area.volume.hostRoot])].flatMap((root) => {
        if (!path.posix.isAbsolute(root)) return []
        const candidate = workspaceRelativeFilePathSchema.safeParse(path.posix.relative(root, location))
        return candidate.success ? [candidate.data] : []
    })
}

async function existingVolumeFile(volume: VolumeHandle, relativePath: string) {
    let openedFile: Awaited<ReturnType<typeof VolumeHandle.openExistingFile>> | undefined
    try {
        openedFile = await VolumeHandle.openExistingFile(volume.serverRoot, relativePath, {
            boundaryRoot: volume.serverRoot
        })
        return openedFile.fileStat.isFile() ? openedFile.volumeRelativePath : undefined
    } catch {
        return undefined
    } finally {
        await openedFile?.fileHandle.close()
    }
}
