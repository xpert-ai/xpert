jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Logger } from '@nestjs/common'
import { projectPipelineDefinitionSchema, type ProjectPipelineOperationReceipt } from '@xpert-ai/contracts'
import { ProjectPipelineOperationRunnerService } from './pipeline-operation-runner.service'
import type { PipelineOperationClaim } from './pipeline-operation.store'
import { ProjectPipelineDefinitionEntity, ProjectPipelineRunEntity } from '../persistence/pipeline.entity'

const definition = projectPipelineDefinitionSchema.parse({
    key: 'neutral.prepare',
    version: '1.0.0',
    title: 'Prepare',
    executionAuthority: 'platform',
    projectTypes: [{ applicationKey: 'platform', projectTypeKey: 'general' }],
    subjectResolverRef: 'neutral.subject@1',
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

function fixture(
    mode: PipelineOperationClaim['mode'],
    kind: 'operation' | 'policy' = 'operation',
    receipt?: ProjectPipelineOperationReceipt
) {
    const context = {
        projectId: randomUUID(),
        actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    }
    const operation = {
        id: randomUUID(),
        runId: randomUUID(),
        nodeInstanceId: randomUUID(),
        context: {
            ...context,
            subjects: [{ resolverRef: 'neutral.subject@1', objectKey: 'source', version: '1', digest: 'a'.repeat(64) }]
        },
        kind,
        handlerRef: 'neutral.prepare@1',
        completionRef: 'neutral.accept@1',
        attempt: 1,
        receipt
    }
    const checkCurrent = jest.fn<Promise<boolean>, unknown[]>(async () => false)
    const inspect = jest.fn(
        async (): Promise<ProjectPipelineOperationReceipt> => ({ status: 'unknown', receiptKey: operation.id })
    )
    const execute = jest.fn(
        async (): Promise<ProjectPipelineOperationReceipt> => ({
            status: 'succeeded',
            receiptKey: operation.id,
            outputs: {}
        })
    )
    const evaluate = jest.fn(async () => ({ status: 'accepted', evidence: [] }))
    const store = {
        resourcePreparation: jest.fn(),
        claim: jest.fn(async () => ({ operation, mode, fence: 2 })),
        beginDispatch: jest.fn(async () => true),
        settle: jest.fn(async (_c, _id, _worker, _fence, outcome) => outcome)
    }
    const repository = {
        manager: {
            findOneByOrFail: async (entity: unknown) =>
                entity === ProjectPipelineRunEntity
                    ? {
                          definitionId: randomUUID(),
                          bindingSnapshot: { executorBindings: { worker: { kind: 'service', selectionKey: 'worker' } } }
                      }
                    : entity === ProjectPipelineDefinitionEntity
                      ? { definition }
                      : { nodeKey: 'work' }
        }
    }
    const runner = new ProjectPipelineOperationRunnerService(
        repository as never,
        { assertEdit: jest.fn() } as never,
        store as never,
        {
            resolve: (adapter: string) => (adapter === 'subject' ? { checkCurrent } : { inspect, execute, evaluate })
        } as never,
        { inputs: jest.fn(), outputs: jest.fn(), verify: jest.fn() } as never,
        {} as never,
        {} as never,
        {} as never
    )
    return { run: () => runner.run(context, operation.id), checkCurrent, inspect, execute, evaluate, store, operation }
}

beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined)
    jest.spyOn(Logger.prototype, 'debug').mockImplementation(() => undefined)
})
afterEach(() => jest.restoreAllMocks())

it('rejects obsolete acceptance while retaining the exact successful execution receipt', async () => {
    const receipt: ProjectPipelineOperationReceipt = { status: 'succeeded', receiptKey: 'original', outputs: {} }
    const f = fixture('evaluate', 'operation', receipt)
    expect(await f.run()).toEqual({ receipt, completion: { status: 'rejected', code: 'SUBJECT_SUPERSEDED' } })
    expect(f.execute).not.toHaveBeenCalled()
    expect(f.inspect).not.toHaveBeenCalled()
    expect(f.evaluate).not.toHaveBeenCalled()
})

it('terminates an obsolete pure policy without reevaluating it', async () => {
    const f = fixture('inspect', 'policy')
    expect(await f.run()).toEqual({
        receipt: { status: 'failed', receiptKey: f.operation.id, code: 'SUBJECT_SUPERSEDED' },
        completion: undefined
    })
    expect(f.evaluate).not.toHaveBeenCalled()
})

it('fails a confirmed obsolete input before dispatch without executing it', async () => {
    const f = fixture('execute')
    expect(await f.run()).toMatchObject({ receipt: { status: 'failed', code: 'SUBJECT_SUPERSEDED' } })
    expect(f.store.beginDispatch).not.toHaveBeenCalled()
    expect(f.execute).not.toHaveBeenCalled()
})

it('continues inspecting an uncertain side effect on an obsolete subject without replay', async () => {
    const f = fixture('inspect')
    expect(await f.run()).toMatchObject({ receipt: { status: 'unknown', receiptKey: f.operation.id } })
    expect(f.inspect).toHaveBeenCalledTimes(1)
    expect(f.execute).not.toHaveBeenCalled()
})

it('retains late runtime success but rejects acceptance if the subject changes during execution', async () => {
    const f = fixture('execute')
    f.checkCurrent.mockResolvedValueOnce(true).mockResolvedValue(false)
    expect(await f.run()).toMatchObject({
        receipt: { status: 'succeeded' },
        completion: { status: 'rejected', code: 'SUBJECT_SUPERSEDED' }
    })
    expect(f.execute).toHaveBeenCalledTimes(1)
    expect(f.evaluate).not.toHaveBeenCalled()
})

it.each(['INPUT_UNAVAILABLE', 'ACCESS_DENIED'])('does not classify temporary %s as obsolescence', async (code) => {
    const receipt: ProjectPipelineOperationReceipt = { status: 'succeeded', receiptKey: 'original', outputs: {} }
    const f = fixture('evaluate', 'operation', receipt)
    f.checkCurrent.mockRejectedValue(Object.assign(new Error('private provider response'), { code }))
    expect(await f.run()).toEqual({ receipt, completion: { status: 'pending', code: 'EVALUATION_UNAVAILABLE' } })
    expect(f.execute).not.toHaveBeenCalled()
    expect(JSON.stringify(jest.mocked(Logger.prototype.warn).mock.calls)).not.toContain('private provider response')
})
