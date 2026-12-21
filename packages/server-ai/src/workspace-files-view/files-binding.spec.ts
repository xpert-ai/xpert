import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { ForbiddenException } from '@nestjs/common'
import { VolumeHandle } from '../shared/volume'
import { bindVolumeFiles } from './files-binding'
import { downloadFiles } from './files-download'
import { directoryPath, pathInput, saveInput, type FilesDescriptor } from './model'

describe('Shared Files View volume binding', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'shared-files-view-'))
    })
    afterEach(async () => {
        await rm(root, { force: true, recursive: true })
    })

    function binding(catalog: FilesDescriptor['catalog'], authorize = async () => true) {
        const volume = new VolumeHandle({ tenantId: 'test-tenant', catalog }, root, root, 'http://unused.invalid')
        return bindVolumeFiles(
            { catalog, key: 'bound-volume' },
            async () => {
                const write = await authorize()
                return { volume, capabilities: { canList: true, canRead: true, canWrite: write, canDelete: write } }
            },
            async () => undefined
        )
    }

    it.each<FilesDescriptor['catalog']>([
        'projects',
        'users',
        'knowledges',
        'skills',
        'xperts',
        'user-xperts',
        'workspaces',
        'environment',
        'runtime-jobs'
    ])('uses the same file operations for an authorized %s volume', async (catalog) => {
        const files = binding(catalog)
        await files.uploadToFolder('docs', { originalname: 'notes.md', buffer: Buffer.from('first') })
        expect((await files.list('docs')).map((file) => file.filePath)).toContain('notes.md')
        await files.save('docs/notes.md', 'updated')
        expect(await readFile(join(root, 'docs/notes.md'), 'utf8')).toBe('updated')
        expect((await files.read('docs/notes.md')).contents).toBeUndefined()
        const download = await downloadFiles(await files.download('docs/notes.md'))
        expect(Buffer.from(download.base64, 'base64').toString()).toBe('updated')
        await files.delete('docs/notes.md')
        expect(await files.list('docs')).toEqual([])
    })
    it('keeps workspace skills read-only while allowing ordinary documents', async () => {
        const files = binding('workspaces')
        await mkdir(join(root, 'skills'))
        await writeFile(join(root, 'skills/x.md'), 'authored')
        const file = { originalname: 'x.md', buffer: Buffer.from('document') }
        await expect(files.uploadToFolder('skills', file)).rejects.toBeInstanceOf(ForbiddenException)
        await expect(files.save('skills/x.md', 'overwrite')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(files.delete('skills/x.md')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(files.delete('skills')).rejects.toBeInstanceOf(ForbiddenException)
        expect(await readFile(join(root, 'skills/x.md'), 'utf8')).toBe('authored')
        await files.uploadToFolder('docs', file)
        expect(await readFile(join(root, 'docs/x.md'), 'utf8')).toBe('document')
        await files.delete('docs/x.md')
    })

    it('rechecks permission after a successful list and rejects a revoked mutation', async () => {
        let canWrite = true
        const files = binding('users', async () => canWrite)
        await files.uploadToFolder('', { originalname: 'notes.md', buffer: Buffer.from('keep') })
        await files.list('')
        canWrite = false
        expect((await files.describe()).capabilities.canWrite).toBe(false)
        await expect(files.save('notes.md', 'bad')).rejects.toBeInstanceOf(ForbiddenException)
        await expect(files.delete('notes.md')).rejects.toBeInstanceOf(ForbiddenException)
        expect(await readFile(join(root, 'notes.md'), 'utf8')).toBe('keep')
    })
    it('rejects traversal, scope overrides and symlinks into another volume', async () => {
        const files = binding('users')
        await mkdir(join(root, 'own'))
        await writeFile(join(root, 'private.md'), 'private')
        await symlink(join(root, 'private.md'), join(root, 'own', 'link.md'))
        const own = new VolumeHandle(
            { tenantId: 'test-tenant', catalog: 'users' },
            join(root, 'own'),
            join(root, 'own'),
            'http://unused.invalid'
        )
        const isolated = bindVolumeFiles(
            { catalog: 'users', key: 'own' },
            async () => ({
                volume: own,
                capabilities: { canList: true, canRead: true, canWrite: true, canDelete: true }
            }),
            async () => undefined
        )
        await expect(isolated.download('link.md')).rejects.toThrow()
        await expect(files.read('../outside')).rejects.toThrow()
        for (const path of ['/absolute', '../outside', 'a/../b', 'a\\b', 'a//b', 'a\0b'])
            expect(pathInput.safeParse({ path }).success).toBe(false)
        expect(directoryPath.parse('')).toBe('')
        expect(saveInput.safeParse({ path: 'notes.md', content: '', tenantId: 'other' }).success).toBe(false)
        expect(await readFile(join(root, 'private.md'), 'utf8')).toBe('private')
    })
    it('downloads a bounded directory ZIP and empty file', async () => {
        const files = binding('xperts')
        await files.uploadToFolder('folder', { originalname: 'empty.txt', buffer: Buffer.alloc(0) })
        expect((await downloadFiles(await files.download('folder/empty.txt'))).size).toBe(0)
        const archive = await downloadFiles(await files.download('folder'))
        expect(archive.name).toBe('folder.zip')
        expect(Buffer.from(archive.base64, 'base64').subarray(0, 2).toString()).toBe('PK')
    })
})
