import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPublicationStaging, publicationStagingPrefix } from './publication-staging'

it('reclaims dead same-host snapshots while preserving live processes, other hosts and symlink targets', async () => {
    const root = await mkdtemp(join(tmpdir(), 'publication-staging-'))
    try {
        const base = join(root, 'staging'),
            outside = join(root, 'outside')
        await mkdir(base)
        await mkdir(outside)
        await writeFile(join(outside, 'keep'), 'preserved')
        const dead = `${publicationStagingPrefix}2147483647-${randomUUID()}`
        const live = `${publicationStagingPrefix}${process.pid}-${randomUUID()}`
        const other = `host-other-pid-2147483647-${randomUUID()}`
        for (const name of [dead, live, other]) await mkdir(join(base, name))
        await symlink(outside, join(base, `${publicationStagingPrefix}2147483646-${randomUUID()}`))
        const snapshot = await createPublicationStaging(base)
        expect(snapshot.startsWith(join(base, publicationStagingPrefix))).toBe(true)
        const remaining = await readdir(base)
        expect(remaining).not.toContain(dead)
        expect(remaining).toContain(live)
        expect(remaining).toContain(other)
        expect(await readdir(outside)).toEqual(['keep'])
    } finally {
        await rm(root, { recursive: true, force: true })
    }
})
