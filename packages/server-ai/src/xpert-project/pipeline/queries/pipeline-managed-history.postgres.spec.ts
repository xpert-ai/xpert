import { projectAuthorization } from '../../../authorization/project-authorization.test-fixture'
import { randomUUID } from 'node:crypto'
import { DiscoveryService, Reflector } from '@nestjs/core'
import { projectPipelineProjectionSchema } from '@xpert-ai/contracts'
import {
    ProjectPipelineContributionRegistry,
    ProjectPipelineProjectionProviderRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    ProjectTaskProviderRegistry
} from '@xpert-ai/plugin-sdk'
import { XpertProjectTask } from '../../entities/project-task.entity'
import { XpertProject } from '../../entities/project.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectTaskGraphService } from '../../services/project-task-graph.service'
import type { ProjectTaskProjectionService } from '../../services/task-projection/project-task-projection.service'
import { ProjectPipelineInstanceEntity, ProjectPipelineNodeEntity } from '../persistence/pipeline.entity'
import type { ProjectPipelineProjectionService } from '../projection/pipeline-projection.service'
import { ProjectPipelineProjectionStore } from '../projection/pipeline-projection.store'
import { managedPipelineFixture } from '../runtime/testing/pipeline-managed.fixture'
import { ProjectPipelineQueryService } from './pipeline-query.service'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip

integration('managed historical graph after real round advancement', () => {
    const fixture = managedPipelineFixture()
    const otherProjectId = randomUUID()
    beforeEach(() => {
        const readable = { role: 'manager', archived: false, canManage: true }
        fixture.access.listReadable.mockResolvedValue(
            [fixture.context.projectId, otherProjectId].map((projectId) => ({ ...readable, projectId }))
        )
    })
    const query = () => {
        const discovery = fixture.module.get(DiscoveryService),
            reflector = fixture.module.get(Reflector)
        const access = fixture.module.get(ProjectAccessRuntimeService)
        const tasks = new ProjectTaskGraphService(
            fixture.db.getRepository(XpertProjectTask),
            access,
            new ProjectTaskProviderRegistry(discovery, reflector),
            {} as ProjectTaskProjectionService,
            new ProjectPipelineProjectionProviderRegistry(discovery, reflector),
            projectAuthorization
        )
        return new ProjectPipelineQueryService(
            fixture.db.getRepository(ProjectPipelineInstanceEntity),
            access,
            tasks,
            {} as ProjectPipelineProjectionService,
            fixture.module.get(ProjectPipelineContributionRegistry),
            fixture.module.get(ProjectPipelineRuntimeAdapterRegistry),
            projectAuthorization
        )
    }
    const advance = async () => {
        fixture.evaluate.mockResolvedValue({ status: 'decided', outcome: 'revise', evidence: [] })
        const first = await fixture.launch()
        for (const operation of await fixture.operations()) await fixture.runner.run(fixture.context, operation.id)
        const policy = (await fixture.operations()).find((operation) => operation.kind === 'policy')
        if (!policy) throw Error('Expected routing policy')
        await fixture.runner.run(fixture.context, policy.id)
        const before = await query().graph(fixture.context, first.instanceId)
        expect(before.round.state).toBe('awaiting_new_subject')
        fixture.subjectVersion = '2'
        const second = await fixture.rounds.next(fixture.context, await fixture.commandInput(first.instanceId))
        return { first, second, before }
    }

    it('retains completed nodes, exact executions and read-only actions without mixing the new round', async () => {
        const { first, second, before } = await advance()
        const service = query()
        const history = await service.graph(fixture.context, first.instanceId, { roundId: first.roundId })
        const current = await service.graph(fixture.context, first.instanceId)
        expect(history.nodes.map((node) => node.id).sort()).toEqual(before.nodes.map((node) => node.id).sort())
        expect(history.tasks.executions.map((execution) => execution.id).sort()).toEqual(
            before.tasks.executions.map((execution) => execution.id).sort()
        )
        expect(history.tasks.executions).toHaveLength(2)
        expect(history.statistics.work.completed).toBe(2)
        expect(history).toMatchObject({
            historical: true,
            roundId: first.roundId,
            permissions: { canEdit: false, canManage: false },
            actions: { cancel: false, retries: [] }
        })
        expect(history.nodes.every((node) => node.projection.state.freshness === 'superseded')).toBe(true)
        expect(current.roundId).toBe(second.roundId)
        expect(current.nodes.some((node) => history.nodes.some((old) => old.id === node.id))).toBe(false)
        expect(current.tasks.executions).toHaveLength(2)
        expect(current.tasks.executions.every((execution) => execution.status === 'queued')).toBe(true)
        expect(
            current.tasks.executions.some((execution) =>
                history.tasks.executions.some((old) => old.id === execution.id)
            )
        ).toBe(false)
        expect(current.statistics.work.completed).toBe(0)
    })

    it('excludes removed and excluded historical nodes, and all non-active current nodes', async () => {
        const { first, second } = await advance()
        const nodes = fixture.db.getRepository(ProjectPipelineNodeEntity)
        await nodes.update({ roundId: first.roundId, nodeKey: 'alpha' }, { disposition: 'removed' })
        await nodes.update({ roundId: first.roundId, nodeKey: 'beta' }, { disposition: 'excluded' })
        await nodes.update({ roundId: second.roundId, nodeKey: 'alpha' }, { disposition: 'superseded' })
        const history = await query().graph(fixture.context, first.instanceId, { roundId: first.roundId })
        const current = await query().graph(fixture.context, first.instanceId)
        expect(history.nodes.length).toBeGreaterThan(0)
        expect(history.nodes.some((node) => ['alpha', 'beta'].includes(node.projection.nodeKey))).toBe(false)
        expect(current.nodes.some((node) => node.projection.nodeKey === 'alpha')).toBe(false)
        expect(current.nodes.some((node) => node.projection.nodeKey === 'beta')).toBe(true)
    })

    it('requires read access and exact instance, project, tenant and organization ownership of the round', async () => {
        const { first } = await advance(),
            service = query()
        const repository = fixture.db.getRepository(ProjectPipelineInstanceEntity)
        const original = await repository.findOneByOrFail({ id: first.instanceId })
        const other = await repository.save({ ...original, id: randomUUID(), sourceKey: randomUUID() })
        await expect(service.graph(fixture.context, other.id, { roundId: first.roundId })).rejects.toMatchObject({
            status: 404
        })
        for (const context of [
            { ...fixture.context, projectId: otherProjectId },
            { ...fixture.context, actor: { ...fixture.context.actor, tenantId: randomUUID() } },
            { ...fixture.context, actor: { ...fixture.context.actor, organizationId: randomUUID() } }
        ])
            await expect(service.graph(context, first.instanceId, { roundId: first.roundId })).rejects.toMatchObject({
                status: 404
            })
        fixture.access.listReadable.mockResolvedValue([])
        await expect(
            service.graph(fixture.context, first.instanceId, { roundId: first.roundId })
        ).rejects.toMatchObject({ status: 403 })
    })

    it('preserves provider history and does not widen its active-node filter', async () => {
        const provider = { key: 'neutral.history@1', snapshot: async () => null }
        const template = fixture.configuration.template
        const input = projectPipelineProjectionSchema.parse({
            schemaVersion: 1,
            sourceKey: 'provider-case',
            sourceEpoch: randomUUID(),
            sourceSequence: 1,
            title: 'Provider history',
            definition: {
                key: 'neutral.history',
                version: '1.0.0',
                title: 'Provider history',
                executionAuthority: 'provider',
                providerRef: provider.key,
                projectTypes: template.projectTypes,
                subjectResolverRef: template.subjectResolverRef,
                topology: { source: 'provider', presentationAdapterRef: 'neutral.presentation@1' },
                roles: template.roles,
                lanes: template.lanes,
                stages: template.stages
            },
            subject: { resolverRef: template.subjectResolverRef, objectKey: 'provider-case' },
            run: { key: 'run', state: 'active' },
            round: {
                key: 'first',
                sequence: 1,
                generation: 1,
                state: 'active',
                inputDigest: 'a'.repeat(64),
                subjectVersionSet: [
                    {
                        resolverRef: template.subjectResolverRef,
                        objectKey: 'provider-case',
                        version: '1',
                        digest: 'a'.repeat(64)
                    }
                ]
            },
            nodes: [
                {
                    key: 'review',
                    nodeKey: 'review',
                    expansionKey: 'root',
                    title: 'Review',
                    kind: 'work',
                    laneKey: 'work',
                    stageKey: 'assess',
                    taskKeys: ['review'],
                    evidence: [],
                    state: {
                        lifecycle: 'completed',
                        readiness: 'ready',
                        applicability: 'selected',
                        freshness: 'current',
                        runtime: 'succeeded'
                    }
                }
            ],
            edges: [],
            tasks: [
                {
                    key: 'review',
                    title: 'Original review',
                    kind: 'task',
                    status: 'review',
                    predecessorKeys: [],
                    executions: []
                }
            ],
            taskTombstones: [],
            nodeTombstones: []
        })
        const store = new ProjectPipelineProjectionStore(fixture.db.getRepository(XpertProject))
        const first = await store.apply(fixture.context, provider, input)
        const instance = await fixture.db
            .getRepository(ProjectPipelineInstanceEntity)
            .findOneByOrFail({ id: first.instanceId })
        const second = structuredClone(input)
        second.sourceSequence = 2
        second.round = {
            ...input.round,
            key: 'second',
            sequence: 2,
            generation: 2,
            inputDigest: 'b'.repeat(64),
            supersedesKey: 'first'
        }
        second.tasks[0].title = 'New review'
        await store.apply(fixture.context, provider, second)
        const history = await query().graph(fixture.context, first.instanceId, { roundId: instance.currentRoundId })
        expect(history.nodes).toHaveLength(1)
        expect(history.tasks.tasks[0].title).toBe('Original review')
        await fixture.db
            .getRepository(ProjectPipelineNodeEntity)
            .update({ roundId: instance.currentRoundId }, { disposition: 'superseded' })
        expect(
            (await query().graph(fixture.context, first.instanceId, { roundId: instance.currentRoundId })).nodes
        ).toHaveLength(0)
    })
})
