import { execFile } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { extractGitSkillPackage, validateSkillPackageBytes, skillPackageHash, skillBytesHash } from './package-snapshot'

const execute = promisify(execFile)
const repositoryId = '17e5961d-51b2-413c-a83a-36d6247215f1'

it('keeps existing schema-ordered hashes stable across JSON property reordering', () => {
    const file = { path: 'SKILL.md', sha256: 'a'.repeat(64), size: 10, executable: false }
    const dependency = {
        repositoryId,
        commit: 'b'.repeat(40),
        skillPath: 'common',
        mountPath: 'dependencies/common',
        packageHash: 'c'.repeat(64)
    }
    const existing = skillBytesHash(JSON.stringify({ files: [file], dependencies: [dependency] }))
    expect(skillPackageHash([file], [dependency])).toBe(existing)
    expect(
        skillPackageHash(
            [{ executable: file.executable, size: file.size, sha256: file.sha256, path: file.path }],
            [
                {
                    packageHash: dependency.packageHash,
                    mountPath: dependency.mountPath,
                    skillPath: dependency.skillPath,
                    commit: dependency.commit,
                    repositoryId
                }
            ]
        )
    ).toBe(existing)
})

describe('immutable Git skill packages', () => {
    let root: string
    const git = async (...args: string[]) => (await execute('git', ['-C', root, ...args])).stdout.trim()
    const commit = async () => {
        await git('add', '.')
        await git(
            '-c',
            'user.name=Skill acceptance',
            '-c',
            'user.email=acceptance@example.invalid',
            'commit',
            '-qm',
            'fixture'
        )
        return git('rev-parse', 'HEAD')
    }
    const descriptor = async (runtimeFiles: string[]) =>
        writeFile(
            join(root, 'skill/.skill-package.json'),
            JSON.stringify({ schemaVersion: 1, runtimeFiles, dependencies: [] })
        )
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'skill-snapshot-'))
        await git('init', '-q')
        await mkdir(join(root, 'skill/references'), { recursive: true })
        await writeFile(
            join(root, 'skill/SKILL.md'),
            '---\nname: example\ndescription: example task\n---\nSee references/method.md'
        )
        await writeFile(join(root, 'skill/references/method.md'), 'v1 method')
        await writeFile(join(root, 'skill/private-evaluation.json'), '{"answer":"hidden"}')
        await descriptor(['SKILL.md', 'references/method.md'])
    })
    afterEach(async () => rm(root, { recursive: true, force: true }))

    it('pins every file to the exact commit and excludes unlisted evaluation assets', async () => {
        const sha = await commit()
        const first = await extractGitSkillPackage(root, { repositoryId, commit: sha, skillPath: 'skill' })
        await writeFile(join(root, 'skill/references/method.md'), 'v2 method')
        const secondSha = await commit()
        const repeated = await extractGitSkillPackage(root, { repositoryId, commit: sha, skillPath: 'skill' })
        const next = await extractGitSkillPackage(root, { repositoryId, commit: secondSha, skillPath: 'skill' })
        expect([...first.files.keys()]).toEqual(['SKILL.md', 'references/method.md'])
        expect(first.manifest).toEqual(repeated.manifest)
        expect(next.manifest.packageHash).not.toBe(first.manifest.packageHash)
        expect(repeated.files.get('references/method.md')?.toString()).toBe('v1 method')
    })

    it('rejects branches, traversal, symlinks and missing resources', async () => {
        const sha = await commit()
        await expect(
            extractGitSkillPackage(root, { repositoryId, commit: 'HEAD', skillPath: 'skill' })
        ).rejects.toThrow()
        await expect(
            extractGitSkillPackage(root, { repositoryId, commit: sha, skillPath: '../skill' })
        ).rejects.toThrow()
        await symlink('../private-evaluation.json', join(root, 'skill/references/link.md'))
        await descriptor(['SKILL.md', 'references/link.md'])
        await expect(
            extractGitSkillPackage(root, { repositoryId, commit: await commit(), skillPath: 'skill' })
        ).rejects.toThrow('skill_regular_blob_required')
        await descriptor(['SKILL.md', 'missing.txt'])
        await expect(
            extractGitSkillPackage(root, { repositoryId, commit: await commit(), skillPath: 'skill' })
        ).rejects.toThrow('skill_regular_blob_required')
    })

    it('detects modified or added cached files before distribution', async () => {
        const source = { repositoryId, commit: await commit(), skillPath: 'skill' }
        const bundle = await extractGitSkillPackage(root, source)
        bundle.files.set('SKILL.md', Buffer.from('tampered'))
        expect(() => validateSkillPackageBytes(bundle)).toThrow('skill_file_digest_mismatch')
        bundle.files.set('hidden.json', Buffer.from('unlisted'))
        expect(() => validateSkillPackageBytes(bundle)).toThrow('skill_file_manifest_mismatch')
    })

    it('retains content identity when a merge changes only commit ancestry', async () => {
        const sha = await commit()
        await git(
            '-c',
            'user.name=Skill acceptance',
            '-c',
            'user.email=acceptance@example.invalid',
            'commit',
            '--allow-empty',
            '-qm',
            'merge receipt'
        )
        const first = await extractGitSkillPackage(root, { repositoryId, commit: sha, skillPath: 'skill' })
        const second = await extractGitSkillPackage(root, {
            repositoryId,
            commit: await git('rev-parse', 'HEAD'),
            skillPath: 'skill'
        })
        expect(second.manifest.source.commit).not.toBe(first.manifest.source.commit)
        expect(second.manifest.packageHash).toBe(first.manifest.packageHash)
    })
})
