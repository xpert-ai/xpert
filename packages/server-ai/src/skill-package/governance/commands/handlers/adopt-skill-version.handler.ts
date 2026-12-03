// A stored version alone is not a release: the publication receipt must identify
// the same artifact. Business Project authorization does not expose engineering data.
import { CommandBus, QueryBus, CommandHandler, type ICommandHandler } from '@nestjs/cqrs'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { z } from 'zod/v3'
import { isDeepStrictEqual } from 'node:util'
import { SKILL_EVOLUTION_TARGET, skillPackageSnapshotSchema } from '@xpert-ai/contracts'
import { CapabilityVersionEntity } from '../../../../agent-evolution/entities/evolution.entities'
import { ReadEvolutionChangeQuery } from '../../../../agent-evolution/queries/index'
import { AdoptManagedProjectSkillCommand } from '../../../../xpert-project/commands/index'
import { XpertProjectAccessService } from '../../../../xpert-project/services/project-access.service'
import { SkillGovernanceService } from '../../skill-governance.service'
import { SkillSnapshotStore } from '../../snapshot-store.service'
import { skillGovernanceError } from '../../skill-governance.errors'
import { skillEvolutionInputSchema } from '../../skill-evolution-input'
import { AdoptSkillVersionCommand } from '../index'

@CommandHandler(AdoptSkillVersionCommand)
export class AdoptSkillVersionHandler implements ICommandHandler<AdoptSkillVersionCommand> {
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly projects: XpertProjectAccessService,
        private readonly files: SkillSnapshotStore,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus,
        @InjectRepository(CapabilityVersionEntity) private readonly versions: Repository<CapabilityVersionEntity>
    ) {}
    async execute({ skillId, input }: AdoptSkillVersionCommand) {
        await this.projects.assertCanEdit(input.projectId)
        const scope = this.governance.scope()
        const skill = await this.governance.skills.findOneBy({ ...scope, id: skillId })
        if (!skill) throw skillGovernanceError('managed_skill_not_found')
        const version = await this.versions.findOneBy({
            ...scope,
            targetId: SKILL_EVOLUTION_TARGET,
            versionId: input.versionId
        })
        if (!version?.sourceCandidateId || version.value.sourceCandidateId !== version.sourceCandidateId)
            throw skillGovernanceError('skill_published_version_not_found')
        const change = await this.queries.execute(
            new ReadEvolutionChangeQuery(scope, version.sourceCandidateId, this.versions.manager)
        )
        if (
            change.targetId !== SKILL_EVOLUTION_TARGET ||
            change.status !== 'published' ||
            skillEvolutionInputSchema.parse(change.candidateInput).skillId !== skillId ||
            change.receipt?.changeId !== version.sourceCandidateId ||
            change.receipt?.resource.resourceId !== version.versionId ||
            change.receipt?.resource.hash !== version.artifactHash ||
            version.artifactHash !== version.value.artifact.hash
        )
            throw skillGovernanceError('skill_published_version_not_found')
        const artifact = version.value.artifact
        const snapshotId = artifact.uri.startsWith('skill-snapshot:')
            ? artifact.uri.slice('skill-snapshot:'.length)
            : ''
        if (!z.string().uuid().safeParse(snapshotId).success)
            throw skillGovernanceError('skill_snapshot_reference_invalid')
        const snapshot = await this.governance.snapshots.findOneBy({ ...scope, id: snapshotId, skillId })
        if (!snapshot || snapshot.artifactHash !== artifact.hash)
            throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        const manifest = skillPackageSnapshotSchema.parse(snapshot.manifest)
        const bundle = await this.files.get(snapshot.artifactHash)
        if (!isDeepStrictEqual(bundle.manifest, manifest))
            throw skillGovernanceError('skill_snapshot_manifest_mismatch')
        return this.commands.execute(
            new AdoptManagedProjectSkillCommand(input.projectId, {
                binding: {
                    skillId,
                    versionId: version.versionId,
                    packageHash: manifest.packageHash,
                    source: manifest.source,
                    adoptionId: input.requestId,
                    revision: input.expectedRevision + 1
                },
                bundle,
                expectedRevision: input.expectedRevision,
                name: skill.name,
                description: skill.description,
                version: version.value.semanticVersion
            })
        )
    }
}
