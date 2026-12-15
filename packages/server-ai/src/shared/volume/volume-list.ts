import type { TFileDirectory } from '@xpert-ai/contracts'
import { urlJoin } from '@xpert-ai/server-common'
import { constants as fsConstants } from 'fs'
import fsPromises from 'fs/promises'
import path from 'path'
import type { VolumeHandle } from './volume'
import { assertPublicWorkspacePath, isManagedWorkspacePath } from './workspace-managed-path'

type OpenEntry = typeof VolumeHandle.openExistingFile
type TOpenedVolumePath = Awaited<ReturnType<OpenEntry>>

export type VolumeListOptions = {
    baseUrl: string
    boundaryRoot: string
    depth: number
    canReadPath?: (canonicalPath: string) => boolean
}

export async function listOpenedVolumeDirectory(
    openedDirectory: TOpenedVolumePath,
    logicalDirectory: string,
    options: VolumeListOptions,
    openEntry: OpenEntry,
    currentDepth = 0
): Promise<TFileDirectory[] | null> {
    if (currentDepth >= options.depth) {
        return null
    }

    const entries = await fsPromises.readdir(openedDirectory.descriptorPath, { withFileTypes: true })
    const files: TFileDirectory[] = []
    for (const entry of entries) {
        if (entry.isSymbolicLink() || isManagedWorkspacePath(entry.name)) {
            continue
        }

        let openedEntry: TOpenedVolumePath | null = null
        try {
            openedEntry = await openEntry(openedDirectory.descriptorPath, entry.name, {
                boundaryRoot: options.boundaryRoot,
                flags: entry.isDirectory()
                    ? fsConstants.O_RDONLY | (typeof fsConstants.O_DIRECTORY === 'number' ? fsConstants.O_DIRECTORY : 0)
                    : fsConstants.O_RDONLY
            })
            if (openedEntry.fileStat.isFile() && openedEntry.fileStat.nlink > 1) continue
            assertPublicWorkspacePath(openedEntry.volumeRelativePath)
            if (options.canReadPath && !options.canReadPath(openedEntry.volumeRelativePath)) continue
            const fullPath = path.posix.join(logicalDirectory, entry.name)
            if (openedEntry.fileStat.isDirectory()) {
                const children = await listOpenedVolumeDirectory(
                    openedEntry,
                    fullPath,
                    options,
                    openEntry,
                    currentDepth + 1
                )
                files.push({
                    filePath: entry.name,
                    fullPath,
                    directory: logicalDirectory || '/',
                    fileType: 'directory',
                    hasChildren: true,
                    children,
                    size: 0,
                    createdAt: openedEntry.fileStat.mtime,
                    updatedAt: openedEntry.fileStat.mtime
                } as TFileDirectory)
            } else if (openedEntry.fileStat.isFile()) {
                files.push({
                    filePath: entry.name,
                    fullPath,
                    directory: logicalDirectory || '/',
                    fileType: path.extname(entry.name).slice(1),
                    hasChildren: false,
                    size: openedEntry.fileStat.size,
                    createdAt: openedEntry.fileStat.birthtime,
                    updatedAt: openedEntry.fileStat.mtime,
                    url: urlJoin(options.baseUrl, fullPath)
                } as TFileDirectory)
            }
        } catch {
            continue
        } finally {
            await openedEntry?.fileHandle.close()
        }
    }
    return files
}
