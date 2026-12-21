import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import {
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    RequestContext,
    type ProjectPipelineContext
} from '@xpert-ai/plugin-sdk'
import {
    SecretTokenBindingType,
    UserType,
    projectPipelineCompletionReceiptSchema,
    projectPipelineOperationReceiptSchema,
    type ProjectPipelineOperationAction,
    type ProjectPipelineOperationActions
} from '@xpert-ai/contracts'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import type { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { permitsPipelineReplay } from '../runtime/pipeline-retry'
import { ProjectPipelineEvidenceService } from '../runtime/pipeline-evidence.service'
import { ProjectPipelineAssistantBridgeService } from '../runtime/pipeline-assistant-bridge.service'
import { pipelineAssistantIntentSchema } from '../runtime/pipeline-assistant-intent.schema'
import { pipelineProjectionConflict } from '../projection/pipeline-projection.errors'
import { ProjectPipelineRecoveryStore } from './pipeline-recovery.store'
import { recoveryKeys, recoveryVersion } from './pipeline-recovery-record'

const label = (en_US: string, zh_Hans: string) => ({ en_US, zh_Hans })
const waitingForSettlement = label(
    'The original execution or its child tasks have not confirmed termination. Wait for confirmation before checking results.',
    '原执行或子任务尚未确认结束。请等待状态更新，暂不能核验或重新派发。'
)

function recoveryBlocker(error: ConflictException) {
    const response = error.getResponse()
    if (typeof response !== 'object' || !('code' in response)) return
    switch (response.code) {
        case 'RECOVERY_EXECUTION_NOT_SETTLED':
            return waitingForSettlement
        case 'RUN_TIME_LIMIT_EXCEEDED':
            return label(
                'This run has reached its time limit. Recovery is unavailable.',
                '本次运行已超过时限，无法恢复。'
            )
        case 'RECOVERY_STATE_CONFLICT':
            return label(
                'Recovery is unavailable for this attempt. Check the current round and latest execution.',
                '此执行记录当前不符合恢复条件。请核对当前轮次与最新执行记录。'
            )
    }
}

/** Host-only availability; presentation text must not determine whether recovery needs attention. */
export interface PipelineRecoveryActions extends ProjectPipelineOperationActions {
    notificationLabel?: { run: string; node: string }
    recoveryState: /** No recovery action is currently permitted. */
        | 'unavailable'
        /** At least one recovery action is currently permitted. */
        | 'available'
        /** An authorized recovery check holds the current lease. */
        | 'checking'
}

@Injectable()
export class ProjectPipelineRecoveryService {
    constructor(
        private readonly store: ProjectPipelineRecoveryStore,
        private readonly access: ProjectAccessRuntimeService,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry,
        private readonly catalog: ProjectPipelineContributionRegistry,
        private readonly evidence: ProjectPipelineEvidenceService,
        private readonly assistants: ProjectPipelineAssistantBridgeService,
        private readonly commands: CommandBus
    ) {}

    handles(key: string) {
        return recoveryKeys.some((value) => value === key)
    }

    private async authorize(c: ProjectPipelineContext) {
        const principal = RequestContext.currentApiPrincipal()
        const interactive =
            !principal ||
            (principal.principalType === 'client_secret' &&
                principal.clientSecretBindingType === SecretTokenBindingType.USER_XPERT &&
                principal.resourceScope?.kind === 'assistant')
        if (
            !interactive ||
            RequestContext.currentUser()?.type !== UserType.USER ||
            RequestContext.currentUserId() !== c.actor.userId ||
            RequestContext.currentTenantId() !== c.actor.tenantId ||
            (RequestContext.getOrganizationId() ?? null) !== (c.actor.organizationId ?? null)
        )
            throw new ForbiddenException()
        if ((await this.access.assertManage(c)).role === 'assistant') throw new ForbiddenException()
    }

    async describe(
        c: ProjectPipelineContext,
        operation: ProjectPipelineOperationEntity
    ): Promise<PipelineRecoveryActions> {
        const result: PipelineRecoveryActions = {
            operationId: operation.id,
            messages: [],
            items: [],
            recoveryState: 'unavailable'
        }
        const pendingLoss =
            operation.state === 'pending' &&
            operation.receipt?.status === 'pending' &&
            operation.receipt.code === 'ASSISTANT_OWNER_LOST_PENDING'
        const acceptedAfterStop =
            operation.state === 'accepted' &&
            operation.receipt?.status === 'succeeded' &&
            operation.receipt.control?.source === 'platform' &&
            operation.receipt.control.desired === 'terminated'
        if (operation.state !== 'failed' && !pendingLoss && !acceptedAfterStop) return result
        try {
            await this.authorize(c)
            if (acceptedAfterStop) {
                if (await this.store.recoveredInterruption(c, operation))
                    result.messages.push(
                        label(
                            'The original execution was interrupted. Delivery evidence was verified without dispatching another execution. The interruption remains on record.',
                            '原执行已中断，交付证据已核验通过。系统保留了中断记录，未重新派发。'
                        )
                    )
                return result
            }
            if (pendingLoss) {
                result.messages.push(waitingForSettlement)
                return result
            }
            const row = await this.store.operation(c, operation.id)
            const { instance, run, round, node, spec, canReplay, canReviewIsolation } = await this.store.current(c, row)
            if (run.instanceId === instance.id && round.runId === run.id && node.roundId === round.id)
                result.notificationLabel = { run: instance.title, node: node.projection.title }
            result.messages.push(
                label(
                    'This node failed. Recovery preserves completed upstream work and the failure history.',
                    '此节点执行失败。手动恢复会保留已完成的上游工作和失败历史。'
                )
            )
            if (row.leaseExpiresAt && row.leaseExpiresAt.getTime() > Date.now()) {
                result.recoveryState = 'checking'
                result.messages.push(label('A recovery check is in progress.', '正在核验恢复结果，请稍候。'))
                return result
            }
            const isolated = canReviewIsolation && this.supportsIsolatedReview(c, row)
            if (!canReplay && !isolated)
                result.messages.push(
                    label(
                        'The execution owner was lost. Existing work may be recovered, but replay is unsafe.',
                        '执行进程失联，已有工具或子任务的影响尚不能排除。仅可核验原结果，禁止重新派发。'
                    )
                )
            const executor = run.bindingSnapshot.executorBindings?.[spec.executorSlot]
            if (executor?.kind === 'assistant') await this.assistants.checkOperation(c, row)
            if (
                executor?.kind === 'assistant' &&
                row.assistantIntent &&
                this.adapters.resolve('assistant_operation', row.handlerRef, c.actor).reconcile
            ) {
                result.items.push({
                    key: 'reconcile-result',
                    version: recoveryVersion(row),
                    title: label('Recover completed result', '核验已有结果并继续'),
                    confirmation: label(
                        'Revalidate existing evidence and advance only if completion is proven. This does not start another execution.',
                        '确认重新核验已有交付证据，仅在完成条件满足时推进流程。此操作不会启动新的执行。'
                    )
                })
                if (isolated) {
                    await this.assistants.checkRetry(c, row)
                    result.messages.push(
                        label(
                            'The original execution stopped with one tool result unconfirmed. Check its effects before authorizing a new attempt. Existing results take priority.',
                            '原执行已终止，有一条工具调用未收到回执。请先核对执行记录和工具影响。已有结果应优先核验。'
                        )
                    )
                    result.items.push({
                        key: 'retry-isolated-once',
                        version: recoveryVersion(row),
                        title: label('Authorize one isolated retry', '授权同轮重试一次'),
                        confirmation: label(
                            'I checked the interrupted tool and confirmed that a new isolated attempt is safe. If no result exists, run this node once more in this round, including model costs.',
                            '我已核对中断工具的影响，确认可安全重新执行。若无已提交结果，授权在本轮重新执行此节点一次，并承担模型费用。'
                        )
                    })
                }
            } else if (!canReplay && executor?.kind === 'assistant') {
                result.messages.push(
                    label(
                        'This step has no verifier for the original result. Ask the application administrator to check the original delivery.',
                        '此节点暂不支持核验原结果。请联系应用管理员核对原任务的交付记录。'
                    )
                )
            }
            if (canReplay && row.attempt < 20 && this.retrySupported(c, row))
                result.items.push({
                    key: 'retry-once',
                    version: recoveryVersion(row),
                    title: label('Authorize one retry', '授权再试一次'),
                    confirmation: label(
                        'Authorize one new execution of this node, including its declared side effects and model costs. Existing completion must be checked first.',
                        '确认授权此节点再执行一次，包括该节点声明的副作用和模型费用。应先核验是否已有完成结果。'
                    )
                })
            if (result.items.length) result.recoveryState = 'available'
        } catch (error) {
            if (error instanceof ForbiddenException) return result
            if (!(error instanceof ConflictException)) throw error
            const reason = recoveryBlocker(error)
            if (reason) result.messages.push(reason)
        }
        return result
    }

    private retrySupported(c: ProjectPipelineContext, row: ProjectPipelineOperationEntity) {
        return this.catalog
            .listForActor(c.actor)
            .some((entry) =>
                entry.descriptors.some(
                    (item) =>
                        item.kind === 'operation' && item.ref === row.handlerRef && permitsPipelineReplay(row, item)
                )
            )
    }

    private supportsIsolatedReview(c: ProjectPipelineContext, row: ProjectPipelineOperationEntity) {
        if (
            row.attempt >= 20 ||
            row.receipt?.status !== 'failed' ||
            row.receipt.code !== 'ASSISTANT_OWNER_LOST_UNCONFIRMED'
        )
            return false
        const matches = this.catalog
            .listForActor(c.actor)
            .flatMap((entry) => entry.descriptors)
            .filter((item) => item.kind === 'operation' && item.ref === row.handlerRef)
        const descriptor = matches[0]
        return (
            matches.length === 1 &&
            descriptor.kind === 'operation' &&
            descriptor.retry === 'after_confirmed_failure' &&
            descriptor.effects === 'isolated_write' &&
            descriptor.idempotency === 'keyed_receipt'
        )
    }

    async submit(
        c: ProjectPipelineContext,
        operation: ProjectPipelineOperationEntity,
        input: ProjectPipelineOperationAction
    ) {
        await this.authorize(c)
        const mode = recoveryKeys.find((key) => key === input.key)
        if (!mode || operation.id !== input.operationId) throw pipelineProjectionConflict('RECOVERY_STATE_CONFLICT')
        if (mode === 'retry-once' && (operation.attempt >= 20 || !this.retrySupported(c, operation)))
            throw pipelineProjectionConflict('OPERATION_RETRY_UNSAFE')
        const request = (checkedClaim?: ProjectPipelineOperationEntity) =>
            this.store.request(
                c,
                input,
                mode,
                () => this.authorize(c),
                async (row) => {
                    await this.assistants.checkOperation(c, row)
                    if (mode === 'retry-isolated-once') {
                        if (!this.supportsIsolatedReview(c, row))
                            throw pipelineProjectionConflict('OPERATION_RETRY_UNSAFE')
                        await this.assistants.checkRetry(c, row)
                    }
                },
                checkedClaim
            )
        const claim = await request()
        if (!claim) return
        try {
            const intent = pipelineAssistantIntentSchema.parse(claim.assistantIntent)
            const actor = { ...claim.context.actor, userId: intent.userId ?? claim.context.actor.userId }
            const identity = await this.commands.execute(
                new ResolveExecutionIdentityCommand({ ...actor, kind: 'user' })
            )
            const outcome = await runWithExecutionIdentity(identity, async () => {
                const context = {
                    ...claim.context,
                    actor,
                    executor: {
                        userId: intent.userId,
                        xpertId: intent.xpertId,
                        workspaceId: intent.workspaceId,
                        publishedVersion: intent.publishedVersion,
                        executionId: intent.executionId,
                        conversationId: intent.conversationId
                    }
                }
                await this.access.assertEdit(context)
                await this.assistants.checkOperation(context, operation, intent.xpertId)
                const target = await this.assistants.resolve(context, intent.xpertId)
                if (target.workspaceId !== intent.workspaceId || target.publishedVersion !== intent.publishedVersion)
                    throw pipelineProjectionConflict('EXECUTOR_VERSION_CHANGED')
                const current = async () => {
                    await this.access.assertEdit(context)
                    for (const subject of context.subjects)
                        if (
                            !(await this.adapters
                                .resolve('subject', subject.resolverRef, actor)
                                .checkCurrent(context, subject))
                        )
                            throw pipelineProjectionConflict('SUBJECT_SUPERSEDED')
                    await this.evidence.inputs(context)
                }
                await current()
                const adapter = this.adapters.resolve('assistant_operation', claim.handlerRef, actor)
                if (!adapter.reconcile) throw pipelineProjectionConflict('RECOVERY_UNSUPPORTED')
                const outputs = await adapter.reconcile(context)
                if (mode === 'retry-isolated-once') {
                    // Only an explicit absence from both domain reads permits a fresh operation.
                    // Existing evidence must go through ordinary reconciliation, never replay.
                    if (outputs !== null || (await adapter.collect(context)) !== null)
                        throw pipelineProjectionConflict('OPERATION_RETRY_UNSAFE')
                    await current()
                    return null
                }
                if (!outputs) throw pipelineProjectionConflict('RECOVERY_RESULT_NOT_READY')
                const receipt = projectPipelineOperationReceiptSchema.parse({
                    status: 'succeeded',
                    receiptKey: claim.id,
                    execution: claim.receipt?.execution,
                    control: claim.receipt?.control,
                    outputs
                })
                const { spec } = await this.store.current(c, claim)
                await this.evidence.outputs(context, spec, receipt)
                const completion = projectPipelineCompletionReceiptSchema.parse(
                    await this.adapters.resolve('completion', claim.completionRef, actor).evaluate(context, receipt)
                )
                if (completion.status !== 'accepted') throw pipelineProjectionConflict('RECOVERY_RESULT_NOT_READY')
                for (const reference of completion.evidence) await this.evidence.verify(context, reference)
                await current()
                return { receipt, completion }
            })
            if (outcome === null) {
                await request(claim)
                return
            }
            await this.store.complete(c, claim, outcome.receipt, outcome.completion, () => this.authorize(c))
        } finally {
            await this.store.release(c, claim)
        }
    }
}
