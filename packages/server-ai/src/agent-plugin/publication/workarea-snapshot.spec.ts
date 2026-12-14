import { link, mkdir, mkdtemp, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { VolumeHandle } from '../../shared/volume/volume'
import { captureWorkareaPackage } from './workarea-snapshot'
import { portablePackageDigest } from '../packages/portable-package-files'

describe('Workarea publication snapshot', () => {
    let root: string
    let volume: VolumeHandle
    beforeEach(async () => {
        root = await realpath(await mkdtemp(join(tmpdir(), 'pipeline-snapshot-')))
        volume = new VolumeHandle(
            { tenantId: 'tenant', catalog: 'projects', projectId: 'project' },
            root,
            root,
            'http://localhost'
        )
        await mkdir(join(root, 'draft'))
        await writeFile(join(root, 'draft/plugin.json'), '{"name":"fixture"}')
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
    })
    it('copies bounded regular files and matches the importer digest, including lexical edge cases', async () => {
        await mkdir(join(root, 'draft/a'))
        await mkdir(join(root, 'snapshot'))
        await writeFile(join(root, 'draft/a/child'), 'nested')
        await writeFile(join(root, 'draft/a.txt'), 'sibling')
        await mkdir(join(root, 'draft/.git'))
        await writeFile(join(root, 'draft/.git/config'), 'private repository metadata')
        const snapshot = await captureWorkareaPackage(volume, 'draft', join(root, 'snapshot'))
        expect(snapshot.digest).toBe(await portablePackageDigest(join(root, 'snapshot'), true))
        expect(snapshot.digest).toBe(await portablePackageDigest(join(root, 'draft'), true))
        expect(snapshot.files.map((file) => file.path)).toEqual(['a/child', 'a.txt', 'plugin.json'])
        await writeFile(join(root, 'draft/a.txt'), 'later edit')
        expect(await readFile(join(root, 'snapshot/a.txt'), 'utf8')).toBe('sibling')
        expect((await captureWorkareaPackage(volume, 'draft')).digest).not.toBe(snapshot.digest)
    })
    it.each(['../outside', '/etc', 'draft/../draft', 'draft/.apps'])(
        'rejects invalid or managed source %s',
        async (path) => {
            await expect(captureWorkareaPackage(volume, path)).rejects.toThrow()
        }
    )
    it.each(['file-link', 'directory-link', 'hard-link', 'managed'] as const)(
        'fails the whole package for %s',
        async (kind) => {
            if (kind === 'file-link') await symlink(join(root, 'draft/plugin.json'), join(root, 'draft/link'))
            if (kind === 'directory-link') await symlink(join(root, 'draft'), join(root, 'draft/cycle'))
            if (kind === 'hard-link') await link(join(root, 'draft/plugin.json'), join(root, 'draft/link'))
            if (kind === 'managed') await mkdir(join(root, 'draft/.apps'))
            await expect(captureWorkareaPackage(volume, 'draft')).rejects.toThrow()
        }
    )
    it('rejects oversized files without reading their content', async () => {
        await writeFile(join(root, 'draft/large'), '')
        await truncate(join(root, 'draft/large'), 25 * 1024 * 1024 + 1)
        await expect(captureWorkareaPackage(volume, 'draft')).rejects.toMatchObject({
            response: { code: 'PUBLICATION_SIZE_LIMIT' }
        })
    })
    it('detects an edit after opening a file', async () => {
        const open = VolumeHandle.openExistingFile
        jest.spyOn(VolumeHandle, 'openExistingFile').mockImplementation(async (...args) => {
            const opened = await open(...args)
            if (args[1] === 'plugin.json') await writeFile(join(root, 'draft/plugin.json'), 'changed length')
            return opened
        })
        await expect(captureWorkareaPackage(volume, 'draft')).rejects.toMatchObject({
            response: { code: 'PUBLICATION_SOURCE_CHANGED' }
        })
    })
})
