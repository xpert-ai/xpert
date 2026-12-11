// A bounded, verified copy is immutable publication input. Rechecks detect changes; this is not a filesystem transaction.
import { constants } from 'node:fs'
import { readdir, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join, posix } from 'node:path'
import { createHash } from 'node:crypto'
import { agentPluginFilePathSchema } from '@xpert-ai/contracts'
import { VolumeHandle } from '../../shared/volume/volume'
import { assertPublicWorkspacePath } from '../../shared/volume/workspace-managed-path'
import { publicationError } from './publication-error'

export async function captureWorkareaPackage(volume: VolumeHandle, directory: string, destination?: string) {
    agentPluginFilePathSchema.parse(directory)
    assertPublicWorkspacePath(directory)
    const root = await VolumeHandle.openExistingFile(volume.serverRoot, directory, {
        boundaryRoot: volume.serverRoot,
        flags: constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW
    })
    const files: Array<{ path: string; digest: string; size: number }> = []
    let bytes = 0
    let entries = 0
    const digest = createHash('sha256')
    try {
        if (!root.fileStat.isDirectory() || root.volumeRelativePath !== directory)
            throw publicationError('PUBLICATION_DIRECTORY_REQUIRED')
        const visit = async (opened: typeof root, prefix: string, depth: number) => {
            if (depth > 64) throw publicationError('PUBLICATION_SIZE_LIMIT')
            const children = (await readdir(opened.descriptorPath, { withFileTypes: true })).sort((a, b) =>
                a.name < b.name ? -1 : a.name > b.name ? 1 : 0
            )
            entries += children.length
            if (entries > 10000) throw publicationError('PUBLICATION_SIZE_LIMIT')
            for (const child of children) {
                if (child.name === '.git') continue
                const path = posix.join(prefix, child.name)
                agentPluginFilePathSchema.parse(path)
                assertPublicWorkspacePath(path)
                if (child.isSymbolicLink() || (!child.isFile() && !child.isDirectory()))
                    throw publicationError('PUBLICATION_UNSAFE_PATH')
                const next = await VolumeHandle.openExistingFile(opened.descriptorPath, child.name, {
                    boundaryRoot: volume.serverRoot,
                    flags:
                        constants.O_RDONLY |
                        constants.O_NOFOLLOW |
                        constants.O_NONBLOCK |
                        (child.isDirectory() ? constants.O_DIRECTORY : 0)
                })
                try {
                    if (next.volumeRelativePath !== posix.join(directory, path))
                        throw publicationError('PUBLICATION_UNSAFE_PATH')
                    if (child.isDirectory()) {
                        if (!next.fileStat.isDirectory()) throw publicationError('PUBLICATION_SOURCE_CHANGED')
                        await visit(next, path, depth + 1)
                    } else {
                        assertPublicWorkspacePath(next.volumeRelativePath, next.fileStat)
                        const size = next.fileStat.size
                        if (!next.fileStat.isFile() || size > 25 * 1024 * 1024 || bytes + size > 100 * 1024 * 1024)
                            throw publicationError('PUBLICATION_SIZE_LIMIT')
                        const buffer = Buffer.alloc(size + 1)
                        let offset = 0
                        while (offset < buffer.length) {
                            const read = await next.fileHandle.read(buffer, offset, buffer.length - offset, offset)
                            if (!read.bytesRead) break
                            offset += read.bytesRead
                        }
                        const after = await next.fileHandle.stat()
                        if (
                            offset !== size ||
                            after.size !== size ||
                            after.mtimeMs !== next.fileStat.mtimeMs ||
                            after.ctimeMs !== next.fileStat.ctimeMs
                        )
                            throw publicationError('PUBLICATION_SOURCE_CHANGED')
                        const data = buffer.subarray(0, size)
                        bytes += size
                        digest.update(path).update('\0').update(data).update('\0')
                        files.push({ path, size, digest: createHash('sha256').update(data).digest('hex') })
                        if (destination) {
                            await mkdir(dirname(join(destination, path)), { recursive: true })
                            await writeFile(join(destination, path), data, { flag: 'wx', mode: 0o600 })
                        }
                    }
                } finally {
                    await next.fileHandle.close()
                }
            }
        }
        await visit(root, '', 0)
        if (!files.some(({ path }) => path === 'plugin.json')) throw publicationError('PUBLICATION_MANIFEST_REQUIRED')
        return { digest: digest.digest('hex'), files }
    } finally {
        await root.fileHandle.close()
    }
}
