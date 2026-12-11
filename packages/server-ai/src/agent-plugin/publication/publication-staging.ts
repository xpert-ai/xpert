import { createHash, randomUUID } from 'node:crypto'
import { hostname } from 'node:os'
import { lstat, mkdir, mkdtemp, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'

const host = createHash('sha256').update(hostname()).digest('hex').slice(0, 16)
export const publicationStagingPrefix = `host-${host}-pid-`
const owner = `${publicationStagingPrefix}${process.pid}-${randomUUID()}`

/** Reclaim only this host's dead process directories. Never guess another host's lease or delete live work. */
export async function createPublicationStaging(base: string) {
    await mkdir(base, { recursive: true, mode: 0o700 })
    for (const entry of (await readdir(base, { withFileTypes: true })).slice(0, 1000)) {
        if (!entry.isDirectory() || !entry.name.startsWith(publicationStagingPrefix)) continue
        const suffix = entry.name.slice(publicationStagingPrefix.length)
        const match = /^(\d+)-[a-f0-9-]{36}$/.exec(suffix)
        if (!match) continue
        const pid = Number(match[1])
        if (!Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647) continue
        try {
            process.kill(pid, 0)
        } catch (error) {
            if (error === null || typeof error !== 'object' || !('code' in error) || error.code !== 'ESRCH') continue
            const path = join(base, entry.name)
            // A replaced symlink is unlinked by rm, never followed; these directories are private server storage.
            if ((await lstat(path).catch(() => null))?.isDirectory()) await rm(path, { recursive: true, force: true })
        }
    }
    const directory = join(base, owner)
    await mkdir(directory, { recursive: true, mode: 0o700 })
    return mkdtemp(join(directory, 'snapshot-'))
}
