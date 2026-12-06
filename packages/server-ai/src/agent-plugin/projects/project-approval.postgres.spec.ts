jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Table } from 'typeorm'
import { User, UserOrganization } from '@xpert-ai/server-core'
import { AGENT_PROJECT_ADAPTERS as refs, UserType } from '@xpert-ai/contracts'
import { ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { managedPipelineFixture } from '../../xpert-project/pipeline/runtime/testing/pipeline-managed.fixture'
import { ProjectPipelineCoordinatorService } from '../../xpert-project/pipeline/runtime/pipeline-coordinator.service'
import {
    ProjectPipelineAttentionEntity,
    ProjectPipelineDecisionEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineRunEntity
} from '../../xpert-project/pipeline/persistence/pipeline.entity'
import { pipelineDigest } from '../../xpert-project/pipeline/persistence/pipeline-identity'
import { AgentProjectApprovalPolicy } from './project-approval.policy'
import { writeProjectApprovalFixture } from './project-approval.fixture'
import { agentProjectDescriptors } from './project-app-descriptors'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('file Pipeline approval with durable scheduling and real decision authorization', () => {
    const fixture = managedPipelineFixture()
    const provenance = { kind: 'builtin' as const, scopeKey: 'builtin:global' }
    // Simulate completed file work only; the gate, decisions, scope and scheduler are real.
    const document = { files: ['proposal.md', 'storyboard.md'] }
    beforeAll(async () => {
        const runner = fixture.db.createQueryRunner()
        for (const entity of [User, UserOrganization])
            await runner.createTable(Table.create(fixture.db.getMetadata(entity), fixture.db.driver))
        await runner.release()
        const adapters = fixture.module.get(ProjectPipelineRuntimeAdapterRegistry)
        fixture.module.get(ProjectPipelineContributionRegistry).register(
            'file-approval',
            {
                key: 'file-approval',
                configurations: [],
                descriptors: agentProjectDescriptors
            },
            provenance
        )
        adapters.register(
            `policy:${refs.approval}`,
            new AgentProjectApprovalPolicy(fixture.module.get(ProjectAccessRuntimeService)),
            provenance
        )
        adapters.register(
            `subject:${refs.subject}`,
            {
                kind: 'subject',
                ref: refs.subject,
                checkCurrent: async () => true,
                resolve: async () => ({
                    resolverRef: refs.subject,
                    objectKey: 'document',
                    version: '1',
                    digest: pipelineDigest(document)
                })
            },
            provenance
        )
        adapters.register(
            `schema:${refs.evidenceSchema}`,
            {
                kind: 'schema',
                ref: refs.evidenceSchema,
                parse: () => document
            },
            provenance
        )
        adapters.register(
            `evidence:${refs.evidence}`,
            {
                kind: 'evidence',
                ref: refs.evidence,
                read: async () => document
            },
            provenance
        )
        for (const ref of [refs.initialOperation, refs.operation])
            adapters.register(
                `operation:${ref}`,
                {
                    kind: 'operation',
                    ref,
                    inspect: async () => ({ status: 'unknown', receiptKey: 'unexpected-inspection' }),
                    execute: async (context) => ({
                        status: 'succeeded',
                        receiptKey: context.idempotencyKey,
                        outputs: {
                            result: {
                                resolverRef: refs.evidence,
                                schemaRef: refs.evidenceSchema,
                                objectKey: context.work.operationId,
                                version: '1',
                                digest: pipelineDigest(document),
                                producerOperationId: context.work.operationId
                            }
                        }
                    })
                },
                provenance
            )
    })
    beforeEach(async () => {
        const { userId, tenantId, organizationId } = fixture.context.actor
        fixture.access.listReadable.mockImplementation(async () => [
            { canManage: true, role: 'owner', archived: false }
        ])
        await fixture.db.getRepository(XpertProject).update(fixture.context.projectId, { ownerId: userId })
        await fixture.db.getRepository(User).save({ id: userId, tenantId, type: UserType.USER, isActive: true })
        await fixture.db.getRepository(UserOrganization).save({ userId, tenantId, organizationId, isActive: true })
    })
    async function waiting() {
        const root = await mkdtemp(join(tmpdir(), 'file-approval-'))
        try {
            const { pipeline } = await writeProjectApprovalFixture(root)
            pipeline.template.projectTypes = fixture.configuration.template.projectTypes
            for (const node of pipeline.template.nodes)
                if (node.kind === 'work') {
                    node.completionRef = 'neutral.accept@1'
                    node.executorSlot = 'worker'
                    node.laneKey = 'work'
                }
            pipeline.binding.executorBindings = fixture.configuration.binding.executorBindings
            pipeline.template.roles.push({ key: 'worker', allowedKinds: ['service'] })
            pipeline.template.lanes.push({ key: 'work', roleKey: 'worker', label: 'Worker', order: 2 })
            const { bindingId } = await fixture.start.configure(fixture.context, {
                requestId: randomUUID(),
                configuration: pipeline
            })
            const run = await fixture.start.start(fixture.context, {
                bindingId,
                context: 'document',
                triggerKey: randomUUID(),
                title: 'Review a proposal'
            })
            const [planning] = await fixture.operations()
            await fixture.runner.run(fixture.context, planning.id)
            const attention = await fixture.db
                .getRepository(ProjectPipelineAttentionEntity)
                .findOneByOrFail({ projectId: fixture.context.projectId, kind: 'human', state: 'open' })
            return { run, attention, bindingId }
        } finally {
            await rm(root, { recursive: true, force: true })
        }
    }
    function decision(attention: ProjectPipelineAttentionEntity, outcome: string) {
        return {
            requestId: randomUUID(),
            attentionId: attention.id,
            expectedRevision: attention.revision,
            generation: attention.generation,
            inputDigest: attention.inputDigest,
            outcome,
            evidence: []
        }
    }
    it('persists the wait, survives coordinator recreation, and dispatches once only after owner approval', async () => {
        const { run, attention } = await waiting()
        expect(await fixture.operations()).toHaveLength(1)
        const coordinator = new ProjectPipelineCoordinatorService(
            fixture.db.getRepository(ProjectPipelineInstanceEntity),
            fixture.module.get(ProjectAccessRuntimeService),
            fixture.store
        )
        await coordinator.advance(fixture.context, run.instanceId)
        expect(await fixture.operations()).toHaveLength(1)
        const input = decision(attention, 'approved')
        await expect(fixture.decisions.decide(fixture.context, { ...input, generation: 99 })).rejects.toThrow()
        const result = await fixture.decisions.decide(fixture.context, input)
        expect(await fixture.decisions.decide(fixture.context, input)).toEqual(result)
        const operations = await fixture.operations()
        expect(operations).toHaveLength(2)
        expect(operations[1].context.inputs.previous).toMatchObject({
            kind: 'evidence',
            value: {
                producerOperationId: operations[0].id
            }
        })
        const saved = await fixture.db
            .getRepository(ProjectPipelineDecisionEntity)
            .findOneByOrFail({ nodeInstanceId: attention.nodeInstanceId, kind: 'human' })
        expect(saved.evidence).toHaveLength(1)
        await fixture.runner.run(fixture.context, operations[1].id)
        expect(
            await fixture.db.getRepository(ProjectPipelineRunEntity).findOneByOrFail({ id: run.runId })
        ).toMatchObject({ state: 'completed' })
    })
    it.each(['rework', 'cancelled'])('ends with %s without scheduling production', async (outcome) => {
        const { run, attention, bindingId } = await waiting()
        await fixture.decisions.decide(fixture.context, decision(attention, outcome))
        expect(await fixture.operations()).toHaveLength(1)
        expect(
            await fixture.db.getRepository(ProjectPipelineRunEntity).findOneByOrFail({ id: run.runId })
        ).toMatchObject({ state: 'completed' })
        expect(
            await fixture.db
                .getRepository(ProjectPipelineDecisionEntity)
                .findOneByOrFail({ nodeInstanceId: attention.nodeInstanceId, kind: 'human' })
        ).toMatchObject({ outcome })
        if (outcome === 'rework') {
            const revision = await fixture.start.start(fixture.context, {
                bindingId,
                context: 'document',
                triggerKey: randomUUID(),
                title: 'Revised proposal at the same path'
            })
            expect(revision.runId).not.toBe(run.runId)
            expect(await fixture.operations()).toHaveLength(2)
            expect(
                await fixture.db
                    .getRepository(ProjectPipelineDecisionEntity)
                    .countBy({ nodeInstanceId: attention.nodeInstanceId, kind: 'human' })
            ).toBe(1)
        }
    })
    it('rejects a user outside the assignment and an owner whose organization access was revoked', async () => {
        const { attention } = await waiting()
        const input = decision(attention, 'approved')
        await expect(
            fixture.decisions.decide(
                { ...fixture.context, actor: { ...fixture.context.actor, userId: randomUUID() } },
                input
            )
        ).rejects.toThrow()
        await fixture.db
            .getRepository(UserOrganization)
            .update({ userId: fixture.context.actor.userId }, { isActive: false })
        await expect(fixture.decisions.decide(fixture.context, input)).rejects.toThrow()
        expect(await fixture.operations()).toHaveLength(1)
    })
})
