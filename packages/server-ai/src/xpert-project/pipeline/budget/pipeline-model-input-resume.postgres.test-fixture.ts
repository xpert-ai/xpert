import { randomUUID } from 'node:crypto'
import type { DataSource } from 'typeorm'
import { XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { ChatConversationThread } from '../../../chat-conversation/conversation-thread.entity'
import { AgentRuntimeInbox } from '../../../handoff/runtime-messaging/runtime-message.entity'
import { ProjectPipelineOperationEntity, ProjectPipelineRoundEntity } from '../persistence/pipeline.entity'
import type { PipelineModelBudgetCall } from './pipeline-model-budget.command'
import { ProjectPipelineModelBudgetStore } from './pipeline-model-budget.store'

type Fixture = {
    db: DataSource
    native(): Promise<{ budget: ProjectPipelineModelBudgetStore; operation: ProjectPipelineOperationEntity }>
    continuation(
        source: string
    ): Promise<{ id: string; inboxId: string; threadId: string; call: PipelineModelBudgetCall }>
}

export function registerModelInputResumeTests(fixture: () => Fixture) {
    it('resumes a delivered continuation after human input without redelivering or double charging', async () => {
        const { db, native, continuation } = fixture()
        const f = await native(),
            c = await continuation(f.operation.id)
        await db.getRepository(AgentRuntimeInbox).update(c.inboxId, { state: 'processed' })
        await db.getRepository(XpertAgentExecution).update(c.id, { status: XpertAgentExecutionStatusEnum.INTERRUPTED })
        await db.getRepository(ChatConversationThread).update(
            { threadId: c.threadId },
            {
                runControl: { executionId: c.id, state: 'input_wait' }
            }
        )
        await expect(f.budget.admit(c.call)).rejects.toMatchObject({ response: { reason: 'execution_not_running' } })
        await db.getRepository(XpertAgentExecution).update(c.id, { status: XpertAgentExecutionStatusEnum.RUNNING })
        await db.getRepository(ChatConversationThread).update(
            { threadId: c.threadId },
            {
                runControl: { executionId: c.id, state: 'running' }
            }
        )
        // Reconstruct the service to exercise persisted identity, including after a host restart.
        const restored = new ProjectPipelineModelBudgetStore(db)
        await expect(restored.admit(c.call)).resolves.toBe(true)
        await restored.settle({ ...c.call, actualTokens: 9 })
        await expect(restored.admit(c.call)).rejects.toMatchObject({
            response: { code: 'MODEL_BUDGET_REQUEST_REPLAY' }
        })
        expect(await db.getRepository(AgentRuntimeInbox).findOneByOrFail({ id: c.inboxId })).toMatchObject({
            state: 'processed',
            phase: 'started',
            claim: { consumer: { executionId: c.id } }
        })
    })

    it.each(['cancelled', 'superseded', 'paused', 'foreign_owner', 'ended', 'reserved', 'blocked'] as const)(
        'does not authorize a delivered continuation when %s',
        async (change) => {
            const { db, native, continuation } = fixture()
            const f = await native(),
                c = await continuation(f.operation.id)
            await db.getRepository(AgentRuntimeInbox).update(c.inboxId, { state: 'processed' })
            if (change === 'cancelled')
                await db
                    .getRepository(ProjectPipelineOperationEntity)
                    .update(f.operation.id, { cancelRequestedAt: new Date() })
            if (change === 'superseded')
                await db.getRepository(ProjectPipelineRoundEntity).update(f.operation.roundId, { state: 'superseded' })
            if (change === 'paused' || change === 'foreign_owner')
                await db.getRepository(ChatConversationThread).update(
                    { threadId: c.threadId },
                    {
                        runControl: {
                            executionId: change === 'foreign_owner' ? randomUUID() : c.id,
                            state: change === 'paused' ? 'paused' : 'running'
                        }
                    }
                )
            if (change === 'ended')
                await db
                    .getRepository(XpertAgentExecution)
                    .update(c.id, { status: XpertAgentExecutionStatusEnum.SUCCESS })
            if (change === 'reserved')
                await db.getRepository(AgentRuntimeInbox).update(c.inboxId, { phase: 'reserved' })
            if (change === 'blocked') await db.getRepository(AgentRuntimeInbox).update(c.inboxId, { state: 'blocked' })
            await expect(f.budget.admit(c.call)).rejects.toMatchObject({
                response: { code: 'MODEL_BUDGET_EXECUTION_CLOSED' }
            })
        }
    )
}
