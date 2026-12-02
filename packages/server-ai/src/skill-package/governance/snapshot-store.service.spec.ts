import { chmod, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assembleSkillPackage, type SkillPackageBytes } from './package-snapshot'
import { SkillSnapshotStore } from './snapshot-store.service'

let mockRoot: string
let mockTenant: string
let mockOrganization: string
jest.mock('@xpert-ai/server-config', () => ({ getConfig: () => ({ assetOptions: { dataPath: mockRoot } }) }))
jest.mock('@xpert-ai/plugin-sdk', () => ({
    RequestContext: {
        currentTenantId: () => mockTenant,
        getOrganizationId: () => mockOrganization
    }
}))

const tenant = '17e5961d-51b2-413c-a83a-36d6247215f1'
const organization = '27e5961d-51b2-413c-a83a-36d6247215f1'
const other = '37e5961d-51b2-413c-a83a-36d6247215f1'
const fixture = (commit = 'a'.repeat(40)) =>
    assembleSkillPackage({ repositoryId: other, commit, skillPath: 'skills/example' }, async (path) => ({
        content: Buffer.from(
            path === '.skill-package.json'
                ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'], dependencies: [] })
                : '---\nname: example\ndescription: Example skill\n---\nUse verified input.'
        ),
        executable: false
    }))

describe('scoped immutable skill snapshot storage', () => {
    let store: SkillSnapshotStore
    let bundle: SkillPackageBytes
    const storageRoot = () => join(mockRoot, 'managed-skills', mockTenant, mockOrganization, 'snapshots')
    const bundlePath = (hash: string) => join(storageRoot(), hash, 'bundle.json')

    beforeEach(async () => {
        mockRoot = await mkdtemp(join(tmpdir(), 'skill-store-'))
        mockTenant = tenant
        mockOrganization = organization
        store = new SkillSnapshotStore()
        bundle = await fixture()
    })
    afterEach(async () => rm(mockRoot, { recursive: true, force: true }))

    it('reuses an exact snapshot across concurrent writes and leaves no staging directories', async () => {
        const [first, second] = await Promise.all([store.put(bundle), store.put(bundle)])
        expect(first).toBe(second)
        await expect(store.get(first)).resolves.toEqual(bundle)
        await expect(readdir(storageRoot())).resolves.toEqual([first])
        expect(await store.put(bundle)).toBe(first)
    })

    it('retains separate source provenance for identical content from different commits', async () => {
        const next = await fixture('b'.repeat(40))
        expect(next.manifest.packageHash).toBe(bundle.manifest.packageHash)
        const firstHash = await store.put(bundle)
        const nextHash = await store.put(next)
        expect(firstHash).not.toBe(nextHash)
        expect((await store.get(firstHash)).manifest.source.commit).toBe('a'.repeat(40))
        expect((await store.get(nextHash)).manifest.source.commit).toBe('b'.repeat(40))
    })

    it('keeps artifact identity stable when typed JSON properties arrive in a different order', async () => {
        const firstHash = store.artifactHash(bundle)
        const { manifest } = bundle
        const reordered: SkillPackageBytes = {
            files: bundle.files,
            manifest: {
                packageHash: manifest.packageHash,
                dependencies: manifest.dependencies,
                files: manifest.files.map(({ path, sha256, size, executable }) => ({ executable, size, sha256, path })),
                source: {
                    skillPath: manifest.source.skillPath,
                    commit: manifest.source.commit,
                    repositoryId: manifest.source.repositoryId
                },
                schemaVersion: 1
            }
        }
        expect(await store.put(reordered)).toBe(firstHash)
        expect(await store.get(firstHash)).toEqual(bundle)
        expect(await store.put(bundle)).toBe(firstHash)
    })

    it('resolves storage using the current tenant and organization for every read', async () => {
        const hash = await store.put(bundle)
        mockOrganization = other
        await expect(store.get(hash)).rejects.toThrow('skill_snapshot_missing')
        mockOrganization = organization
        mockTenant = other
        await expect(store.get(hash)).rejects.toThrow('skill_snapshot_missing')
        mockTenant = tenant
        await expect(store.get(hash)).resolves.toEqual(bundle)
    })

    it('rejects a corrupted cache hit instead of distributing or overwriting it', async () => {
        const hash = await store.put(bundle)
        const path = bundlePath(hash)
        const corrupted = JSON.stringify({
            manifest: bundle.manifest,
            files: [{ path: 'SKILL.md', base64: Buffer.from('tampered').toString('base64') }]
        })
        await chmod(path, 0o600)
        await writeFile(path, corrupted)
        await expect(store.get(hash)).rejects.toThrow('skill_file_digest_mismatch')
        await expect(store.put(bundle)).rejects.toThrow('skill_file_digest_mismatch')
        expect(await readFile(path, 'utf8')).toBe(corrupted)
    })

    it('rejects a linked bundle and traversal in an artifact identifier', async () => {
        const hash = await store.put(bundle)
        const path = bundlePath(hash)
        const outside = join(mockRoot, 'outside.json')
        await rename(path, outside)
        await symlink(outside, path)
        await expect(store.get(hash)).rejects.toThrow('skill_snapshot_unavailable')
        await expect(store.get('../outside.json')).rejects.toThrow()
    })
})
