jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { projectPipelineDefinitionSchema } from '@xpert-ai/contracts'
import { ProjectPipelineOperationRunnerService } from './pipeline-operation-runner.service'
import { ProjectPipelineAssistantBridgeService } from './pipeline-assistant-bridge.service'
import { ProjectPipelineDefinitionEntity, ProjectPipelineRunEntity } from '../persistence/pipeline.entity'

const definition = projectPipelineDefinitionSchema.parse({
    key: 'neutral.prepare',
    version: '1.0.0',
    title: 'Prepare',
    executionAuthority: 'platform',
    projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
    subjectResolverRef: 'neutral.subject@1',
    topology: { source: 'definition' },
    roles: [{ key: 'worker', allowedKinds: ['assistant'] }],
    lanes: [{ key: 'work', roleKey: 'worker', label: 'Work', order: 0 }],
    stages: [{ key: 'work', label: 'Work', order: 0 }],
    nodes: [
        {
            key: 'work',
            kind: 'work',
            stageKey: 'work',
            laneKey: 'work',
            executorSlot: 'worker',
            operationRef: 'neutral.prepare@1',
            completionRef: 'neutral.accept@1',
            inputBindings: {}
        },
        { key: 'done', kind: 'terminal', stageKey: 'work', outcome: 'accepted' }
    ],
    edges: [{ from: 'work', to: 'done' }],
    roundPolicy: {
        entryNodeKey: 'work',
        maxRounds: 3,
        onRework: 'await_new_subject_then_next_round',
        onLimit: 'attention',
        newVersionWhileActive: 'supersede_round',
        terminalOutcomes: ['accepted']
    },
    failurePolicy: { requiredNodeFailure: 'block_and_attention', unknownExecution: 'inspect_without_replay' }
})

it.each([false, true])(
    'preserves uncertainty only after the durable launch marker (dispatched=%s)',
    async (dispatched) => {
        const context = {
            projectId: randomUUID(),
            actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
        }
        const operation = {
            id: randomUUID(),
            runId: randomUUID(),
            nodeInstanceId: randomUUID(),
            context: { ...context, subjects: [] },
            kind: 'operation',
            handlerRef: 'neutral.prepare@1',
            attempt: 1
        }
        let worker: string
        const store = {
            resourcePreparation: jest.fn(),
            claim: jest.fn(async (_c, _id, owner: string) => {
                worker = owner
                return { operation, mode: 'execute', fence: 2 }
            }),
            settle: jest.fn(async (_c, _id, _worker, _fence, outcome) => outcome)
        }
        const repository = {
            manager: {
                findOneByOrFail: async (entity: unknown) =>
                    entity === ProjectPipelineRunEntity
                        ? {
                              definitionId: randomUUID(),
                              bindingSnapshot: {
                                  executorBindings: { worker: { kind: 'assistant', selectionKey: randomUUID() } }
                              }
                          }
                        : entity === ProjectPipelineDefinitionEntity
                          ? { definition }
                          : { nodeKey: 'work' }
            },
            findOneByOrFail: async () => ({
                dispatchStartedAt: dispatched ? new Date() : null,
                leaseOwner: worker,
                leaseFence: 2
            })
        }
        const observe = jest.fn(async () => {
            throw Object.assign(new Error('secret response'), { code: 'INPUT_UNAVAILABLE' })
        })
        const log = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
        try {
            const runner = new ProjectPipelineOperationRunnerService(
                repository as never,
                { assertEdit: jest.fn() } as never,
                store as never,
                {} as never,
                { inputs: jest.fn() } as never,
                {} as never,
                { observe } as never,
                {} as never
            )
            expect(await runner.run(context, operation.id)).toMatchObject({
                receipt: dispatched ? { status: 'unknown' } : { status: 'failed', code: 'INPUT_UNAVAILABLE' }
            })
            expect(observe).toHaveBeenCalledTimes(1)
            expect(JSON.stringify(log.mock.calls)).not.toContain('secret response')
            expect(log).toHaveBeenCalledWith(
                expect.objectContaining({ phase: 'prepare-or-observe', code: 'INPUT_UNAVAILABLE', attempt: 1 }),
                expect.any(String)
            )
        } finally {
            log.mockRestore()
        }
    }
)

it('settles an old unlaunched Assistant attempt without dispatching or consuming a review round', async () => {
    const row = { assistantIntent: null, dispatchStartedAt: null }
    const query = { addSelect: () => query, where: () => query, getOneOrFail: async () => row }
    const bridge = new ProjectPipelineAssistantBridgeService(
        { createQueryBuilder: () => query } as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    const resolve = jest.spyOn(bridge, 'resolve')
    const operation = { id: randomUUID() }
    const receipt = await bridge.observe(
        { actor: { tenantId: randomUUID(), organizationId: null, userId: randomUUID() }, projectId: randomUUID() },
        { operation, mode: 'inspect', fence: 1 } as never,
        randomUUID(),
        randomUUID()
    )
    expect(receipt).toEqual({ status: 'failed', receiptKey: operation.id, code: 'ASSISTANT_PREPARATION_INCOMPLETE' })
    expect(resolve).not.toHaveBeenCalled()
})
