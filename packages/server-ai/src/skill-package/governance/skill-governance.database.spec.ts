// Opt-in disposable PostgreSQL fixture. Exercise real decorators and the deployment schema-sync path;
// no platform database, existing Docker container or business account is used.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { skillFeedbackInputSchema } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SkillGovernanceService } from './skill-governance.service'
import { FreezeSkillEvaluationSuiteCommand } from './commands/index'
import { FreezeSkillEvaluationSuiteHandler } from './commands/handlers/freeze-skill-evaluation-suite.handler'
import { synchronizeWithMigrations } from '../../../../server/src/database/schema-migration'
import { governanceDataSource, skillRecord } from './skill-governance.test-fixture'
import {
    ManagedSkill,
    ManagedSkillSnapshot,
    SkillImprovementRequest,
    ManagedSkillEvaluationSuite,
    ManagedSkillAuthorOperation,
    SKILL_GOVERNANCE_ENTITIES
} from './skill-governance.entities'

const databaseTests = process.env.RUN_SKILL_GOVERNANCE_DATABASE_TESTS === '1' ? describe : describe.skip
databaseTests('Skill governance on PostgreSQL', () => {
    let db: ReturnType<typeof governanceDataSource>,
        started = false
    const container = `skill-governance-test-${randomUUID()}`,
        password = randomUUID()
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() }
    const bundle = { managedTables: [], migrations: [], checks: [] }
    const docker = (...args: string[]) =>
        execFileSync('docker', args, {
            encoding: 'utf8',
            stdio: ['pipe', 'pipe', 'pipe'],
            env: { ...process.env, POSTGRES_PASSWORD: password }
        }).trim()

    beforeAll(async () => {
        docker(
            'run',
            '--rm',
            '-d',
            '--name',
            container,
            '-p',
            '127.0.0.1::5432',
            '-e',
            'POSTGRES_PASSWORD',
            '--tmpfs',
            '/var/lib/postgresql/data',
            'pgvector/pgvector:pg15'
        )
        started = true
        db = governanceDataSource({
            host: '127.0.0.1',
            port: Number(docker('port', container, '5432/tcp').split(':').at(-1)),
            username: 'postgres',
            password
        })
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                await db.initialize()
                break
            } catch {
                await new Promise((resolve) => setTimeout(resolve, 200))
            }
        }
        expect(db.isInitialized).toBe(true)
        await synchronizeWithMigrations(db, bundle)
        await db.query('INSERT INTO tenant(id) VALUES($1)', [scope.tenantId])
        await db.query('INSERT INTO organization(id) VALUES($1)', [scope.organizationId])
    }, 60000)

    afterAll(async () => {
        if (db?.isInitialized) await db.destroy()
        if (started) docker('stop', container)
    }, 30000)

    beforeEach(async () => {
        for (const entity of SKILL_GOVERNANCE_ENTITIES) await db.getRepository(entity).clear()
    })
    afterEach(() => jest.restoreAllMocks())

    const createSkill = () => db.getRepository(ManagedSkill).save(skillRecord(scope))
    const evaluationFixture = async () => {
        const skill = await createSkill()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(skill.reviewerIds[0])
        // Role and membership denials are covered with the real Project access service in the handler tests.
        const access = { assertCanRead: jest.fn(), assertCanUse: jest.fn() }
        const governance = new SkillGovernanceService(
            db.getRepository(ManagedSkill),
            db.getRepository(ManagedSkillSnapshot),
            {} as never,
            access as never,
            {} as never,
            {} as never,
            {} as never
        )
        const handler = new FreezeSkillEvaluationSuiteHandler(
            db.getRepository(ManagedSkillEvaluationSuite),
            governance,
            access as never
        )
        const input = {
            requestId: randomUUID(),
            expectedRevision: 1,
            interpreter: 'python3' as const,
            entrypoint: 'scripts/convert.py',
            cases: [{ key: 'valid', input: '{"millimeters":1000}', expected: '{"meters":"1.000000"}' }]
        }
        return { skill, handler, input }
    }

    it('serializes concurrent freeze retries into one immutable suite and one revision increment', async () => {
        const { skill, handler, input } = await evaluationFixture()
        const receipts = await Promise.all(
            Array.from({ length: 6 }, () => handler.execute(new FreezeSkillEvaluationSuiteCommand(skill.id, input)))
        )
        for (const receipt of receipts) expect(receipt).toEqual(receipts[0])
        expect(receipts[0]).toMatchObject({ revision: 2, count: 1, evaluatorId: skill.reviewerIds[0] })
        expect(await db.getRepository(ManagedSkillEvaluationSuite).countBy({ ...scope, skillId: skill.id })).toBe(1)
        expect(await db.getRepository(ManagedSkill).findOneByOrFail({ ...scope, id: skill.id })).toMatchObject({
            evaluationSuiteId: receipts[0].id,
            revision: 2
        })
        // A later freeze can supersede the active pointer, but replay must not restore the older pointer.
        const next = await handler.execute(
            new FreezeSkillEvaluationSuiteCommand(skill.id, { ...input, requestId: randomUUID(), expectedRevision: 2 })
        )
        expect(await handler.execute(new FreezeSkillEvaluationSuiteCommand(skill.id, input))).toEqual(receipts[0])
        expect(await db.getRepository(ManagedSkill).findOneByOrFail({ ...scope, id: skill.id })).toMatchObject({
            evaluationSuiteId: next.id,
            revision: 3
        })
    })

    it('rejects competing freezes at the same revision without leaving an orphaned suite', async () => {
        const { skill, handler, input } = await evaluationFixture()
        const results = await Promise.allSettled(
            Array.from({ length: 4 }, () =>
                handler.execute(new FreezeSkillEvaluationSuiteCommand(skill.id, { ...input, requestId: randomUUID() }))
            )
        )
        expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
        for (const result of results)
            if (result.status === 'rejected')
                expect(result.reason).toMatchObject({ response: { code: 'skill_draft_revision_conflict' } })
        expect(await db.getRepository(ManagedSkillEvaluationSuite).countBy({ ...scope, skillId: skill.id })).toBe(1)
        expect(await db.getRepository(ManagedSkill).findOneByOrFail({ ...scope, id: skill.id })).toMatchObject({
            revision: 2
        })
    })

    const feedback = (
        skillId: string,
        actorId = randomUUID(),
        projectId = randomUUID(),
        requestKey = 'feedback-retry'
    ) => ({
        ...scope,
        submittedById: actorId,
        projectId,
        skillId,
        requestKey,
        revision: 1,
        feedback: skillFeedbackInputSchema.parse({
            projectId,
            skillId,
            requestKey,
            executionId: randomUUID(),
            versionId: 'SKILL-EVO-fixture',
            summary: 'Need centimeters',
            expected: 'Return meters and centimeters',
            actual: 'Returns meters only',
            share: 'summary_and_execution_reference'
        })
    })

    it('creates all lifecycle tables and supports repeated deployment without schema drift', async () => {
        const runner = db.createQueryRunner()
        try {
            for (const entity of SKILL_GOVERNANCE_ENTITIES)
                expect(await runner.hasTable(db.getMetadata(entity).tableName)).toBe(true)
        } finally {
            await runner.release()
        }
        await synchronizeWithMigrations(db, bundle)
        expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual([])
    })

    it('stores Gitea candidate receipts without synthesizing a GitHub PR number', async () => {
        const skill = await createSkill()
        const changeRequest = {
            provider: 'gitea',
            repositoryId: skill.repositoryId,
            externalId: '17',
            displayId: '#17',
            url: 'https://forge.example/team/skills/pulls/17'
        }
        await db.getRepository(ManagedSkill).update(skill.id, { changeRequest })
        const receipt = await db.getRepository(ManagedSkillAuthorOperation).save({
            ...scope,
            skillId: skill.id,
            requestId: randomUUID(),
            inputHash: 'a'.repeat(64),
            snapshotId: randomUUID(),
            revision: 2,
            changeRequest
        })
        expect(await db.getRepository(ManagedSkillAuthorOperation).findOneByOrFail({ id: receipt.id })).toMatchObject({
            changeRequest,
            pullRequest: null,
            pullRequestUrl: null
        })
        expect(await db.getRepository(ManagedSkill).findOneByOrFail({ id: skill.id })).toMatchObject({
            changeRequest,
            pullRequest: null,
            publishedVersionId: null
        })
    })

    it('preserves historical GitHub receipts when upgrading to provider-neutral nullable columns', async () => {
        const skill = await createSkill()
        const url = 'https://github.com/team/skills/pull/9'
        await db.getRepository(ManagedSkill).update(skill.id, { pullRequest: 9, pullRequestUrl: url })
        const receipt = await db.getRepository(ManagedSkillAuthorOperation).save({
            ...scope,
            skillId: skill.id,
            requestId: randomUUID(),
            inputHash: 'b'.repeat(64),
            snapshotId: randomUUID(),
            revision: 2,
            pullRequest: 9,
            pullRequestUrl: url
        })
        await db.query('ALTER TABLE managed_skill DROP COLUMN "changeRequest"')
        await db.query(
            'ALTER TABLE managed_skill_author_operation DROP COLUMN "changeRequest", ALTER COLUMN "pullRequest" SET NOT NULL, ALTER COLUMN "pullRequestUrl" SET NOT NULL'
        )
        await synchronizeWithMigrations(db, bundle)
        expect(await db.getRepository(ManagedSkill).findOneByOrFail({ id: skill.id })).toMatchObject({
            pullRequest: 9,
            pullRequestUrl: url,
            changeRequest: null,
            source: skill.source
        })
        expect(await db.getRepository(ManagedSkillAuthorOperation).findOneByOrFail({ id: receipt.id })).toMatchObject({
            pullRequest: 9,
            pullRequestUrl: url,
            changeRequest: null,
            inputHash: receipt.inputHash
        })
        await synchronizeWithMigrations(db, bundle)
        expect((await db.driver.createSchemaBuilder().log()).upQueries).toEqual([])
    })

    it('enforces one managed skill per project and source path within the organization', async () => {
        const input = skillRecord(scope)
        await db.getRepository(ManagedSkill).save({ ...input })
        await expect(
            db.getRepository(ManagedSkill).save({ ...input, repositoryId: randomUUID(), skillPath: 'another' })
        ).rejects.toMatchObject({ driverError: { code: '23505' } })
        await expect(
            db.getRepository(ManagedSkill).save({ ...input, engineeringProjectId: randomUUID() })
        ).rejects.toMatchObject({ driverError: { code: '23505' } })
        const otherOrganization = randomUUID()
        await db.query('INSERT INTO organization(id) VALUES($1)', [otherOrganization])
        await expect(
            db.getRepository(ManagedSkill).save({ ...input, organizationId: otherOrganization })
        ).resolves.toHaveProperty('id')
    })

    it('deduplicates concurrent feedback retries while keeping user and organization boundaries', async () => {
        const skill = await createSkill(),
            input = feedback(skill.id)
        const attempts = await Promise.allSettled(
            Array.from({ length: 4 }, () => db.getRepository(SkillImprovementRequest).save({ ...input }))
        )
        expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1)
        for (const attempt of attempts)
            if (attempt.status === 'rejected') expect(attempt.reason).toMatchObject({ driverError: { code: '23505' } })
        await db.getRepository(SkillImprovementRequest).save({ ...input, submittedById: randomUUID() })
        const otherOrganization = randomUUID()
        await db.query('INSERT INTO organization(id) VALUES($1)', [otherOrganization])
        await db.getRepository(SkillImprovementRequest).save({ ...input, organizationId: otherOrganization })
        expect(await db.getRepository(SkillImprovementRequest).countBy(scope)).toBe(2)
    })

    it('keeps independent feedback outcomes and supplies empty delivery histories by default', async () => {
        const skill = await createSkill()
        const first = await db.getRepository(SkillImprovementRequest).save(feedback(skill.id))
        const second = await db.getRepository(SkillImprovementRequest).save(feedback(skill.id))
        await db.getRepository(SkillImprovementRequest).update(first.id, {
            adoptionChoice: 'adopt',
            adoptedVersionId: 'SKILL-EVO-new',
            adoptedAt: new Date('2026-12-02T00:00:00Z')
        })
        const untouched = await db.getRepository(SkillImprovementRequest).findOneByOrFail({ id: second.id })
        expect(untouched).toMatchObject({
            deliveryAttempts: [],
            deliveryHistory: [],
            adoptionChoice: null,
            adoptedVersionId: null,
            adoptedAt: null,
            verification: null,
            verificationExecutionId: null
        })
    })

    it('persists snapshot provenance and prevents duplicate snapshot, evaluation and author-operation identities', async () => {
        const skill = await createSkill()
        const snapshot = {
            ...scope,
            skillId: skill.id,
            artifactHash: 'c'.repeat(64),
            manifest: {
                schemaVersion: 1 as const,
                source: skill.source,
                files: [{ path: 'SKILL.md', sha256: 'd'.repeat(64), size: 1, executable: false }],
                dependencies: [],
                packageHash: 'e'.repeat(64)
            }
        }
        const saved = await db.getRepository(ManagedSkillSnapshot).save({ ...snapshot })
        expect((await db.getRepository(ManagedSkillSnapshot).findOneByOrFail({ id: saved.id })).manifest).toEqual(
            snapshot.manifest
        )
        await expect(db.getRepository(ManagedSkillSnapshot).save(snapshot)).rejects.toMatchObject({
            driverError: { code: '23505' }
        })
        const requestId = randomUUID()
        const specification = {
            requestId,
            expectedRevision: 1,
            interpreter: 'python3' as const,
            entrypoint: 'scripts/convert.py',
            cases: [{ key: 'valid', input: '{"millimeters":1000}', expected: '{"meters":"1.000000"}' }]
        }
        const suite = {
            ...scope,
            skillId: skill.id,
            requestId,
            evaluatorId: randomUUID(),
            hash: 'f'.repeat(64),
            specification
        }
        await db.getRepository(ManagedSkillEvaluationSuite).save({ ...suite })
        await expect(db.getRepository(ManagedSkillEvaluationSuite).save(suite)).rejects.toMatchObject({
            driverError: { code: '23505' }
        })
        const author = {
            ...scope,
            skillId: skill.id,
            requestId,
            inputHash: 'a'.repeat(64),
            snapshotId: saved.id,
            revision: 2
        }
        await db.getRepository(ManagedSkillAuthorOperation).save({ ...author })
        await expect(
            db.getRepository(ManagedSkillAuthorOperation).save({ ...author, inputHash: 'b'.repeat(64) })
        ).rejects.toMatchObject({ driverError: { code: '23505' } })
    })
})
