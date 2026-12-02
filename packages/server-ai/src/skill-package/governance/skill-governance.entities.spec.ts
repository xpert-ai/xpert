import { governanceDataSource } from './skill-governance.test-fixture'
import {
    ManagedSkill,
    ManagedSkillAuthorOperation,
    ManagedSkillParticipantOperation,
    SkillImprovementRequest,
    SKILL_GOVERNANCE_ENTITIES
} from './skill-governance.entities'

describe('Skill governance persistence metadata', () => {
    const db = governanceDataSource()
    beforeAll(() => db.buildMetadata())

    it('builds the lifecycle tables using the shared tenant, organization and audit relations', () => {
        expect(SKILL_GOVERNANCE_ENTITIES.map((entity) => db.getMetadata(entity).tableName)).toEqual([
            'managed_skill',
            'managed_skill_snapshot',
            'skill_improvement_request',
            'managed_skill_evaluation_suite',
            'managed_skill_author_operation',
            'managed_skill_participant_operation'
        ])
        for (const entity of SKILL_GOVERNANCE_ENTITIES) {
            const metadata = db.getMetadata(entity)
            expect(metadata.foreignKeys.map((key) => key.referencedEntityMetadata.tableName)).toEqual(
                expect.arrayContaining(['tenant', 'organization', 'user'])
            )
            expect(metadata.columns.filter((column) => column.isCreateDate || column.isUpdateDate)).toHaveLength(2)
        }
    })

    it('retains scoped idempotency and before/after evidence for responsibility edits', () => {
        const metadata = db.getMetadata(ManagedSkillParticipantOperation)
        expect(
            metadata.indices
                .filter((index) => index.isUnique)
                .map((index) => index.columns.map((column) => column.propertyName))
        ).toContainEqual(['tenantId', 'organizationId', 'requestId'])
        expect(metadata.findColumnWithPropertyName('change')).toMatchObject({ type: 'jsonb' })
        expect(metadata.findColumnWithPropertyName('previousIds')).toMatchObject({ type: 'jsonb' })
        expect(metadata.findColumnWithPropertyName('actorId')).toMatchObject({ type: 'uuid' })
    })

    it('supports canonical provider references without requiring GitHub-only receipt fields', () => {
        for (const entity of [ManagedSkill, ManagedSkillAuthorOperation]) {
            const metadata = db.getMetadata(entity)
            expect(metadata.findColumnWithPropertyName('changeRequest')).toMatchObject({
                type: 'jsonb',
                isNullable: true
            })
            expect(metadata.findColumnWithPropertyName('pullRequest')).toMatchObject({ type: 'int', isNullable: true })
            expect(metadata.findColumnWithPropertyName('pullRequestUrl')).toMatchObject({
                type: 'varchar',
                isNullable: true
            })
        }
    })

    it('keeps feedback, Project adoption and post-adoption verification separate from publication', () => {
        const request = db.getMetadata(SkillImprovementRequest)
        expect(request.findColumnWithPropertyName('adoptedVersionId')).toMatchObject({
            type: 'varchar',
            isNullable: true
        })
        expect(request.findColumnWithPropertyName('verificationExecutionId')).toMatchObject({
            type: 'uuid',
            isNullable: true
        })
        expect(request.findColumnWithPropertyName('adoptedAt')).toMatchObject({ type: 'timestamptz', isNullable: true })
        expect(db.getMetadata(ManagedSkill).findColumnWithPropertyName('publishedVersionId')).toMatchObject({
            type: 'varchar',
            isNullable: true
        })
    })
})
