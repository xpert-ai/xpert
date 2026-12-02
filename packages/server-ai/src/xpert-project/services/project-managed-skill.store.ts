// Version bytes and execution references belong to platform storage, outside any
// Agent-mounted volume. Callers authorize Project access before using this store.
import { Injectable } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { getConfig } from '@xpert-ai/server-config'
import { skillVersionBindingSchema, type SkillVersionBinding, type TXpertProjectSkills } from '@xpert-ai/contracts'
import { join } from 'node:path'
import { z } from 'zod/v3'
import { VolumeHandle } from '../../shared/volume/volume'
import { withWorkspaceLock } from '../../shared/volume/workspace-storage-lock'
import { SkillSnapshotStore } from '../../skill-package/governance/snapshot-store.service'
import type { SkillPackageBytes } from '../../skill-package/governance/package-snapshot'
import { managedSkillConflict } from './project-managed-skill-errors'

const summarySchema = z.object({
    id: z.string().uuid(),
    name: z.string(),
    path: z.string(),
    enabled: z.boolean(),
    source: z.literal('managed'),
    version: z.string().optional(),
    description: z.string().optional(),
    managedVersion: skillVersionBindingSchema
})
const executionSchema = z.object({
    projectId: z.string().uuid(),
    executionId: z.string().uuid(),
    skills: z.array(summarySchema)
})
const adoptionSchema = z.object({
    binding: skillVersionBindingSchema,
    artifactHash: z.string().regex(/^[a-f0-9]{64}$/)
})

@Injectable()
export class ProjectManagedSkillStore {
    constructor(private readonly snapshots: SkillSnapshotStore) {}

    private async volume(projectId: string) {
        const tenantId = z.string().uuid().parse(RequestContext.currentTenantId())
        const organizationId = z.string().uuid().parse(RequestContext.getOrganizationId())
        z.string().uuid().parse(projectId)
        const root = join(
            getConfig().assetOptions.dataPath,
            'managed-skills',
            tenantId,
            organizationId,
            'projects',
            projectId
        )
        return new VolumeHandle(
            { tenantId, organizationId, catalog: 'projects', projectId },
            root,
            root,
            ''
        ).ensureRoot()
    }

    async putPackage(projectId: string, binding: SkillVersionBinding, bundle: SkillPackageBytes) {
        const checked = skillVersionBindingSchema.parse(binding)
        const artifactHash = await this.snapshots.put(bundle)
        const volume = await this.volume(projectId)
        const path = `adoptions/${checked.adoptionId}.json`
        await volume.writeFile(path, JSON.stringify({ binding: checked, artifactHash }), { createOnly: true })
        const receipt = adoptionSchema.parse(JSON.parse(await volume.readFile(path)))
        if (JSON.stringify(receipt.binding) !== JSON.stringify(checked) || receipt.artifactHash !== artifactHash)
            throw managedSkillConflict('skill_adoption_receipt_mismatch')
    }

    async readPackage(projectId: string, binding: SkillVersionBinding) {
        const checked = skillVersionBindingSchema.parse(binding)
        const volume = await this.volume(projectId)
        const receipt = adoptionSchema.parse(JSON.parse(await volume.readFile(`adoptions/${checked.adoptionId}.json`)))
        if (JSON.stringify(receipt.binding) !== JSON.stringify(checked))
            throw managedSkillConflict('skill_adoption_receipt_mismatch')
        return this.snapshots.get(receipt.artifactHash)
    }

    /** Record references only. Resuming after an adopted version changes requires a new execution. */
    async recordExecution(projectId: string, executionId: string, skills: TXpertProjectSkills['items']) {
        const current = executionSchema.parse({ projectId, executionId, skills })
        const volume = await this.volume(projectId)
        const path = `executions/${executionId}.json`
        await VolumeHandle.ensureDirectory(volume.serverRoot, 'executions', volume.serverRoot)
        return withWorkspaceLock(
            volume.path(path),
            async () => {
                let previous: TXpertProjectSkills['items'] = []
                try {
                    previous = await this.readExecution(projectId, executionId)
                } catch (error) {
                    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT')
                        throw error
                }
                for (const skill of current.skills) {
                    const recorded = previous.find((item) => item.id === skill.id)
                    if (recorded && JSON.stringify(recorded.managedVersion) !== JSON.stringify(skill.managedVersion))
                        throw managedSkillConflict('skill_execution_version_changed')
                }
                const merged = [
                    ...previous,
                    ...current.skills.filter((skill) => !previous.some((item) => item.id === skill.id))
                ]
                if (merged.length !== previous.length || !previous.length)
                    await volume.writeFile(path, JSON.stringify({ ...current, skills: merged }))
            },
            5000
        )
    }

    /** Read historical references without materializing packages or creating evidence. */
    async readExecution(projectId: string, executionId: string): Promise<TXpertProjectSkills['items']> {
        z.string().uuid().parse(executionId)
        const volume = await this.volume(projectId)
        const record = executionSchema.parse(JSON.parse(await volume.readFile(`executions/${executionId}.json`)))
        if (
            record.projectId !== projectId ||
            record.executionId !== executionId ||
            record.skills.some(
                (skill) => skill.id !== skill.managedVersion.skillId || skill.path !== `skills/${skill.id}/SKILL.md`
            )
        )
            throw managedSkillConflict('skill_adoption_identity_mismatch')
        return record.skills.map((skill) => ({
            ...skill,
            id: skill.id,
            name: skill.name,
            path: skill.path,
            enabled: skill.enabled,
            source: 'managed' as const
        }))
    }
}
