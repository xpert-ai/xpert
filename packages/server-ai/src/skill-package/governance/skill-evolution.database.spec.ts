import { CqrsModule, CommandBus, QueryBus } from '@nestjs/cqrs'
import { CommandHandlers } from '../../agent-evolution/commands/handlers/index'
import { QueryHandlers } from '../../agent-evolution/queries/handlers/index'
// Disposable PostgreSQL only: no running platform instance or business database is used.
// Real Skill and Evolution repositories must share one transaction before queue dispatch.
// External Project access, private blob storage and the queue are isolated fixtures.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { DataSource } from 'typeorm'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { skillFeedbackInputSchema, type SkillEvaluationSuiteInput } from '@xpert-ai/contracts'
import { governanceDataSource, skillRecord } from './skill-governance.test-fixture'
import {
    ManagedSkill,
    ManagedSkillSnapshot,
    ManagedSkillEvaluationSuite,
    SkillImprovementRequest,
    SKILL_GOVERNANCE_ENTITIES
} from './skill-governance.entities'
import { AgentEvolutionStore } from '../../agent-evolution/application/agent-evolution.store'
import { EvolutionChangeStore } from '../../agent-evolution/changes/change.store'
import { EvolutionChangeService } from '../../agent-evolution/changes/change.service'
import { EvolutionStrategyService } from '../../agent-evolution/changes/strategy.service'
import {
    AGENT_EVOLUTION_ENTITIES,
    ImprovementProposalEntity,
    EvolutionJobEntity,
    CapabilityVersionEntity
} from '../../agent-evolution/entities'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillEvaluationService } from './skill-evaluation.service'
import { SkillEvolutionProvider } from './skill-evolution.provider'
import { SubmitSkillChangeCommand } from './commands/index'
import { SubmitSkillChangeHandler } from './commands/handlers/submit-skill-change.handler'
import { assembleSkillPackage, skillBytesHash } from './package-snapshot'

const databaseTests = process.env.RUN_SKILL_GOVERNANCE_DATABASE_TESTS === '1' ? describe : describe.skip
databaseTests('atomic Skill/Evolution preparation on PostgreSQL', () => {
    let db: ReturnType<typeof governanceDataSource>,
        module: TestingModule,
        started = false
    let handler: SubmitSkillChangeHandler, skill: ManagedSkill, request: SkillImprovementRequest
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() },
        actorId = randomUUID()
    const container = `skill-evolution-test-${randomUUID()}`,
        password = randomUUID()
    const queue = { enqueue: jest.fn() }
    const bridge = { prepare: jest.fn(), dispatchPrepared: jest.fn() }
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
        db = governanceDataSource(
            {
                host: '127.0.0.1',
                port: Number(docker('port', container, '5432/tcp').split(':').at(-1)),
                username: 'postgres',
                password
            },
            AGENT_EVOLUTION_ENTITIES
        )
        for (let attempt = 0; attempt < 60; attempt++) {
            try {
                await db.initialize()
                break
            } catch {
                await new Promise((resolve) => setTimeout(resolve, 200))
            }
        }
        expect(db.isInitialized).toBe(true)
        await db.synchronize()
        await db.query('INSERT INTO tenant(id) VALUES($1)', [scope.tenantId])
        await db.query('INSERT INTO organization(id) VALUES($1)', [scope.organizationId])
        module = await Test.createTestingModule({
            imports: [CqrsModule],
            providers: [
                AgentEvolutionStore,
                ...CommandHandlers,
                ...QueryHandlers,
                { provide: EvolutionChangeService, useValue: bridge },
                { provide: EvolutionChangeStore, useValue: new EvolutionChangeStore(db) },
                { provide: DataSource, useValue: db },
                ...AGENT_EVOLUTION_ENTITIES.map((entity) => ({
                    provide: getRepositoryToken(entity),
                    useValue: db.getRepository(entity)
                }))
            ]
        }).compile()
        await module.init()
    }, 60000)
    afterAll(async () => {
        await module?.close()
        if (db?.isInitialized) await db.destroy()
        if (started) docker('stop', container)
    }, 30000)
    afterEach(() => jest.restoreAllMocks())
    beforeEach(async () => {
        jest.clearAllMocks()
        queue.enqueue.mockResolvedValue(undefined)
        for (const entity of [...SKILL_GOVERNANCE_ENTITIES, ...AGENT_EVOLUTION_ENTITIES])
            await db.getRepository(entity).clear()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(scope.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(scope.organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actorId)
        skill = await db.getRepository(ManagedSkill).save({ ...skillRecord(scope), maintainerId: actorId, revision: 2 })
        const specification: SkillEvaluationSuiteInput = {
            requestId: randomUUID(),
            expectedRevision: 1,
            interpreter: 'node',
            entrypoint: 'run.js',
            cases: [{ key: 'valid', input: '{}', expected: '{"ok":true}' }]
        }
        const suite = await db.getRepository(ManagedSkillEvaluationSuite).save({
            ...scope,
            skillId: skill.id,
            requestId: specification.requestId,
            evaluatorId: skill.reviewerIds[0],
            hash: skillBytesHash(JSON.stringify(specification)),
            specification
        })
        const bundle = await assembleSkillPackage(skill.source, async (path) => ({
            executable: false,
            content: Buffer.from(
                path === '.skill-package.json'
                    ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] })
                    : '---\nname: fixture\ndescription: fixture\n---\nTest skill'
            )
        }))
        const snapshot = await db
            .getRepository(ManagedSkillSnapshot)
            .save({ ...scope, skillId: skill.id, artifactHash: 'a'.repeat(64), manifest: bundle.manifest })
        skill.draftSnapshotId = snapshot.id
        skill.evaluationSuiteId = suite.id
        await db.getRepository(ManagedSkill).save(skill)
        const projectId = randomUUID()
        request = await db.getRepository(SkillImprovementRequest).save({
            ...scope,
            skillId: skill.id,
            projectId,
            submittedById: actorId,
            requestKey: 'feedback',
            revision: 2,
            feedback: skillFeedbackInputSchema.parse({
                skillId: skill.id,
                projectId,
                requestKey: 'feedback',
                executionId: randomUUID(),
                versionId: 'SKILL-EVO-fixture',
                summary: 'Fix',
                expected: 'ok',
                actual: 'error',
                share: 'summary_and_execution_reference'
            }),
            triage: { expectedRevision: 1, kind: 'skill_defect', summary: 'Fix' }
        })
        const access = { assertCanRead: jest.fn(), assertCanEdit: jest.fn(), assertCanUse: jest.fn() }
        const governance = new SkillGovernanceService(
            db.getRepository(ManagedSkill),
            db.getRepository(ManagedSkillSnapshot),
            {} as never,
            access as never,
            {} as never,
            {} as never,
            { get: async () => bundle } as never
        )
        const evaluation = new SkillEvaluationService(
            db.getRepository(ManagedSkillEvaluationSuite),
            governance,
            {} as never,
            {} as never,
            {} as never,
            access as never
        )
        const target = new SkillEvolutionProvider(
            governance,
            access as never,
            evaluation,
            {} as never,
            db.getRepository(CapabilityVersionEntity),
            { authorize: jest.fn() } as never
        )
        const registry = { get: () => target }
        const records = new EvolutionChangeStore(db)
        const changes = new EvolutionChangeService(
            db,
            registry as never,
            module.get(AgentEvolutionStore),
            records,
            new EvolutionStrategyService(registry as never),
            {} as never,
            {} as never,
            {} as never,
            queue as never
        )
        bridge.prepare.mockImplementation(changes.prepare.bind(changes))
        bridge.dispatchPrepared.mockImplementation(changes.dispatchPrepared.bind(changes))
        handler = new SubmitSkillChangeHandler(
            governance,
            evaluation,
            module.get(CommandBus),
            module.get(QueryBus),
            { ensure: jest.fn() } as never,
            access as never,
            db.getRepository(CapabilityVersionEntity)
        )
    })
    const command = () =>
        new SubmitSkillChangeCommand(skill.id, {
            requestId: randomUUID(),
            expectedRevision: 2,
            requestIds: [request.id]
        })

    it('serializes concurrent retries into one change, one job and one feedback revision', async () => {
        const input = command()
        const receipts = await Promise.all(Array.from({ length: 5 }, () => handler.execute(input)))
        expect(new Set(receipts.map((receipt) => receipt.changeId)).size).toBe(1)
        expect(await db.getRepository(ImprovementProposalEntity).countBy(scope)).toBe(1)
        expect(await db.getRepository(EvolutionJobEntity).countBy(scope)).toBe(1)
        expect(
            await db.getRepository(SkillImprovementRequest).findOneByOrFail({ ...scope, id: request.id })
        ).toMatchObject({ changeId: receipts[0].changeId, revision: 3 })
        expect(new Set(queue.enqueue.mock.calls.map(([job]) => job.jobId)).size).toBe(1)
    })

    it('rolls proposal and job writes back when the feedback link fails', async () => {
        await db.query(
            "CREATE FUNCTION reject_skill_feedback_link() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fixture link failure'; END $$"
        )
        await db.query(
            'CREATE TRIGGER reject_skill_feedback_link BEFORE UPDATE ON skill_improvement_request FOR EACH ROW EXECUTE FUNCTION reject_skill_feedback_link()'
        )
        try {
            await expect(handler.execute(command())).rejects.toThrow('fixture link failure')
            expect(await db.getRepository(ImprovementProposalEntity).countBy(scope)).toBe(0)
            expect(await db.getRepository(EvolutionJobEntity).countBy(scope)).toBe(0)
            expect(
                (await db.getRepository(SkillImprovementRequest).findOneByOrFail({ id: request.id })).changeId
            ).toBeNull()
            expect(queue.enqueue).not.toHaveBeenCalled()
        } finally {
            await db.query('DROP TRIGGER reject_skill_feedback_link ON skill_improvement_request')
            await db.query('DROP FUNCTION reject_skill_feedback_link()')
        }
    })

    it('recovers a failed enqueue after commit using the same persisted change and job', async () => {
        const input = command()
        queue.enqueue.mockRejectedValueOnce(new Error('fixture queue unavailable'))
        await expect(handler.execute(input)).rejects.toThrow('fixture queue unavailable')
        const receipt = await handler.execute(input)
        expect(receipt.status).toBe('preparing')
        expect(await db.getRepository(ImprovementProposalEntity).countBy(scope)).toBe(1)
        expect(await db.getRepository(EvolutionJobEntity).countBy(scope)).toBe(1)
        expect((await db.getRepository(SkillImprovementRequest).findOneByOrFail({ id: request.id })).revision).toBe(3)
        expect(queue.enqueue.mock.calls[0][0].jobId).toBe(queue.enqueue.mock.calls[1][0].jobId)
    })
})
