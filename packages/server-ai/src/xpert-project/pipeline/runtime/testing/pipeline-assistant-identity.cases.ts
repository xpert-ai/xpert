import { randomUUID } from 'node:crypto'
import { ChatConversation } from '../../../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../../../xpert-agent-execution/agent-execution.entity'
import { XpertProjectTaskExecution } from '../../../entities/project-task-execution.entity'
import { ProjectPipelineOperationEntity } from '../../persistence/pipeline.entity'
import { ProjectPipelineOperationObserverService } from '../pipeline-operation-observer.service'
import { nativeCompletion } from './control-evidence.fixture'
import type { managedPipelineFixture } from './pipeline-managed.fixture'

export function registerAssistantIdentityCases(f: ReturnType<typeof managedPipelineFixture>) {
    const attempt = (sourceKey: string) => f.db.manager.findOneByOrFail(XpertProjectTaskExecution, { sourceKey })
    const observe = async (id: string) => {
        await f.readyAgain(id)
        await f.request(() => f.runner.run(f.context, id))
    }

    function nativeRun(mode: 'primary' | 'late' | 'branch' | 'unrelated' | 'user' | 'project' | 'assistant') {
        const threadId = randomUUID()
        f.nativeStart.mockImplementationOnce(async ({ executionId, conversationId, xpertId }) => {
            const { actor, projectId } = f.context
            const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId, createdById: actor.userId }
            await f.db.manager.save(ChatConversation, {
                ...scope,
                id: conversationId,
                projectId: mode === 'project' ? randomUUID() : projectId,
                xpertId,
                threadId: mode === 'branch' || mode === 'unrelated' ? randomUUID() : threadId,
                from: 'job'
            })
            if (mode === 'branch') {
                await f.db.manager.save(ChatConversationThread, { ...scope, conversationId, threadId })
            }
            await f.db.manager.save(XpertAgentExecution, {
                ...scope,
                id: executionId,
                threadId,
                agentKey: mode === 'late' ? undefined : 'worker',
                xpertId: mode === 'assistant' ? randomUUID() : xpertId,
                createdById: mode === 'user' ? randomUUID() : scope.createdById
            })
            return { status: 'running', executionId, conversationId, executorXpertId: xpertId }
        })
        return threadId
    }

    it('persists a late entrypoint even on failure and isolates a same-round retry', async () => {
        const launched = await f.launchAssistant()
        const [op] = await f.operations()
        const first = nativeRun('late')
        await f.request(() => f.runner.run(f.context, op.id))
        expect((await attempt(op.id)).agentKey).toBeNull()
        await f.db.manager.update(XpertAgentExecution, op.id, { agentKey: 'original' })
        f.nativeStatus.mockResolvedValueOnce({ status: 'running', executionId: op.id })
        await observe(op.id)
        expect((await attempt(op.id)).agentKey).toBeNull()
        f.nativeStatus.mockResolvedValueOnce({
            status: 'failed',
            executionId: op.id,
            control: nativeCompletion(op.id)
        })
        await observe(op.id)
        const failed = await attempt(op.id)
        expect(failed).toMatchObject({
            agentKey: 'original',
            threadId: first,
            status: 'failed',
            error: 'ASSISTANT_EXECUTION_FAILED'
        })
        await f.request(async () =>
            f.lifecycle.retry(f.context, {
                ...(await f.commandInput(launched.instanceId)),
                operationId: op.id,
                generation: op.context.work.generation,
                inputDigest: op.context.work.inputDigest
            })
        )
        const retry = (await f.operations()).find(
            (item) => item.nodeInstanceId === op.nodeInstanceId && item.attempt === 2
        )!
        expect(retry.roundId).toBe(op.roundId)
        expect((await attempt(retry.id)).agentKey).toBeNull()
        const second = nativeRun('branch')
        await f.request(() => f.runner.run(f.context, retry.id))
        expect(await attempt(retry.id)).toMatchObject({ agentKey: 'worker', threadId: second, attempt: 2 })
        expect(await attempt(op.id)).toEqual(failed)
        expect(f.nativeStart).toHaveBeenCalledTimes(2)
    })

    it('keeps the first identity when later observations could return a different key', async () => {
        await f.launchAssistant()
        const [op] = await f.operations()
        const threadId = nativeRun('primary')
        await f.request(() => f.runner.run(f.context, op.id))
        expect(await attempt(op.id)).toMatchObject({ agentKey: 'worker', threadId, status: 'running' })
        await f.db.manager.update(XpertAgentExecution, op.id, { agentKey: 'later' })
        await observe(op.id)
        expect(await attempt(op.id)).toMatchObject({ agentKey: 'worker', threadId, status: 'succeeded' })
    })

    it.each(['unrelated', 'user', 'project', 'assistant'] as const)(
        'does not bind a conflicting %s identity or replace the original failure',
        async (mode) => {
            await f.launchAssistant()
            const [op] = await f.operations()
            nativeRun(mode)
            await f.request(() => f.runner.run(f.context, op.id))
            f.nativeStatus.mockResolvedValueOnce({
                status: 'failed',
                executionId: op.id,
                control: nativeCompletion(op.id)
            })
            await observe(op.id)
            expect(await attempt(op.id)).toMatchObject({
                status: 'failed',
                error: 'ASSISTANT_EXECUTION_FAILED',
                agentKey: null,
                threadId: null
            })
        }
    )

    it('captures the original identity when a superseded operation settles', async () => {
        await f.launchAssistant()
        const [op] = await f.operations()
        const threadId = nativeRun('late')
        await f.request(() => f.runner.run(f.context, op.id))
        await f.db.manager.update(XpertAgentExecution, op.id, { agentKey: 'original' })
        const operation = await f.db
            .getRepository(ProjectPipelineOperationEntity)
            .createQueryBuilder('op')
            .addSelect('op.assistantIntent')
            .where({ id: op.id })
            .getOneOrFail()
        const execution = operation.receipt?.execution
        if (execution?.kind !== 'assistant_task') throw new Error('Missing Assistant receipt')
        operation.terminalObservedAt = new Date()
        operation.receipt = { status: 'cancelled', receiptKey: op.id, execution: { ...execution, status: 'cancelled' } }
        await f.db.transaction((manager) =>
            new ProjectPipelineOperationObserverService(f.coordinator).historical(manager, f.context, operation)
        )
        expect(await attempt(op.id)).toMatchObject({ agentKey: 'original', threadId, status: 'cancelled' })
    })
}
