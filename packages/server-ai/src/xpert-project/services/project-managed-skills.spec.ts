import { getConfig } from '@xpert-ai/server-config'
import { ProjectManagedSkillStore } from './project-managed-skill.store'
import { SkillSnapshotStore } from '../../skill-package/governance/snapshot-store.service'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'node:crypto'
import { chmod, link, mkdtemp, readFile, readdir, rm, stat, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SkillVersionBinding, TXpertProjectSkills } from '@xpert-ai/contracts'
import { VolumeHandle } from '../../shared/volume/volume'
import { readProjectSkillManifest, managedProjectSkillRoot } from '../../shared/volume/project-skill-manifest'
import {
    skillBytesHash,
    skillPackageHash,
    type SkillPackageBytes
} from '../../skill-package/governance/package-snapshot'
import { adoptManagedProjectSkill, verifyManagedProjectSkill } from './project-managed-skills'
import { prepareProjectSkillContext } from './project-skill-context'

let mockDataRoot: string
jest.mock('@xpert-ai/server-config', () => {
    const actual = jest.requireActual('@xpert-ai/server-config')
    return { ...actual, getConfig: jest.fn(actual.getConfig) }
})
describe('current-only managed Project skills and private platform history', () => {
    let root: string, volume: VolumeHandle, store: ProjectManagedSkillStore
    const projectId = randomUUID(),
        tenantId = randomUUID(),
        organizationId = randomUUID()
    const skillId = randomUUID(),
        repositoryId = randomUUID()
    const bundle = (text: string): SkillPackageBytes => {
        const files = new Map([
            ['SKILL.md', Buffer.from('Use references/method.txt')],
            ['references/method.txt', Buffer.from(text)]
        ])
        const entries = [...files].map(([path, content]) => ({
            path,
            sha256: skillBytesHash(content),
            size: content.length,
            executable: false
        }))
        return {
            files,
            manifest: {
                schemaVersion: 1,
                source: { repositoryId, commit: 'a'.repeat(40), skillPath: 'skills/example' },
                files: entries,
                dependencies: [],
                packageHash: skillPackageHash(entries, [])
            }
        }
    }
    const binding = (bytes: SkillPackageBytes, revision: number): SkillVersionBinding => ({
        skillId,
        versionId: `version-${revision}`,
        packageHash: bytes.manifest.packageHash,
        source: bytes.manifest.source,
        adoptionId: randomUUID(),
        revision
    })
    const adopt = (bytes: SkillPackageBytes, ref: SkillVersionBinding) =>
        adoptManagedProjectSkill(
            volume,
            {
                bundle: bytes,
                binding: ref,
                expectedRevision: ref.revision - 1,
                name: 'example',
                description: 'test',
                version: ref.versionId
            },
            store
        )
    const installed = async (): Promise<TXpertProjectSkills> => {
        const manifest = await readProjectSkillManifest(root)
        return {
            total: manifest.items.length,
            items: manifest.items.map((item) => ({
                ...item,
                path: `${managedProjectSkillRoot(item.managedVersion!)}/SKILL.md`
            }))
        }
    }
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'managed-project-skill-'))
        mockDataRoot = await mkdtemp(join(tmpdir(), 'managed-platform-skill-'))
        jest.mocked(getConfig).mockReturnValue({
            ...getConfig(),
            assetOptions: { ...getConfig().assetOptions, dataPath: mockDataRoot }
        })
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        store = new ProjectManagedSkillStore(new SkillSnapshotStore())
        volume = new VolumeHandle({ tenantId, catalog: 'projects', projectId }, root, root, '')
        await volume.writeFile('project.md', 'Project instructions')
        await volume.writeFile('skills/.project-skills.json', JSON.stringify({ version: 1, items: [] }))
    })
    afterEach(async () => {
        jest.restoreAllMocks()
        await rm(root, { recursive: true, force: true })
        await rm(mockDataRoot, { recursive: true, force: true })
    })

    it('keeps only current files through upgrades and rollback, with history outside the workarea', async () => {
        const v1 = bundle('first'),
            v2 = bundle('second'),
            b1 = binding(v1, 1),
            b2 = binding(v2, 2)
        await adopt(v1, b1)
        const run = randomUUID()
        await store.recordExecution(projectId, run, (await installed()).items)
        await adopt(v2, b2)
        expect(await volume.readFile(`skills/${skillId}/references/method.txt`)).toBe('second')
        expect(await readdir(root)).toEqual(expect.arrayContaining(['skills', 'project.md']))
        expect(await readdir(root)).not.toContain('.xpert')
        expect(await readdir(volume.path('skills'))).toEqual(expect.arrayContaining(['.project-skills.json', skillId]))
        expect((await store.readPackage(projectId, b1)).files.get('references/method.txt')!.toString()).toBe('first')
        expect((await store.readExecution(projectId, run))[0].managedVersion).toEqual(b1)
        await expect(store.recordExecution(projectId, run, (await installed()).items)).rejects.toMatchObject({
            response: { code: 'skill_execution_version_changed' }
        })
        await adopt(v1, binding(v1, 3))
        expect(await volume.readFile(`skills/${skillId}/references/method.txt`)).toBe('first')
    })

    it('does not copy managed files into delegated task contexts', async () => {
        const first = bundle('first')
        await adopt(first, binding(first, 1))
        const context = await prepareProjectSkillContext(volume, projectId, randomUUID(), await installed())
        expect(JSON.parse(await volume.readFile(context.path)).skills).toEqual([])
        expect(await readdir(volume.path(context.path.replace('/context.json', '')))).toEqual([
            'context.json',
            'project.md'
        ])
    })

    it('keeps disabled state, deduplicates the same receipt and rejects concurrent adoption', async () => {
        const v1 = bundle('first'),
            v2 = bundle('second'),
            b1 = binding(v1, 1),
            b2 = binding(v2, 2)
        await adopt(v1, b1)
        const manifest = await readProjectSkillManifest(root)
        manifest.items[0].enabled = false
        await volume.writeFile('skills/.project-skills.json', JSON.stringify(manifest))
        await adopt(v2, b2)
        expect((await adopt(v2, b2)).enabled).toBe(false)
        await expect(adopt(v2, binding(v2, 2))).rejects.toMatchObject({
            response: { code: 'skill_adoption_revision_conflict' }
        })
        expect((await installed()).items[0].managedVersion?.adoptionId).toBe(b2.adoptionId)
    })

    it('preserves modified runtime files and refuses additional unlisted files', async () => {
        const v1 = bundle('first'),
            b1 = binding(v1, 1)
        await adopt(v1, b1)
        await volume.writeFile(`${managedProjectSkillRoot(b1)}/references/method.txt`, 'user work')
        await expect(adopt(bundle('second'), binding(bundle('second'), 2))).rejects.toMatchObject({
            response: { code: 'skill_local_changes_preserved' }
        })
        expect(await volume.readFile(`${managedProjectSkillRoot(b1)}/references/method.txt`)).toBe('user work')
        await volume.writeFile(`${managedProjectSkillRoot(b1)}/references/method.txt`, 'first')
        await volume.writeFile(`${managedProjectSkillRoot(b1)}/unlisted.txt`, 'unlisted')
        await expect(
            verifyManagedProjectSkill(volume, b1, await store.readPackage(projectId, b1))
        ).rejects.toMatchObject({
            response: { code: 'skill_local_changes_preserved' }
        })
    })
    it('keeps equal-content releases from different commits independently readable', async () => {
        const first = bundle('same')
        const second = bundle('same')
        second.manifest.source.commit = 'b'.repeat(40)
        const b1 = binding(first, 1),
            b2 = binding(second, 2)
        expect(b1.packageHash).toBe(b2.packageHash)
        await adopt(first, b1)
        await adopt(second, b2)
        expect((await store.readPackage(projectId, b1)).manifest.source.commit).toBe('a'.repeat(40))
        expect((await store.readPackage(projectId, b2)).manifest.source.commit).toBe('b'.repeat(40))
        await adopt(first, binding(first, 3))
    })

    it('serializes competing adoptions so only one expected revision succeeds', async () => {
        const first = bundle('first'),
            second = bundle('second')
        await adopt(first, binding(first, 1))
        const outcomes = await Promise.allSettled([
            adopt(second, binding(second, 2)),
            adopt(second, binding(second, 2))
        ])
        expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1)
        expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toEqual([
            expect.objectContaining({
                reason: expect.objectContaining({
                    response: expect.objectContaining({ code: 'skill_adoption_revision_conflict' })
                })
            })
        ])
    })

    it('keeps the old pointer after a failed publication and safely resumes the same adoption', async () => {
        const first = bundle('first'),
            second = bundle('second'),
            b1 = binding(first, 1),
            b2 = binding(second, 2)
        await adopt(first, b1)
        const write = volume.writeFile.bind(volume)
        const failure = jest.spyOn(volume, 'writeFile').mockImplementation((path, bytes, options) => {
            if (path === 'skills/.project-skills.json') return Promise.reject(new Error('disk unavailable'))
            return write(path, bytes, options)
        })
        await expect(adopt(second, b2)).rejects.toThrow('disk unavailable')
        expect((await installed()).items[0].managedVersion).toEqual(b1)
        expect(await volume.readFile(`skills/${skillId}/references/method.txt`)).toBe('first')
        failure.mockRestore()
        await adopt(second, b2)
        expect((await installed()).items[0].managedVersion).toEqual(b2)
    })

    it('rejects reused receipt IDs and mismatched source packages before modifying the Project', async () => {
        const first = bundle('first'),
            b1 = binding(first, 1)
        await adopt(first, b1)
        await expect(adopt(first, { ...b1, versionId: 'different-release' })).rejects.toMatchObject({
            response: { code: 'skill_adoption_receipt_mismatch' }
        })
        await expect(adopt(first, { ...b1, source: { ...b1.source, commit: 'b'.repeat(40) } })).rejects.toMatchObject({
            response: { code: 'skill_adoption_package_mismatch' }
        })
        expect((await installed()).items[0].managedVersion).toEqual(b1)
    })

    it('restores the complete adopted package after an interrupted file replacement', async () => {
        const first = bundle('first'),
            second = bundle('second'),
            b1 = binding(first, 1),
            b2 = binding(second, 2)
        await adopt(first, b1)
        const write = volume.writeFile.bind(volume)
        let failed = false
        jest.spyOn(volume, 'writeFile').mockImplementation((path, bytes, options) => {
            if (!failed && path === `skills/${skillId}/references/method.txt`) {
                failed = true
                return Promise.reject(new Error('interrupted write'))
            }
            return write(path, bytes, options)
        })
        await expect(adopt(second, b2)).rejects.toThrow('interrupted write')
        await verifyManagedProjectSkill(volume, b1, first)
        expect((await installed()).items[0].managedVersion).toEqual(b1)
        await adopt(second, b2)
        await verifyManagedProjectSkill(volume, b2, second)
    })

    it('preserves an unregistered local skill that has the same identity', async () => {
        await volume.writeFile(`skills/${skillId}/SKILL.md`, 'local authoring')
        const first = bundle('first')
        await expect(adopt(first, binding(first, 1))).rejects.toMatchObject({
            response: { code: 'skill_local_changes_preserved' }
        })
        expect(await volume.readFile(`skills/${skillId}/SKILL.md`)).toBe('local authoring')
        expect((await installed()).items).toEqual([])
    })

    it.each(['symbolic', 'hard'] as const)('rejects a %s link replacing a managed file', async (kind) => {
        const first = bundle('first'),
            b1 = binding(first, 1)
        await adopt(first, b1)
        const file = volume.path(`${managedProjectSkillRoot(b1)}/references/method.txt`)
        await volume.writeFile('shared/copy', 'first')
        await rm(file)
        if (kind === 'symbolic') await symlink(volume.path('shared/copy'), file)
        else await link(volume.path('shared/copy'), file)
        await expect(verifyManagedProjectSkill(volume, b1, await store.readPackage(projectId, b1))).rejects.toThrow()
        expect(await readFile(volume.path('shared/copy'), 'utf8')).toBe('first')
    })

    it('preserves executable modes and rejects mode tampering', async () => {
        const first = bundle('first')
        first.manifest.files[1].executable = true
        first.manifest.packageHash = skillPackageHash(first.manifest.files, [])
        const ref = binding(first, 1)
        await adopt(first, ref)
        const file = volume.path(`skills/${skillId}/references/method.txt`)
        expect((await stat(file)).mode & 0o111).toBeTruthy()
        await chmod(file, 0o644)
        await expect(verifyManagedProjectSkill(volume, ref, first)).rejects.toThrow()
    })

    it('removes superseded files rather than accumulating versions', async () => {
        const first = bundle('first'),
            second = bundle('second')
        await adopt(first, binding(first, 1))
        second.files.delete('references/method.txt')
        second.manifest.files = second.manifest.files.filter((file) => file.path === 'SKILL.md')
        second.manifest.packageHash = skillPackageHash(second.manifest.files, [])
        await adopt(second, binding(second, 2))
        expect(await readdir(volume.path(`skills/${skillId}`))).toEqual(['SKILL.md'])
    })

    it('isolates platform records by project, tenant and organization', async () => {
        const first = bundle('first'),
            ref = binding(first, 1),
            run = randomUUID()
        await adopt(first, ref)
        await store.recordExecution(projectId, run, (await installed()).items)
        await expect(store.readExecution(randomUUID(), run)).rejects.toMatchObject({ code: 'ENOENT' })
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(randomUUID())
        await expect(store.readPackage(projectId, ref)).rejects.toMatchObject({ code: 'ENOENT' })
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(organizationId)
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(randomUUID())
        await expect(store.readExecution(projectId, run)).rejects.toMatchObject({ code: 'ENOENT' })
    })
})
