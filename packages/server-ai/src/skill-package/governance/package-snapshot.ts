// Only allowlisted regular Git blobs enter a runtime package. Content identity is
// independent of a merge commit's identity, but both source SHAs remain recorded.
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
    skillGitSourceSchema,
    skillPackageSnapshotSchema,
    skillSourceManifestSchema,
    type SkillGitSource,
    type SkillPackageSnapshot,
    type SkillRuntimeDependency
} from '@xpert-ai/contracts'

const execute = promisify(execFile)
const MAX_BYTES = 64 * 1024 * 1024
const MAX_FILE_BYTES = 10 * 1024 * 1024
export const skillBytesHash = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export type SkillPackageBytes = { manifest: SkillPackageSnapshot; files: Map<string, Buffer> }
export type SkillDependencyResolver = (source: SkillRuntimeDependency) => Promise<SkillPackageBytes>
export type SkillBlobReader = (path: string) => Promise<{ content: Buffer; executable: boolean }>

export class SkillSnapshotError extends Error {
    constructor(
        readonly code: string,
        readonly file?: string
    ) {
        super(file ? `${code}: ${file}` : code)
    }
}

export function skillPackageHash(files: SkillPackageSnapshot['files'], dependencies: SkillRuntimeDependency[]) {
    return skillBytesHash(
        JSON.stringify({
            // Keep the schema's original field order so existing package hashes remain valid.
            // JSON object insertion order must not change identity across persistence boundaries.
            files: files
                .map(({ path, sha256, size, executable }) => ({ path, sha256, size, executable }))
                .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)),
            dependencies: dependencies
                .map(({ repositoryId, commit, skillPath, mountPath, packageHash }) => ({
                    repositoryId,
                    commit,
                    skillPath,
                    mountPath,
                    packageHash
                }))
                .sort((a, b) => (a.mountPath < b.mountPath ? -1 : a.mountPath > b.mountPath ? 1 : 0))
        })
    )
}

/** Host-only: repositoryRoot is a trusted cache path, never a request parameter. */
export async function extractGitSkillPackage(
    repositoryRoot: string,
    input: SkillGitSource,
    resolveDependency?: SkillDependencyResolver
): Promise<SkillPackageBytes> {
    const source = skillGitSourceSchema.parse(input)
    const git = async (args: string[], limit = MAX_FILE_BYTES + 1024) => {
        try {
            const result = await execute('git', ['--no-replace-objects', '-C', repositoryRoot, ...args], {
                encoding: 'buffer',
                maxBuffer: limit,
                timeout: 30000,
                windowsHide: true
            })
            return result.stdout
        } catch {
            // Git stderr can contain credential-bearing URLs; callers receive a stable code only.
            throw new SkillSnapshotError('skill_git_object_unavailable')
        }
    }
    if ((await git(['cat-file', '-t', source.commit])).toString().trim() !== 'commit')
        throw new SkillSnapshotError('skill_commit_required')
    const tree = await git(['ls-tree', '-rz', source.commit, '--', source.skillPath], MAX_BYTES)
    const blobs = new Map<string, { mode: string; objectId: string; type: string }>()
    for (const line of tree.toString('utf8').split('\0').filter(Boolean)) {
        const match = /^(\d+) (\w+) ([a-f0-9]{40})\t(.+)$/.exec(line)
        if (!match) throw new SkillSnapshotError('skill_invalid_git_tree')
        const [, mode, type, objectId, file] = match
        if (!file.startsWith(`${source.skillPath}/`)) throw new SkillSnapshotError('skill_source_boundary')
        blobs.set(file.slice(source.skillPath.length + 1), { mode, type, objectId })
    }
    const read = async (file: string) => {
        const blob = blobs.get(file)
        if (!blob || blob.type !== 'blob' || !['100644', '100755'].includes(blob.mode))
            throw new SkillSnapshotError('skill_regular_blob_required', file)
        const content = await git(['cat-file', 'blob', blob.objectId])
        if (content.length > MAX_FILE_BYTES) throw new SkillSnapshotError('skill_file_limit', file)
        if (content.subarray(0, 100).toString().startsWith('version https://git-lfs.github.com/spec/v1'))
            throw new SkillSnapshotError('skill_lfs_not_supported', file)
        return { content, executable: blob.mode === '100755' }
    }
    return assembleSkillPackage(source, read, resolveDependency)
}

/** The reader must verify the exact Git object and reject links before returning bytes. */
export async function assembleSkillPackage(
    source: SkillGitSource,
    read: SkillBlobReader,
    resolveDependency?: SkillDependencyResolver
): Promise<SkillPackageBytes> {
    skillGitSourceSchema.parse(source)
    const descriptor = skillSourceManifestSchema.parse(
        JSON.parse((await read('.skill-package.json')).content.toString('utf8'))
    )
    const files = new Map<string, Buffer>()
    const entries: SkillPackageSnapshot['files'] = []
    let total = 0
    const add = (file: string, content: Buffer, executable: boolean) => {
        if (
            files.has(file) ||
            entries.some((entry) => entry.path.startsWith(`${file}/`) || file.startsWith(`${entry.path}/`))
        )
            throw new SkillSnapshotError('skill_duplicate_file', file)
        total += content.length
        if (total > MAX_BYTES || files.size >= 10000) throw new SkillSnapshotError('skill_package_limit')
        files.set(file, content)
        entries.push({ path: file, sha256: skillBytesHash(content), size: content.length, executable })
    }
    for (const file of descriptor.runtimeFiles) {
        const { content, executable } = await read(file)
        add(file, content, executable)
    }
    for (const dependency of descriptor.dependencies) {
        if (!resolveDependency) throw new SkillSnapshotError('skill_dependency_resolver_required')
        const bundle = await resolveDependency(dependency)
        validateSkillPackageBytes(bundle)
        if (
            bundle.manifest.packageHash !== dependency.packageHash ||
            bundle.manifest.source.repositoryId !== dependency.repositoryId ||
            bundle.manifest.source.commit !== dependency.commit ||
            bundle.manifest.source.skillPath !== dependency.skillPath
        )
            throw new SkillSnapshotError('skill_dependency_mismatch', dependency.mountPath)
        for (const file of bundle.manifest.files)
            add(`${dependency.mountPath}/${file.path}`, bundle.files.get(file.path)!, file.executable)
    }
    entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    const manifest = skillPackageSnapshotSchema.parse({
        schemaVersion: 1,
        source,
        files: entries,
        dependencies: descriptor.dependencies,
        packageHash: skillPackageHash(entries, descriptor.dependencies)
    })
    const bundle = { manifest, files }
    validateSkillPackageBytes(bundle)
    return bundle
}

export function validateSkillPackageBytes(bundle: SkillPackageBytes) {
    const manifest = skillPackageSnapshotSchema.parse(bundle.manifest)
    if (
        bundle.files.size !== manifest.files.length ||
        !bundle.files.has('SKILL.md') ||
        new Set(manifest.files.map((file) => file.path)).size !== manifest.files.length
    )
        throw new SkillSnapshotError('skill_file_manifest_mismatch')
    let total = 0
    for (const entry of manifest.files) {
        if (manifest.files.some((file) => file.path !== entry.path && file.path.startsWith(`${entry.path}/`)))
            throw new SkillSnapshotError('skill_file_manifest_mismatch')
        const content = bundle.files.get(entry.path)
        if (!content || content.length !== entry.size || skillBytesHash(content) !== entry.sha256)
            throw new SkillSnapshotError('skill_file_digest_mismatch', entry.path)
        total += entry.size
    }
    if (total > MAX_BYTES) throw new SkillSnapshotError('skill_package_limit')
    if (skillPackageHash(manifest.files, manifest.dependencies) !== manifest.packageHash)
        throw new SkillSnapshotError('skill_package_digest_mismatch')
}
