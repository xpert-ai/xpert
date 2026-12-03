import type {
    SkillGitSource,
    SkillPackageSnapshot,
    SkillFeedbackInput,
    SkillTriageInput,
    SkillEvaluationSuiteInput,
    GitChangeRequest,
    SkillDeliveryAttempt,
    SkillRequestDeliveryHistory,
    SkillVerificationInput,
    ProjectPipelineParticipantUpdate
} from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { Column, Entity, Index } from 'typeorm'

/** Domain identity and source mapping; Evolution owns publication state and versions. */
@Entity('managed_skill')
@Index(['tenantId', 'organizationId', 'engineeringProjectId'], { unique: true })
@Index(['tenantId', 'organizationId', 'repositoryId', 'skillPath'], { unique: true })
export class ManagedSkill extends TenantOrganizationBaseEntity {
    @Column('uuid') engineeringProjectId: string
    @Column('uuid') repositoryId: string
    @Column('varchar') skillPath: string
    @Column('varchar') name: string
    @Column('text') description: string
    @Column('uuid') maintainerId: string
    @Column('jsonb') reviewerIds: string[]
    @Column('jsonb') source: SkillGitSource
    @Column('int') revision: number
    @Column({ type: 'varchar', nullable: true }) publishedVersionId: string | null
    @Column({ type: 'uuid', nullable: true }) draftSnapshotId: string | null
    @Column({ type: 'uuid', nullable: true }) evaluationSuiteId: string | null
    @Column({ type: 'jsonb', nullable: true }) changeRequest: GitChangeRequest | null
    /** @deprecated Retained for reading historical GitHub candidates; new writes use changeRequest. */
    @Column({ type: 'int', nullable: true }) pullRequest: number | null
    @Column({ type: 'varchar', nullable: true }) pullRequestUrl: string | null
}

/** Immutable manifest retained separately from optional rebuildable execution copies. */
@Entity('managed_skill_snapshot')
@Index(['tenantId', 'organizationId', 'artifactHash'], { unique: true })
export class ManagedSkillSnapshot extends TenantOrganizationBaseEntity {
    @Column('uuid') skillId: string
    @Column('varchar') artifactHash: string
    @Column('jsonb') manifest: SkillPackageSnapshot
}

@Entity('skill_improvement_request')
@Index(['tenantId', 'organizationId', 'submittedById', 'requestKey'], { unique: true })
@Index(['tenantId', 'organizationId', 'projectId', 'skillId'])
export class SkillImprovementRequest extends TenantOrganizationBaseEntity {
    // JSON defaults let schema-sync compare values; SQL expressions caused repeated ALTER DEFAULT statements.
    @Column({ type: 'jsonb', default: [] })
    deliveryAttempts: SkillDeliveryAttempt[]
    @Column({ type: 'jsonb', default: [] })
    deliveryHistory: SkillRequestDeliveryHistory[]
    @Column('uuid') submittedById: string
    @Column('varchar') requestKey: string
    @Column('uuid') projectId: string
    @Column('uuid') skillId: string
    @Column('jsonb') feedback: SkillFeedbackInput
    @Column('int') revision: number
    @Column({ type: 'jsonb', nullable: true }) triage: SkillTriageInput | null
    @Column({ type: 'varchar', nullable: true }) changeId: string | null
    @Column({ type: 'uuid', nullable: true }) verificationExecutionId: string | null
    @Column({ type: 'varchar', nullable: true }) adoptionChoice: 'defer' | 'adopt' | null
    @Column({ type: 'varchar', nullable: true }) adoptedVersionId: string | null
    @Column({ type: 'timestamptz', nullable: true }) adoptedAt: Date | null
    @Column({ type: 'jsonb', nullable: true }) verification: SkillVerificationInput | null
}

@Entity('managed_skill_evaluation_suite')
@Index(['tenantId', 'organizationId', 'skillId', 'requestId'], { unique: true })
export class ManagedSkillEvaluationSuite extends TenantOrganizationBaseEntity {
    @Column('uuid') skillId: string
    @Column('uuid') requestId: string
    @Column('uuid') evaluatorId: string
    @Column('varchar') hash: string
    @Column('jsonb') specification: SkillEvaluationSuiteInput
}

@Entity('managed_skill_author_operation')
@Index(['tenantId', 'organizationId', 'skillId', 'requestId'], { unique: true })
export class ManagedSkillAuthorOperation extends TenantOrganizationBaseEntity {
    @Column('uuid') skillId: string
    @Column('uuid') requestId: string
    @Column('varchar') inputHash: string
    @Column('uuid') snapshotId: string
    @Column('int') revision: number
    @Column({ type: 'jsonb', nullable: true }) changeRequest: GitChangeRequest | null
    /** @deprecated Retained for idempotent replay of historical GitHub operations. */
    @Column({ type: 'int', nullable: true }) pullRequest: number | null
    @Column({ type: 'varchar', nullable: true }) pullRequestUrl: string | null
}

/** Idempotent responsibility edits; never approvals or execution records. */
@Entity('managed_skill_participant_operation')
@Index(['tenantId', 'organizationId', 'requestId'], { unique: true })
export class ManagedSkillParticipantOperation extends TenantOrganizationBaseEntity {
    @Column('uuid') skillId: string
    @Column('uuid') requestId: string
    @Column('uuid') actorId: string
    @Column('varchar') inputHash: string
    @Column('jsonb') change: ProjectPipelineParticipantUpdate
    @Column('jsonb') previousIds: string[]
}

export const SKILL_GOVERNANCE_ENTITIES = [
    ManagedSkill,
    ManagedSkillSnapshot,
    SkillImprovementRequest,
    ManagedSkillEvaluationSuite,
    ManagedSkillAuthorOperation,
    ManagedSkillParticipantOperation
]
