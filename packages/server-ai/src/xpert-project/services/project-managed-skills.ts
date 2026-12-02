// The workarea contains only the adopted package. Historical bytes live in the
// platform store; failed replacements restore the previous verified package.
import { managedSkillConflict } from './project-managed-skill-errors'
import type { ManagedProjectSkillAdoption } from '../commands/index'
import { skillVersionBindingSchema, type SkillVersionBinding } from '@xpert-ai/contracts'
import { readdir } from 'node:fs/promises'
import { VolumeHandle } from '../../shared/volume/volume'
import { withWorkspaceLock } from '../../shared/volume/workspace-storage-lock'
import {
    PROJECT_SKILL_MANIFEST_PATH,
    readProjectSkillManifest,
    managedProjectSkillRoot
} from '../../shared/volume/project-skill-manifest'
import {
    skillBytesHash,
    validateSkillPackageBytes,
    type SkillPackageBytes
} from '../../skill-package/governance/package-snapshot'
import { ProjectManagedSkillStore } from './project-managed-skill.store'

export async function adoptManagedProjectSkill(
    volume: VolumeHandle,
    input: ManagedProjectSkillAdoption,
    store: ProjectManagedSkillStore
) {
    const binding = skillVersionBindingSchema.parse(input.binding)
    const projectId = volume.scope.projectId!
    validateSkillPackageBytes(input.bundle)
    assertPackageBinding(binding, input.bundle)
    return withWorkspaceLock(
        volume.path(PROJECT_SKILL_MANIFEST_PATH),
        async () => {
            const manifest = await readProjectSkillManifest(volume.serverRoot)
            const previous = manifest.items.find((item) => item.id === binding.skillId)
            const current = previous?.managedVersion
            if (current?.adoptionId === binding.adoptionId) {
                if (JSON.stringify(current) !== JSON.stringify(binding))
                    throw managedSkillConflict('skill_adoption_receipt_mismatch')
                await verifyManagedProjectSkill(volume, current, await store.readPackage(projectId, current))
                return previous!
            }
            if (!previous) {
                try {
                    const local = await VolumeHandle.openExistingFile(volume.serverRoot, `skills/${binding.skillId}`)
                    await local.fileHandle.close()
                    throw managedSkillConflict('skill_local_changes_preserved')
                } catch (error) {
                    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT')
                        throw error
                }
            }
            if (previous && previous.source !== 'managed') throw managedSkillConflict('skill_local_changes_preserved')
            if ((current?.revision ?? 0) !== input.expectedRevision || binding.revision !== input.expectedRevision + 1)
                throw managedSkillConflict('skill_adoption_revision_conflict')
            const previousBundle = current ? await store.readPackage(projectId, current) : undefined
            if (current && previousBundle) await verifyManagedProjectSkill(volume, current, previousBundle)
            await store.putPackage(projectId, binding, input.bundle)
            const root = managedProjectSkillRoot(binding)
            const entry = {
                id: binding.skillId,
                name: input.name,
                description: input.description,
                version: input.version,
                enabled: previous?.enabled ?? true,
                source: 'managed' as const,
                managedVersion: binding
            }
            try {
                // Remove superseded files too, including paths that change from a directory to a file.
                if (current) await removePackage(volume, root)
                await writePackage(volume, root, input.bundle)
                await verifyManagedProjectSkill(volume, binding, input.bundle)
                await volume.writeFile(
                    PROJECT_SKILL_MANIFEST_PATH,
                    JSON.stringify({
                        version: 1,
                        items: [...manifest.items.filter((item) => item.id !== binding.skillId), entry]
                    })
                )
            } catch (error) {
                await removePackage(volume, root)
                if (previousBundle) await writePackage(volume, root, previousBundle)
                throw error
            }
            return entry
        },
        5000
    )
}

async function removePackage(volume: VolumeHandle, root: string) {
    try {
        await volume.deleteFile(root)
    } catch (error) {
        if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error
    }
}

async function writePackage(volume: VolumeHandle, root: string, bundle: SkillPackageBytes) {
    for (const file of bundle.manifest.files) {
        const path = `${root}/${file.path}`
        await volume.writeFile(path, bundle.files.get(file.path)!, { createOnly: true })
        const opened = await VolumeHandle.openFileSnapshot(volume.serverRoot, path, { followSymlink: false })
        try {
            await opened.fileHandle.chmod(file.executable ? 0o755 : 0o644)
        } finally {
            await opened.fileHandle.close()
        }
    }
}

export async function verifyManagedProjectSkill(
    volume: VolumeHandle,
    binding: SkillVersionBinding,
    bundle: SkillPackageBytes
) {
    validateSkillPackageBytes(bundle)
    assertPackageBinding(binding, bundle)
    const root = managedProjectSkillRoot(binding)
    const found: string[] = []
    const walk = async (directory: string) => {
        const opened = await VolumeHandle.openExistingFile(volume.serverRoot, directory, {
            boundaryRoot: volume.serverRoot
        })
        try {
            if (!opened.fileStat.isDirectory() || opened.volumeRelativePath !== directory)
                throw managedSkillConflict('skill_local_changes_preserved')
            for (const entry of await readdir(opened.descriptorPath, { withFileTypes: true })) {
                if (entry.isDirectory()) await walk(`${directory}/${entry.name}`)
                else if (entry.isFile()) found.push(`${directory}/${entry.name}`.slice(root.length + 1))
                else throw managedSkillConflict('skill_local_changes_preserved')
                if (found.length > 10000) throw managedSkillConflict('skill_package_limit')
            }
        } finally {
            await opened.fileHandle.close()
        }
    }
    await walk(root)
    if (JSON.stringify(found.sort()) !== JSON.stringify(bundle.manifest.files.map((file) => file.path).sort()))
        throw managedSkillConflict('skill_local_changes_preserved')
    for (const file of bundle.manifest.files) {
        const path = `${root}/${file.path}`
        const opened = await VolumeHandle.openFileSnapshot(volume.serverRoot, path, { followSymlink: false })
        try {
            if (
                opened.volumeRelativePath !== path ||
                !opened.fileStat.isFile() ||
                opened.fileStat.nlink !== 1 ||
                opened.fileStat.size !== file.size ||
                Boolean(opened.fileStat.mode & 0o111) !== file.executable ||
                skillBytesHash(await opened.fileHandle.readFile()) !== file.sha256
            )
                throw managedSkillConflict('skill_local_changes_preserved')
        } finally {
            await opened.fileHandle.close()
        }
    }
}

function assertPackageBinding(binding: SkillVersionBinding, bundle: SkillPackageBytes) {
    const { manifest } = bundle
    if (
        manifest.packageHash !== binding.packageHash ||
        manifest.source.repositoryId !== binding.source.repositoryId ||
        manifest.source.commit !== binding.source.commit ||
        manifest.source.skillPath !== binding.source.skillPath
    )
        throw managedSkillConflict('skill_adoption_package_mismatch')
}
