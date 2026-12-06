jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
jest.mock('i18next', () => ({ t: (key: string, options: { runId: string }) => `${key}:${options.runId}` }))
import { EntityManager } from 'typeorm'
import { projectPipelineConfigurationSchema } from '@xpert-ai/contracts'
import { XpertProjectTask } from '../../entities/project-task.entity'
import {
    ProjectPipelineDefinitionEntity,
    ProjectPipelineNodeEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineTaskLinkEntity
} from '../persistence/pipeline.entity'
import type { PipelineTaskOwnership } from './pipeline-task-ownership'
import { pipelineTaskFacts } from './pipeline-task-facts'

const assistantId = '11111111-1111-4111-a111-111111111111'
const context = { projectId: 'project', actor: { tenantId: 'tenant', organizationId: 'org', userId: 'user' } }
const config = projectPipelineConfigurationSchema.parse({
    schemaVersion: 1,
    template: {
        key: 'inspect',
        version: '1.0.0',
        title: 'Inspect',
        executionAuthority: 'platform',
        projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
        subjectResolverRef: 'inspect.subject@1',
        topology: { source: 'definition' },
        roles: [{ key: 'worker', allowedKinds: ['assistant'] }],
        lanes: [{ key: 'work', roleKey: 'worker', label: 'Work', order: 0 }],
        stages: [{ key: 'review', label: 'Review', order: 0 }],
        nodes: [
            {
                key: 'inspect',
                kind: 'work',
                stageKey: 'review',
                laneKey: 'work',
                executorSlot: 'worker',
                operationRef: 'inspect.work@1',
                completionRef: 'inspect.accept@1',
                inputBindings: { subject: { from: 'subject' } }
            },
            { key: 'done', kind: 'terminal', stageKey: 'review', outcome: 'accepted' }
        ],
        edges: [{ from: 'inspect', to: 'done' }],
        roundPolicy: {
            entryNodeKey: 'inspect',
            maxRounds: 3,
            onRework: 'await_new_subject_then_next_round',
            onLimit: 'attention',
            newVersionWhileActive: 'supersede_round',
            terminalOutcomes: ['accepted']
        },
        failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' }
    },
    binding: {
        templateRef: 'inspect@1.0.0',
        roleBindings: { worker: { kind: 'assistant', selectionKey: assistantId } },
        executorBindings: { worker: { kind: 'assistant', selectionKey: assistantId, roleKey: 'worker' } },
        parameters: {},
        limits: { maxConcurrentExecutions: 1, maxTechnicalAttemptsPerNode: 3, runTimeoutMinutes: 60 }
    }
})

function fixture() {
    const tasks = ['valid', 'invalid'].map((id) =>
        Object.assign(new XpertProjectTask(), {
            id,
            controlKind: 'pipeline',
            pipelineInstanceId: id,
            providerKey: 'delivery'
        })
    )
    const ownership: PipelineTaskOwnership = {
        links: tasks.map(({ id }) =>
            Object.assign(new ProjectPipelineTaskLinkEntity(), {
                taskId: id,
                nodeInstanceId: id
            })
        ),
        nodes: tasks.map(({ id }) =>
            Object.assign(new ProjectPipelineNodeEntity(), {
                id,
                roundId: id,
                nodeKey: 'inspect'
            })
        ),
        rounds: tasks.map(({ id }) => Object.assign(new ProjectPipelineRoundEntity(), { id, runId: id })),
        runs: tasks.map(({ id }) =>
            Object.assign(new ProjectPipelineRunEntity(), {
                id,
                instanceId: id,
                definitionId: 'definition',
                bindingSnapshot: id === 'invalid' ? { ...config.binding, unsupportedField: true } : config.binding
            })
        ),
        definitions: [
            Object.assign(new ProjectPipelineDefinitionEntity(), {
                id: 'definition',
                definition: config.template
            })
        ]
    }
    const manager = Object.assign(Object.create(EntityManager.prototype) as EntityManager, {
        find: jest.fn(() => {
            throw new Error('Unexpected database read')
        })
    })
    return { tasks, ownership, manager }
}

it('rejects invalid snapshots without coercion while preserving facts from valid runs', async () => {
    const f = fixture()
    const before = structuredClone(f.ownership.runs.map((run) => run.bindingSnapshot))
    const result = await pipelineTaskFacts(f.manager, context, f.tasks, [], f.ownership)
    expect([...result.assignees]).toEqual([['valid', assistantId]])
    expect(result.diagnostics).toEqual([
        {
            providerKey: 'delivery',
            message: 'server-ai:Error.ProjectPipelineSnapshotInvalid:invalid'
        }
    ])
    expect(f.ownership.runs.map((run) => run.bindingSnapshot)).toEqual(before)
    expect(f.manager.find).not.toHaveBeenCalled()
})

it('does not substitute a valid run binding for a task owned by an invalid run', async () => {
    const f = fixture()
    const result = await pipelineTaskFacts(f.manager, context, [f.tasks[1]], [], f.ownership)
    expect(result.assignees.size).toBe(0)
    expect(result.services.size).toBe(0)
    expect(result.diagnostics).toHaveLength(1)
})
