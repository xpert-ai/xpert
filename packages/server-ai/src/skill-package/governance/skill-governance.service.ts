// Registration binds an engineering Project to an exact Git package. It neither
// publishes a release nor changes an Agent workarea. Snapshot bytes stay private.
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { In, IsNull, ILike, Repository } from 'typeorm'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v3'
import {
    SKILL_ENGINEERING_PROJECT_TYPE,
    skillPackageSnapshotSchema,
    type RegisterManagedSkill,
    type EvolutionArtifactRef
} from '@xpert-ai/contracts'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { SkillGitSourceService } from './skill-git-source.service'
import { ManagedSkill, ManagedSkillSnapshot } from './skill-governance.entities'
import { SkillSnapshotStore } from './snapshot-store.service'
import type { SkillPackageBytes } from './package-snapshot'
import type { ManagedSkillCatalogQuery } from './skill-governance.schema'
import { skillGovernanceError } from './skill-governance.errors'

const actorSchema = z.object({
    tenantId: z.string().uuid(),
    organizationId: z.string().uuid(),
    userId: z.string().uuid()
})

@Injectable()
export class SkillGovernanceService {
    constructor(
        @InjectRepository(ManagedSkill) readonly skills: Repository<ManagedSkill>,
        @InjectRepository(ManagedSkillSnapshot) readonly snapshots: Repository<ManagedSkillSnapshot>,
        @InjectRepository(XpertProjectMembership) private readonly members: Repository<XpertProjectMembership>,
        private readonly projects: XpertProjectAccessService,
        private readonly accessRuntime: ProjectAccessRuntimeService,
        private readonly git: SkillGitSourceService,
        private readonly files: SkillSnapshotStore
    ) {}

    identity() {
        const parsed = actorSchema.safeParse({
            tenantId: RequestContext.currentTenantId(),
            organizationId: RequestContext.getOrganizationId(),
            userId: RequestContext.currentUserId()
        })
        if (!parsed.success) throw skillGovernanceError('skill_governance_identity_required')
        return {
            tenantId: parsed.data.tenantId,
            organizationId: parsed.data.organizationId,
            userId: parsed.data.userId
        }
    }

    scope() {
        const { tenantId, organizationId } = this.identity()
        return { tenantId, organizationId }
    }

    async get(skillId: string, access: 'read' | 'edit' | 'manage' = 'read') {
        const skill = await this.skills.findOneBy({ ...this.scope(), id: skillId })
        if (!skill) throw skillGovernanceError('managed_skill_not_found')
        if (access === 'manage') await this.projects.assertCanManage(skill.engineeringProjectId)
        else if (access === 'edit') await this.projects.assertCanEdit(skill.engineeringProjectId)
        else await this.projects.assertCanRead(skill.engineeringProjectId)
        return skill
    }

    async catalog({ page, pageSize, search }: ManagedSkillCatalogQuery) {
        const ids = (await this.accessRuntime.listReadable({ actor: this.identity() })).map((item) => item.projectId)
        if (!ids.length) return { items: [], total: 0, page, pageSize }
        const scope = { ...this.scope(), engineeringProjectId: In(ids) }
        const [rows, total] = await this.skills.findAndCount({
            where: search
                ? [
                      { ...scope, name: ILike(`%${search}%`) },
                      { ...scope, description: ILike(`%${search}%`) }
                  ]
                : scope,
            order: { createdAt: 'DESC', id: 'ASC' },
            skip: (page - 1) * pageSize,
            take: pageSize
        })
        return { items: rows.map((row) => this.summary(row)), total, page, pageSize }
    }

    summary(skill: ManagedSkill) {
        return {
            id: skill.id,
            name: skill.name,
            description: skill.description,
            engineeringProjectId: skill.engineeringProjectId,
            maintainerId: skill.maintainerId,
            revision: skill.revision,
            evaluationSuiteId: skill.evaluationSuiteId,
            publishedVersionId: skill.publishedVersionId,
            source: skill.source,
            changeRequest: skill.changeRequest,
            pullRequestUrl: skill.pullRequestUrl
        }
    }

    /** Register validated input after Project management authorization; an existing binding is read-only. */
    async register(input: RegisterManagedSkill) {
        const actor = this.identity(),
            scope = this.scope()
        const { project } = await this.projects.assertCanManage(input.engineeringProjectId)
        this.assertEngineeringProject(project)
        const existing = await this.skills.findOneBy({ ...scope, engineeringProjectId: project.id })
        if (existing) return this.existingRegistration(existing, input)
        const reviewers = [...new Set(input.reviewerIds)]
        if (reviewers.includes(actor.userId)) throw skillGovernanceError('skill_independent_reviewer_required')
        const assertReviewers = async (repository: Repository<XpertProjectMembership>, ownerId: string) => {
            const members = await repository.find({
                where: { ...scope, projectId: project.id, userId: In(reviewers), removedAt: IsNull() }
            })
            if (reviewers.some((id) => id !== ownerId && !members.some((member) => member.userId === id)))
                throw skillGovernanceError('skill_reviewer_project_membership_required')
        }
        await assertReviewers(this.members, project.ownerId)
        const bundle = await this.git.snapshot(input.source)
        try {
            return await this.skills.manager.transaction(async (manager) => {
                // Serialize same-Project registration even before a skill row exists.
                const lockedProject = await manager.getRepository(XpertProject).findOne({
                    where: { ...scope, id: project.id },
                    lock: { mode: 'pessimistic_write' }
                })
                this.assertEngineeringProject(lockedProject)
                await this.projects.assertCanManage(project.id)
                await assertReviewers(manager.getRepository(XpertProjectMembership), lockedProject.ownerId)
                const repository = manager.getRepository(ManagedSkill)
                const prior = await repository.findOneBy({ ...scope, engineeringProjectId: project.id })
                if (prior) return this.existingRegistration(prior, input)
                const skill = await repository.save(
                    repository.create({
                        ...scope,
                        engineeringProjectId: project.id,
                        repositoryId: input.source.repositoryId,
                        skillPath: input.source.skillPath,
                        source: input.source,
                        name: input.name,
                        description: input.description,
                        maintainerId: actor.userId,
                        reviewerIds: reviewers,
                        revision: 1,
                        publishedVersionId: null,
                        draftSnapshotId: null,
                        evaluationSuiteId: null,
                        changeRequest: null,
                        pullRequest: null,
                        pullRequestUrl: null
                    })
                )
                const snapshot = await this.saveSnapshot(skill.id, bundle, manager.getRepository(ManagedSkillSnapshot))
                await repository.update({ ...scope, id: skill.id }, { draftSnapshotId: snapshot.id })
                return this.summary(skill)
            })
        } catch (error) {
            if (error && typeof error === 'object' && 'code' in error && error.code === '23505')
                throw skillGovernanceError('skill_project_already_bound')
            throw error
        }
    }

    private assertEngineeringProject(project: XpertProject | null) {
        if (
            !project ||
            project.applicationKey !== SKILL_ENGINEERING_PROJECT_TYPE.applicationKey ||
            project.projectTypeKey !== SKILL_ENGINEERING_PROJECT_TYPE.projectTypeKey
        )
            throw skillGovernanceError('skill_engineering_project_required')
    }

    private existingRegistration(skill: ManagedSkill, input: RegisterManagedSkill) {
        if (skill.repositoryId !== input.source.repositoryId || skill.skillPath !== input.source.skillPath)
            throw skillGovernanceError('skill_project_already_bound')
        return this.summary(skill)
    }

    /** Internal persistence helper: callers authorize the owning operation and may supply its transaction. */
    async saveSnapshot(skillId: string, bundle: SkillPackageBytes, repository = this.snapshots) {
        const artifactHash = await this.files.put(bundle)
        const prior = await repository.findOneBy({ ...this.scope(), artifactHash })
        if (prior) {
            if (prior.skillId !== skillId) throw skillGovernanceError('skill_snapshot_identity_conflict')
            return prior
        }
        return repository.save(repository.create({ ...this.scope(), skillId, artifactHash, manifest: bundle.manifest }))
    }

    artifact(snapshot: ManagedSkillSnapshot): EvolutionArtifactRef {
        return {
            uri: `skill-snapshot:${snapshot.id}`,
            hash: snapshot.artifactHash,
            schemaVersion: '1',
            mediaType: 'application/json'
        }
    }

    async snapshot(skillId: string, snapshotId: string) {
        await this.get(skillId)
        const row = await this.snapshots.findOneBy({ ...this.scope(), id: snapshotId, skillId })
        if (!row) throw skillGovernanceError('skill_snapshot_not_found')
        row.manifest = skillPackageSnapshotSchema.parse(row.manifest)
        const bundle = await this.files.get(row.artifactHash)
        if (!isDeepStrictEqual(bundle.manifest, row.manifest))
            throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        return { row, bundle }
    }

    async fromArtifact(skillId: string, artifact: EvolutionArtifactRef) {
        const prefix = 'skill-snapshot:'
        if (!artifact.uri.startsWith(prefix) || !z.string().uuid().safeParse(artifact.uri.slice(prefix.length)).success)
            throw skillGovernanceError('skill_snapshot_reference_invalid')
        const snapshot = await this.snapshot(skillId, artifact.uri.slice(prefix.length))
        if (snapshot.row.artifactHash !== artifact.hash) throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        return snapshot
    }
}
