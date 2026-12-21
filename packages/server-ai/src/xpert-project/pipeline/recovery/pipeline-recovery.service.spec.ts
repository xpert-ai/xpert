jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { UserType } from '@xpert-ai/contracts'
import {
    RequestContext,
    ProjectPipelineRuntimeAdapterRegistry,
    ProjectPipelineContributionRegistry
} from '@xpert-ai/plugin-sdk'
import { createExecutionIdentity } from '@xpert-ai/server-core'
import { ProjectPipelineRecoveryService } from './pipeline-recovery.service'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'
import { ProjectPipelineRecoveryStore } from './pipeline-recovery.store'
import { ProjectPipelineEvidenceService } from '../runtime/pipeline-evidence.service'
import { ProjectPipelineAssistantBridgeService } from '../runtime/pipeline-assistant-bridge.service'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'

it('allows only a live human manager and validates original execution identity before reconciliation', async () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const originalUserId = randomUUID()
    const context = { actor, projectId: randomUUID() }
    const intent = {
        userId: originalUserId,
        xpertId: randomUUID(),
        workspaceId: randomUUID(),
        publishedVersion: '1',
        executionId: randomUUID(),
        conversationId: randomUUID(),
        input: { prompt: 'Continue', context: {} }
    }
    const operation = Object.assign(new ProjectPipelineOperationEntity(), {
        id: randomUUID(),
        kind: 'operation',
        state: 'failed',
        handlerRef: 'fixture.operation@1',
        completionRef: 'fixture.completion@1',
        attempt: 3,
        context: { ...context, actor: { ...actor, userId: originalUserId }, subjects: [] },
        assistantIntent: intent
    })
    let canReviewIsolation = false
    const request = jest.fn(
        async (
            _c,
            _input,
            mode,
            authorize: () => Promise<void>,
            assistant: (row: ProjectPipelineOperationEntity) => Promise<void>,
            checked?: ProjectPipelineOperationEntity
        ) => {
            await authorize()
            if (mode === 'retry-isolated-once') await assistant(operation)
            return checked ? null : operation
        }
    )
    const complete = jest.fn(async (_c, _claim, _receipt, _completion, authorize: () => Promise<void>) => {
        await authorize()
    })
    const release = jest.fn()
    const recoveredInterruption = jest.fn()
    const reconcile = jest.fn(async (): Promise<object | null> => ({}))
    const collect = jest.fn(async (): Promise<object | null> => null)
    const adapter: { reconcile?: typeof reconcile; collect: typeof collect } = { reconcile, collect }
    const assertEdit = jest.fn(async () => ({}))
    const assertManage = jest.fn(async () => ({ role: 'manager' }))
    const verifyOutputs = jest.fn()
    const target = jest.fn(async () => ({ workspaceId: intent.workspaceId, publishedVersion: '1' }))
    const commands = jest.fn(async () =>
        createExecutionIdentity(
            { id: originalUserId, tenantId: actor.tenantId, type: UserType.USER },
            { ...actor, userId: originalUserId, kind: 'user' }
        )
    )
    const executor = { kind: 'assistant' }
    const catalog = jest.fn(() => [
        {
            descriptors: [
                {
                    kind: 'operation',
                    ref: operation.handlerRef,
                    effects: 'isolated_write',
                    idempotency: 'keyed_receipt',
                    retry: 'after_confirmed_failure'
                }
            ]
        }
    ])
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineRecoveryService,
            {
                provide: ProjectPipelineRecoveryStore,
                useValue: {
                    request,
                    complete,
                    release,
                    recoveredInterruption,
                    operation: async () => operation,
                    current: jest.fn(async () => ({
                        canReviewIsolation,
                        canReplay:
                            operation.receipt?.status !== 'failed' ||
                            operation.receipt.code !== 'ASSISTANT_OWNER_LOST_UNCONFIRMED',
                        instance: { id: 'instance', title: 'Delivery' },
                        round: { id: 'round', runId: 'run' },
                        node: { roundId: 'round', projection: { title: 'Verify' } },
                        run: {
                            id: 'run',
                            instanceId: 'instance',
                            bindingSnapshot: { executorBindings: { worker: executor } }
                        },
                        spec: { executorSlot: 'worker' }
                    }))
                }
            },
            { provide: ProjectAccessRuntimeService, useValue: { assertEdit, assertManage } },
            {
                provide: ProjectPipelineRuntimeAdapterRegistry,
                useValue: {
                    resolve: (kind: string) =>
                        kind === 'assistant_operation'
                            ? adapter
                            : { evaluate: async () => ({ status: 'accepted', evidence: [] }) }
                }
            },
            { provide: ProjectPipelineContributionRegistry, useValue: { listForActor: catalog } },
            {
                provide: ProjectPipelineEvidenceService,
                useValue: { inputs: jest.fn(), outputs: verifyOutputs, verify: jest.fn() }
            },
            {
                provide: ProjectPipelineAssistantBridgeService,
                useValue: { resolve: target, checkOperation: jest.fn(), checkRetry: jest.fn() }
            },
            { provide: CommandBus, useValue: { execute: commands } }
        ]
    }).compile()
    const service = module.get(ProjectPipelineRecoveryService)
    const input = { key: 'reconcile-result', operationId: operation.id, version: '1' }
    const user = jest
        .spyOn(RequestContext, 'currentUser')
        .mockReturnValue({ id: actor.userId, type: UserType.COMMUNICATION })
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(undefined)
    try {
        await expect(service.submit(context, operation, input)).rejects.toMatchObject({ status: 403 })
        expect(request).not.toHaveBeenCalled()
        user.mockReturnValue({ id: actor.userId, type: UserType.USER })
        assertManage.mockResolvedValueOnce({ role: 'assistant' })
        await expect(service.submit(context, operation, input)).rejects.toMatchObject({ status: 403 })
        expect(request).not.toHaveBeenCalled()
        target.mockResolvedValueOnce({ workspaceId: intent.workspaceId, publishedVersion: '2' })
        await expect(service.submit(context, operation, input)).rejects.toThrow()
        expect(reconcile).not.toHaveBeenCalled()
        expect(release).toHaveBeenCalledTimes(1)
        await service.submit(context, operation, input)
        expect(reconcile).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: { ...actor, userId: originalUserId },
                executor: intentWithoutInput(intent)
            })
        )
        expect(verifyOutputs).toHaveBeenCalledTimes(1)
        expect(complete).toHaveBeenCalledWith(
            context,
            operation,
            expect.objectContaining({ status: 'succeeded' }),
            { status: 'accepted', evidence: [] },
            expect.any(Function)
        )
        expect(assertEdit).toHaveBeenCalledWith(
            expect.objectContaining({ actor: { ...actor, userId: originalUserId } })
        )
        operation.receipt = { status: 'failed', code: 'ASSISTANT_OWNER_LOST_UNCONFIRMED', receiptKey: operation.id }
        const previousRequests = request.mock.calls.length
        await expect(service.submit(context, operation, { ...input, key: 'retry-once' })).rejects.toThrow()
        expect(request).toHaveBeenCalledTimes(previousRequests)
        expect(await service.describe(context, operation)).toMatchObject({
            recoveryState: 'available',
            notificationLabel: { run: 'Delivery', node: 'Verify' },
            items: [{ key: 'reconcile-result' }]
        })
        const current = jest.mocked(module.get(ProjectPipelineRecoveryStore).current)
        current.mockRejectedValueOnce(pipelineProjectionConflict('RECOVERY_EXECUTION_NOT_SETTLED'))
        const waiting = await service.describe(context, operation)
        expect(waiting).toMatchObject({ recoveryState: 'unavailable', items: [] })
        expect(waiting.messages[0].zh_Hans).toContain('尚未确认结束')
        reconcile.mockResolvedValueOnce(null)
        await expect(service.submit(context, operation, input)).rejects.toMatchObject({
            response: { code: 'RECOVERY_RESULT_NOT_READY' }
        })
        expect(complete).toHaveBeenCalledTimes(1)
        expect(release).toHaveBeenCalledTimes(3)
        const failedRead = new Error('unavailable')
        reconcile.mockRejectedValueOnce(failedRead)
        await expect(service.submit(context, operation, input)).rejects.toBe(failedRead)
        expect(complete).toHaveBeenCalledTimes(1)
        expect(release).toHaveBeenCalledTimes(4)
        canReviewIsolation = true
        const isolated = { ...input, key: 'retry-isolated-once' }
        expect((await service.describe(context, operation)).items.map((item) => item.key)).toEqual([
            'reconcile-result',
            isolated.key
        ])
        const external = () => [
            {
                descriptors: [
                    {
                        kind: 'operation',
                        ref: operation.handlerRef,
                        effects: 'external_write',
                        idempotency: 'keyed_receipt',
                        retry: 'after_confirmed_failure'
                    }
                ]
            }
        ]
        catalog.mockImplementationOnce(external)
        expect((await service.describe(context, operation)).items.map((item) => item.key)).toEqual(['reconcile-result'])
        catalog.mockImplementationOnce(external)
        await expect(service.submit(context, operation, isolated)).rejects.toThrow()
        const grants = () => request.mock.calls.filter((call) => call[5] === operation).length
        reconcile.mockResolvedValueOnce({})
        await expect(service.submit(context, operation, isolated)).rejects.toThrow()
        expect(collect).not.toHaveBeenCalled()
        reconcile.mockResolvedValueOnce(null)
        collect.mockRejectedValueOnce(failedRead)
        await expect(service.submit(context, operation, isolated)).rejects.toBe(failedRead)
        reconcile.mockResolvedValueOnce(null)
        collect.mockResolvedValueOnce({})
        await expect(service.submit(context, operation, isolated)).rejects.toThrow()
        expect(grants()).toBe(0)
        reconcile.mockResolvedValueOnce(null)
        await service.submit(context, operation, isolated)
        expect(grants()).toBe(1)
        expect(complete).toHaveBeenCalledTimes(1)
        canReviewIsolation = false
        delete adapter.reconcile
        const missing = await service.describe(context, operation)
        expect(missing).toMatchObject({ recoveryState: 'unavailable', items: [] })
        expect(missing.messages.some((message) => message.zh_Hans?.includes('暂不支持核验'))).toBe(true)
        expect(missing.messages.some((message) => message.zh_Hans?.includes('禁止重新派发'))).toBe(true)
        executor.kind = 'service'
        const unavailable = await service.describe(context, operation)
        expect(unavailable).toMatchObject({ recoveryState: 'unavailable', items: [] })
        expect(unavailable.messages).not.toHaveLength(0)
        operation.leaseExpiresAt = new Date(Date.now() + 120_000)
        expect(await service.describe(context, operation)).toMatchObject({ recoveryState: 'checking', items: [] })
        operation.state = 'pending'
        operation.receipt = { status: 'pending', code: 'ASSISTANT_OWNER_LOST_PENDING', receiptKey: operation.id }
        const pending = await service.describe(context, operation)
        expect(pending.items).toEqual([])
        expect(pending.messages[0].zh_Hans).toContain('尚未确认结束')
        assertManage.mockResolvedValueOnce({ role: 'assistant' })
        expect(await service.describe(context, operation)).toMatchObject({ items: [], messages: [] })
        operation.state = 'accepted'
        operation.receipt = { status: 'succeeded', receiptKey: operation.id, outputs: {} }
        expect(await service.describe(context, operation)).toMatchObject({ items: [], messages: [] })
        expect(recoveredInterruption).not.toHaveBeenCalled()
        operation.receipt.control = {
            version: 1,
            source: 'platform',
            subject: { kind: 'execution', id: operation.id },
            scope: 'owned_subtree',
            state: 'settled',
            desired: 'terminated',
            taskId: randomUUID(),
            rootId: randomUUID(),
            revision: 1,
            executionId: operation.id,
            threadId: 'thread',
            observedAt: new Date().toISOString()
        }
        recoveredInterruption.mockResolvedValueOnce(false).mockResolvedValueOnce(true)
        expect(await service.describe(context, operation)).toMatchObject({ items: [], messages: [] })
        const recovered = await service.describe(context, operation)
        expect(recovered.items).toEqual([])
        expect(recovered.messages[0].zh_Hans).toContain('交付证据已核验通过')
    } finally {
        jest.restoreAllMocks()
        await module.close()
    }
})
function intentWithoutInput(value: {
    input: unknown
    userId: string
    xpertId: string
    workspaceId: string
    publishedVersion: string
    executionId: string
    conversationId: string
}) {
    const { input, ...executor } = value
    return executor
}
