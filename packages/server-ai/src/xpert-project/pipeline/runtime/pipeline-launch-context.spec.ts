jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('./pipeline-managed-nodes', () => ({ initializeManagedPipelineNodes: jest.fn() }))
jest.mock('./pipeline-transaction', () => ({ lockManagedProject: jest.fn(), managedAudit: () => ({}) }))
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import {
    projectPipelineConfigurationSchema,
    projectPipelineStartSchema,
    type ProjectPipelineJsonValue
} from '@xpert-ai/contracts'
import { ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { XpertProject } from '../../entities/project.entity'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineConfigurationService } from '../configuration/project-pipeline-configuration.service'
import { ProjectPipelineManagedStartService } from './pipeline-managed-start.service'
import { ProjectPipelineRoundService } from './pipeline-round.service'
import { ProjectPipelineCoordinatorService } from './pipeline-coordinator.service'
import { ProjectPipelineAssistantBridgeService } from './pipeline-assistant-bridge.service'
import { ProjectPipelineRuntimeBridgeService } from './pipeline-runtime-bridge.service'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity
} from '../persistence/pipeline.entity'

async function fixture() {
    const scope = { projectId: randomUUID(), actor: { tenantId: randomUUID(), userId: randomUUID() } }
    const definitionId = randomUUID(),
        bindingId = randomUUID()
    const configuration = projectPipelineConfigurationSchema.parse({
        schemaVersion: 1,
        template: {
            key: 'example.context',
            version: '1.0.0',
            title: 'Context',
            executionAuthority: 'platform',
            projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
            subjectResolverRef: 'example.subject@1',
            topology: { source: 'definition' },
            roles: [{ key: 'worker', allowedKinds: ['service'] }],
            lanes: [{ key: 'work', roleKey: 'worker', label: 'Work', order: 0 }],
            stages: [{ key: 'work', label: 'Work', order: 0 }],
            nodes: [
                {
                    key: 'work',
                    kind: 'work',
                    stageKey: 'work',
                    laneKey: 'work',
                    executorSlot: 'worker',
                    operationRef: 'example.work@1',
                    completionRef: 'example.done@1'
                },
                { key: 'done', kind: 'terminal', stageKey: 'work', outcome: 'accepted' }
            ],
            edges: [{ from: 'work', to: 'done' }],
            roundPolicy: {
                entryNodeKey: 'work',
                onRework: 'await_new_subject_then_next_round',
                onLimit: 'attention',
                newVersionWhileActive: 'supersede_round',
                terminalOutcomes: ['accepted']
            },
            failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' }
        },
        binding: {
            templateRef: 'example.context@1.0.0',
            roleBindings: {},
            limits: { maxConcurrentExecutions: 2, maxTechnicalAttemptsPerNode: 3 },
            executorBindings: { worker: { kind: 'service', selectionKey: 'example.worker', roleKey: 'worker' } },
            parameters: { installed: true }
        }
    })
    const binding = { id: bindingId, definitionId, revision: 1, configuration: configuration.binding }
    let run: ProjectPipelineRunEntity | null = null,
        instance: ProjectPipelineInstanceEntity | null = null
    const rounds: ProjectPipelineRoundEntity[] = []
    const find = async (type: { name: string }, where: { id?: string }) => {
        switch (type.name) {
            case 'ProjectPipelineBindingEntity':
                return binding
            case 'ProjectPipelineDefinitionEntity':
                return { id: definitionId, definition: configuration.template }
            case 'ProjectPipelineRunEntity':
                return run?.id === where.id ? run : null
            case 'ProjectPipelineInstanceEntity':
                return instance?.id === where.id ? instance : null
            case 'ProjectPipelineRoundEntity':
                return rounds.find((item) => item.id === where.id) ?? null
            default:
                return null
        }
    }
    const query = { innerJoin: () => query, where: () => query, getCount: async () => rounds.length }
    const transaction = {
        findOneBy: find,
        findOneByOrFail: find,
        createQueryBuilder: () => query,
        create: (type: new () => object, value: object) => Object.assign(new type(), value),
        save: async (typeOrValue: unknown, value?: object) => {
            const row = value ?? typeOrValue
            if (row instanceof ProjectPipelineRunEntity) run = row
            if (row instanceof ProjectPipelineInstanceEntity) instance = row
            return row
        },
        insert: async (type: { name: string }, value: object) => {
            if (type.name === 'ProjectPipelineRoundEntity')
                rounds.push(Object.assign(new ProjectPipelineRoundEntity(), value))
        },
        find: async () => [],
        update: async () => undefined
    }
    const manager = {
        ...transaction,
        transaction: async (fn: (tx: typeof transaction) => Promise<unknown>) => fn(transaction)
    }
    let version = '1'
    const resolve = jest.fn(async (_scope: unknown, _input: ProjectPipelineJsonValue) => ({
        resolverRef: 'example.subject@1',
        objectKey: 'resolved-domain-subject',
        version,
        digest: version.repeat(64)
    }))
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineManagedStartService,
            { provide: CommandBus, useValue: { execute: jest.fn() } },
            ProjectPipelineRoundService,
            { provide: getRepositoryToken(XpertProject), useValue: { manager } },
            {
                provide: getRepositoryToken(ProjectPipelineInstanceEntity),
                useValue: {
                    manager,
                    findOneByOrFail: (where: { id: string }) => find(ProjectPipelineInstanceEntity, where)
                }
            },
            {
                provide: ProjectAccessRuntimeService,
                useValue: {
                    assertEdit: async () => ({ role: 'owner', applicationKey: 'platform', projectTypeKey: 'general' })
                }
            },
            { provide: ProjectPipelineConfigurationService, useValue: {} },
            {
                provide: ProjectPipelineRuntimeAdapterRegistry,
                useValue: { resolve: () => ({ resolve, checkCurrent: async () => true }) }
            },
            {
                provide: ProjectPipelineCoordinatorService,
                useValue: { advanceWithinTransaction: async () => ({ revision: 1 }) }
            },
            { provide: ProjectPipelineAssistantBridgeService, useValue: {} },
            { provide: ProjectPipelineRuntimeBridgeService, useValue: {} }
        ]
    }).compile()
    return {
        module,
        scope,
        resolve,
        rounds,
        binding,
        get run() {
            return run
        },
        changeVersion: () => {
            version = '2'
        },
        start: module.get(ProjectPipelineManagedStartService),
        next: module.get(ProjectPipelineRoundService),
        input: {
            bindingId,
            triggerKey: 'request-1',
            title: 'Example',
            context: {
                references: ['brief.md', 'https://example.test'],
                notes: 'Chinese narration',
                parameters: { installed: false }
            }
        }
    }
}

describe('durable Pipeline launch context', () => {
    it('defaults to empty context and rejects the removed objectKey request shape', () => {
        const request = { bindingId: randomUUID(), triggerKey: 'request', title: 'Example' }
        expect(projectPipelineStartSchema.parse(request).context).toEqual({})
        expect(projectPipelineStartSchema.safeParse({ ...request, objectKey: 'brief.md' }).success).toBe(false)
    })
    it('persists arbitrary JSON without replacing binding parameters or trusted scope', async () => {
        const f = await fixture()
        try {
            await f.start.start(f.scope, f.input)
            expect(f.run?.context).toEqual(f.input.context)
            expect(f.run?.bindingSnapshot?.parameters).toEqual({ installed: true })
            expect(f.resolve).toHaveBeenCalledWith(f.scope, f.input.context)
            expect(f.rounds[0].subjectVersionSet[0].objectKey).toBe('resolved-domain-subject')
        } finally {
            await f.module.close()
        }
    })
    it('replays identical requests and rejects changing context under the same trigger', async () => {
        const f = await fixture()
        try {
            const receipt = await f.start.start(f.scope, f.input)
            expect(await f.start.start(f.scope, f.input)).toEqual(receipt)
            await expect(
                f.start.start(f.scope, { ...f.input, context: { notes: 'Different input' } })
            ).rejects.toMatchObject({ response: { code: 'TRIGGER_CONFIGURATION_CONFLICT' } })
            expect(f.rounds).toHaveLength(1)
        } finally {
            await f.module.close()
        }
    })
    it('resolves the next round from persisted context instead of the internal subject key', async () => {
        const f = await fixture()
        try {
            const receipt = await f.start.start(f.scope, f.input)
            f.changeVersion()
            await f.next.next(f.scope, { instanceId: receipt.instanceId, requestId: randomUUID(), expectedRevision: 1 })
            expect(f.resolve).toHaveBeenLastCalledWith(f.scope, f.input.context)
            expect(f.rounds).toHaveLength(2)
            expect(f.rounds[1].subjectVersionSet[0].version).toBe('2')
        } finally {
            await f.module.close()
        }
    })
})
