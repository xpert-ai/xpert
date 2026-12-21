jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import { pipelineDigest } from '../persistence/pipeline-identity'
import { Table } from 'typeorm'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { of } from 'rxjs'
import { ForbiddenException } from '@nestjs/common'
import {
    createExecutionIdentity,
    ResolveExecutionIdentityCommand,
    RuntimeLifecycleService
} from '@xpert-ai/server-core'
import { userNotificationSchema, XpertAgentExecutionStatusEnum } from '@xpert-ai/contracts'
import { projectAuthorization } from '../../../authorization/project-authorization.test-fixture'
import { PipelineConditionReader } from './pipeline-condition-reader'
import { ProjectPipelineContributionRegistry, ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { AssertProjectAssistantAccessCommand } from '../../commands/assert-project-assistant-access.command'
import { PipelineEventWorker } from './pipeline-event-worker'
import { PipelineEventIdentity } from './pipeline-event-identity'
import { FollowUpThreadBusy } from '../../../agent-event/follow-up-timer.constants'
import { XpertChatCommand } from '../../../xpert/commands/chat.command'
import { XpertAgentExecution } from '../../../xpert-agent-execution/agent-execution.entity'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectPipelineEvidenceService } from '../runtime/pipeline-evidence.service'
import { ReadPipelineNotificationHandler } from '../../queries/handlers/read-pipeline-notification.handler'
import { ReadPipelineNotificationQuery } from '../../queries/read-pipeline-notification.query'
import { IsPublishedXpertInFamilyQuery } from '../../../xpert/queries/index'
import { ReadPipelineResultHandler } from '../../queries/handlers/read-pipeline-result.handler'
import { ReadPipelineResultQuery } from '../../queries/index'
import { randomUUID } from 'node:crypto'
import { managedPipelineFixture } from '../runtime/testing/pipeline-managed.fixture'
import {
    PipelineEventDelivery,
    ProjectPipelineEventEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineInstanceEntity,
    ProjectPipelineOperationEntity
} from '../persistence/pipeline.entity'
import { UserNotificationEntity, NotificationOutbox } from '../../../user-notification/notification.entities'

const integration = process.env.XPERT_PIPELINE_TEST_DATABASE_URL ? describe : describe.skip
integration('generic Pipeline lifecycle facts and independent delivery', () => {
    const f = managedPipelineFixture()
    const conditions = () =>
        new PipelineConditionReader(
            f.db,
            f.module.get(ProjectAccessRuntimeService),
            f.module.get(ProjectPipelineContributionRegistry),
            projectAuthorization
        )
    async function launch(scoped = false) {
        const { bindingId } = await f.start.configure(f.context, {
            requestId: randomUUID(),
            configuration: f.configuration
        })
        const origin = {
            userId: f.context.actor.userId,
            callback: { version: 1, kind: 'user', projectId: f.context.projectId } as const,
            assistant: {
                xpertId: randomUUID(),
                agentKey: 'entry',
                conversationId: randomUUID(),
                threadId: randomUUID(),
                executionId: randomUUID(),
                startedAt: new Date().toISOString()
            }
        }
        const input = { bindingId, context: 'document', triggerKey: randomUUID(), title: 'Neutral report' }
        const receipt = await f.start.start(
            f.context,
            input,
            scoped
                ? {
                      ...origin,
                      callback: {
                          kind: 'assistant',
                          version: 1,
                          projectId: f.context.projectId,
                          audience: origin.assistant.xpertId,
                          source: { kind: 'project', projectId: f.context.projectId }
                      }
                  }
                : origin
        )
        return { receipt, origin, input }
    }
    async function complete() {
        for (let step = 0; step < 6; step++) {
            const operations = await f.operations()
            for (const operation of operations.filter((item) => item.state === 'queued'))
                await f.request(() => f.runner.run(f.context, operation.id))
        }
    }
    async function facts(instanceId: string) {
        return (
            await f.db
                .getRepository(ProjectPipelineEventEntity)
                .find({ where: { instanceId }, order: { revision: 'ASC' } })
        ).flatMap((audit) => audit.payload.lifecycleEvents ?? [])
    }
    it('preserves the first origin on replay and commits one end event, one Assistant intent and one user notice', async () => {
        const { receipt, origin, input } = await launch()
        await f.start.start(f.context, input, { ...origin, assistant: { ...origin.assistant, threadId: randomUUID() } })
        expect(
            (await f.db.getRepository(ProjectPipelineRunEntity).findOneByOrFail({ id: receipt.runId })).origin
        ).toEqual(origin)
        await complete()
        await f.coordinator.advance(f.context, receipt.instanceId)
        const events = await facts(receipt.instanceId)
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({ kind: 'pipeline.ended', runTerminal: true, outcome: 'accept' })
        const notice = await f.db
            .getRepository(UserNotificationEntity)
            .findOneByOrFail({ eventKey: `pipeline:${events[0].eventId}` })
        expect(notice).toMatchObject({ userId: origin.userId, kind: 'pipeline.event', readAt: null })
        expect(await f.db.getRepository(NotificationOutbox).countBy({ eventKey: notice.eventKey })).toBe(1)
        expect(await f.db.getRepository(PipelineEventDelivery).countBy({ eventId: events[0].eventId })).toBe(1)
        const readAt = new Date()
        await f.db.getRepository(UserNotificationEntity).update(notice.id, { readAt })
        await f.coordinator.advance(f.context, receipt.instanceId)
        expect((await f.db.getRepository(UserNotificationEntity).findOneByOrFail({ id: notice.id })).readAt).toEqual(
            readAt
        )
    })
    it('commits the terminal transition without delivering to an incomplete conversation origin', async () => {
        const { receipt, origin } = await launch()
        const runs = f.db.getRepository(ProjectPipelineRunEntity)
        await runs.update(receipt.runId, { origin: { userId: origin.userId, assistant: origin.assistant } })
        await complete()
        expect((await runs.findOneByOrFail({ id: receipt.runId })).state).toBe('completed')
        expect(await f.db.getRepository(PipelineEventDelivery).countBy({ runId: receipt.runId })).toBe(0)
        expect(await f.db.getRepository(UserNotificationEntity).countBy({ userId: origin.userId })).toBe(0)
    })
    it.each([true, false])('starts without an Assistant using only a trusted user (%s)', async (userRequest) => {
        const { bindingId } = await f.start.configure(f.context, {
            requestId: randomUUID(),
            configuration: f.configuration
        })
        const start = () =>
            f.start.start(f.context, { bindingId, context: 'document', triggerKey: randomUUID(), title: 'No callback' })
        const receipt = await (userRequest ? f.request(start) : start())
        await complete()
        const origin = (await f.db.getRepository(ProjectPipelineRunEntity).findOneByOrFail({ id: receipt.runId }))
            .origin
        expect(origin ?? null).toEqual(userRequest ? { userId: f.context.actor.userId } : null)
        expect(await f.db.getRepository(PipelineEventDelivery).countBy({ runId: receipt.runId })).toBe(0)
        expect(await f.db.getRepository(UserNotificationEntity).countBy({ userId: f.context.actor.userId })).toBe(
            userRequest ? 1 : 0
        )
    })
    it('reports an unknown outcome once without claiming failure or completion', async () => {
        const { receipt } = await launch()
        f.execute.mockResolvedValue({ status: 'unknown', receiptKey: 'uncertain' })
        f.inspect.mockResolvedValue({ status: 'unknown', receiptKey: 'uncertain' })
        const [operation] = await f.operations()
        await f.request(() => f.runner.run(f.context, operation.id))
        await f.readyAgain(operation.id)
        await f.request(() => f.runner.run(f.context, operation.id))
        const events = await facts(receipt.instanceId)
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            kind: 'pipeline.error',
            condition: 'unknown',
            operationId: operation.id,
            runTerminal: false
        })
        expect(f.execute).toHaveBeenCalledTimes(1)
    })
    it('keeps a confirmed failure distinct from an end event', async () => {
        const { receipt } = await launch()
        f.execute.mockResolvedValue({ status: 'failed', receiptKey: 'failure', code: 'REPORT_FAILED' })
        const [operation] = await f.operations()
        await f.request(() => f.runner.run(f.context, operation.id))
        await f.coordinator.advance(f.context, receipt.instanceId)
        expect(await facts(receipt.instanceId)).toEqual([
            expect.objectContaining({
                kind: 'pipeline.error',
                condition: 'failed',
                operationId: operation.id,
                errorCode: 'REPORT_FAILED'
            })
        ])
        f.access.listReadable.mockResolvedValueOnce([])
        const [event] = await facts(receipt.instanceId)
        const read = (generation: number) =>
            f.request(() =>
                conditions().read(
                    f.context,
                    { instanceId: receipt.instanceId, runId: receipt.runId, roundId: operation.roundId, generation },
                    [operation.nodeInstanceId]
                )
            )
        await expect(read(event.generation)).rejects.toThrow(ForbiddenException)
        const member = { projectId: f.context.projectId, role: 'owner', canManage: true, archived: false }
        f.access.listReadable.mockResolvedValueOnce([member]).mockResolvedValueOnce([member])
        expect((await read(event.generation + 1)).size).toBe(0)
        const detail = (await read(event.generation)).get(operation.nodeInstanceId)
        expect(detail).toMatchObject({
            operationId: operation.id,
            attempt: 1,
            operationState: 'failed',
            failureCode: 'REPORT_FAILED',
            sameRoundRetry: true,
            delegatedTaskIds: []
        })
        expect(detail.taskIds).not.toContain(operation.nodeInstanceId)
    })
    it('notifies cancellation only after the Run has converged', async () => {
        const { receipt } = await launch()
        await f.lifecycle.cancel(f.context, await f.cancelInput(receipt.instanceId))
        await f.coordinator.advance(f.context, receipt.instanceId)
        expect(await facts(receipt.instanceId)).toEqual([
            expect.objectContaining({
                kind: 'pipeline.ended',
                outcome: 'cancelled',
                runTerminal: true,
                runState: 'cancelled'
            })
        ])
    })
    it('does not turn a rework round into a successful terminal Run', async () => {
        const { receipt } = await launch()
        f.evaluate.mockResolvedValue({ status: 'decided', outcome: 'revise', evidence: [] })
        await complete()
        expect(await facts(receipt.instanceId)).toEqual([
            expect.objectContaining({
                kind: 'pipeline.ended',
                outcome: 'revise',
                runTerminal: false,
                roundState: 'awaiting_new_subject',
                runState: 'waiting'
            })
        ])
    })
    it.each([
        [XpertAgentExecutionStatusEnum.SUCCESS, false, false],
        [XpertAgentExecutionStatusEnum.ERROR, false, false],
        [XpertAgentExecutionStatusEnum.SUCCESS, true, false],
        [XpertAgentExecutionStatusEnum.ERROR, true, true]
    ] as const)(
        'checks callback authority and reconciles a restarted %s consumer without replay (scoped %s, missing grant %s)',
        async (consumerStatus, scoped, missingGrant = false) => {
            const { receipt, origin } = await launch(scoped)
            await complete()
            const runner = f.db.createQueryRunner()
            await runner.createTable(Table.create(f.db.getMetadata(XpertAgentExecution), f.db.driver), true)
            await runner.release()
            const row = await f.db.getRepository(PipelineEventDelivery).findOneByOrFail({ runId: receipt.runId })
            const chat = jest
                .fn(async (command: XpertChatCommand) => {
                    await f.db.getRepository(XpertAgentExecution).save({
                        id: row.executionId,
                        tenantId: row.tenantId,
                        organizationId: row.organizationId,
                        createdById: origin.userId,
                        threadId: origin.assistant.threadId,
                        xpertId: origin.assistant.xpertId,
                        agentKey: 'entry',
                        status: XpertAgentExecutionStatusEnum.RUNNING
                    })
                    expect(command.options.messageEnvelope.source).toMatchObject({
                        type: 'pipeline_event',
                        eventId: row.eventId
                    })
                    if (command.request.action !== 'send') throw new Error('expected send')
                    expect(command.request.message.input.input).toContain('project_get_pipeline')
                    return of(undefined)
                })
                .mockRejectedValueOnce(new FollowUpThreadBusy())
            const commands = Object.assign(Object.create(CommandBus.prototype) as CommandBus, {
                execute: (command: object) =>
                    command instanceof ResolveExecutionIdentityCommand
                        ? Promise.resolve(
                              createExecutionIdentity(
                                  { id: origin.userId, tenantId: row.tenantId, isActive: true },
                                  { kind: 'user', ...f.context.actor }
                              )
                          )
                        : command instanceof AssertProjectAssistantAccessCommand && scoped
                          ? Promise.resolve()
                          : command instanceof XpertChatCommand
                            ? chat(command)
                            : Promise.reject(new Error('unexpected command'))
            })
            const queries = Object.assign(Object.create(QueryBus.prototype) as QueryBus, {
                execute: async () => ({ xpertId: origin.assistant.xpertId, agent: { key: 'entry' } })
            })
            const worker = () =>
                new PipelineEventWorker(
                    f.db,
                    commands,
                    queries,
                    f.module.get(ProjectAccessRuntimeService),
                    Object.assign(Object.create(RuntimeLifecycleService.prototype) as RuntimeLifecycleService, {
                        getDrainState: () => null
                    }),
                    new PipelineEventIdentity(commands, queries),
                    conditions()
                )
            if (missingGrant) {
                await f.db.getRepository(ProjectPipelineRunEntity).update(receipt.runId, {
                    origin: { userId: origin.userId, assistant: origin.assistant }
                })
                await worker().consume(row)
                expect(await f.db.getRepository(PipelineEventDelivery).findOneByOrFail({ id: row.id })).toMatchObject({
                    state: 'blocked',
                    lastError: 'origin_unavailable'
                })
                expect(chat).not.toHaveBeenCalled()
                return
            }
            await worker().consume(row)
            expect(await f.db.getRepository(PipelineEventDelivery).findOneByOrFail({ id: row.id })).toMatchObject({
                state: 'pending',
                lastError: 'thread_busy'
            })
            await worker().consume(row)
            const admitted = await f.db.getRepository(PipelineEventDelivery).findOneByOrFail({ id: row.id })
            expect(admitted.state).toBe('admitted')
            // Stale pending row after a crash is safe because execution admission is the authority.
            await worker().consume(row)
            await f.db.getRepository(XpertAgentExecution).update(row.executionId, { status: consumerStatus })
            await worker().consume(admitted)
            expect((await f.db.getRepository(PipelineEventDelivery).findOneByOrFail({ id: row.id })).state).toBe(
                'settled'
            )
            expect(chat).toHaveBeenCalledTimes(2)
            expect(
                await f.db.getRepository(UserNotificationEntity).countBy({ eventKey: `pipeline:${row.eventId}` })
            ).toBe(1)
        }
    )
    it('projects the original conversation across published versions and rechecks project access', async () => {
        const { receipt, origin } = await launch()
        await complete()
        const notice = await f.db.getRepository(UserNotificationEntity).findOneByOrFail({ userId: origin.userId })
        if (notice.source.type !== 'project_pipeline') throw new Error('expected pipeline notice')
        const source = notice.source
        const resolve = jest.fn(async () =>
            createExecutionIdentity(
                { id: origin.userId, tenantId: f.context.actor.tenantId, isActive: true },
                { kind: 'user', ...f.context.actor }
            )
        )
        const commands = Object.assign(Object.create(CommandBus.prototype) as CommandBus, { execute: resolve })
        const queries = Object.assign(Object.create(QueryBus.prototype) as QueryBus, {
            execute: async (query: object) =>
                query instanceof IsPublishedXpertInFamilyQuery ? true : { xpertId: randomUUID() }
        })
        const assertCanRead = jest.fn(async () => undefined)
        const readableProjects = jest.fn(async () => [{ project: { id: source.projectId } }])
        const access = Object.assign(Object.create(XpertProjectAccessService.prototype) as XpertProjectAccessService, {
            assertCanRead,
            readableProjects
        })
        const handler = new ReadPipelineNotificationHandler(f.db, commands, queries, access)
        const query = new ReadPipelineNotificationQuery(
            { tenantId: f.context.actor.tenantId, userId: origin.userId },
            source
        )
        const result = await f.request(() => handler.execute(query))
        expect(result.action).toMatchObject({ type: 'open_conversation', threadId: origin.assistant.threadId })
        expect(result.presentation.workbench).toMatchObject({ pipelineInstanceId: receipt.instanceId })
        // The HTTP/SSE projection must also satisfy the client contract for run-level events without a node.
        expect(
            userNotificationSchema.parse({
                id: notice.id,
                kind: notice.kind,
                source,
                createdAt: notice.createdAt.toISOString(),
                readAt: null,
                ...result
            })
        ).toMatchObject({ kind: 'pipeline.event', presentation: { eventKind: 'pipeline.ended' } })
        expect(result.presentation.workbench).not.toHaveProperty('pipelineNodeId')
        resolve.mockClear()
        const page = () =>
            f.request(() =>
                handler.read(
                    query.recipient,
                    [source, { ...source, projectId: randomUUID() }, source],
                    f.context.actor.organizationId
                )
            )
        await expect(page()).resolves.toEqual([result, null, result])
        expect(resolve).toHaveBeenCalledTimes(1)
        expect(readableProjects).toHaveBeenCalledWith([source.projectId])
        readableProjects.mockResolvedValueOnce([])
        await expect(page()).resolves.toEqual([null, null, null])
        await expect(f.request(() => handler.read(query.recipient, [source], randomUUID()))).resolves.toEqual([null])
        assertCanRead.mockRejectedValueOnce(new ForbiddenException())
        await expect(f.request(() => handler.execute(query))).rejects.toThrow(ForbiddenException)
        expect(
            await f.request(() =>
                handler.execute(
                    new ReadPipelineNotificationQuery(
                        { tenantId: f.context.actor.tenantId, userId: randomUUID() },
                        source
                    )
                )
            )
        ).toBeNull()
    })
    it('reads only committed output generations with live project access and verifies evidence on demand', async () => {
        const { receipt } = await launch()
        await complete()
        const committed = (await f.operations()).find((item) => item.kind === 'operation' && item.state === 'accepted')
        if (!committed || committed.receipt.status !== 'succeeded') throw new Error('expected committed operation')
        const value = { summary: 'Verified neutral report' },
            digest = pipelineDigest(value)
        const reference = {
            resolverRef: 'neutral.report@1',
            objectKey: committed.id,
            version: '1',
            digest,
            schemaRef: 'neutral.report-schema@1',
            producerOperationId: committed.id
        }
        committed.receipt.outputs = { report: reference }
        await f.db.getRepository(ProjectPipelineOperationEntity).save(committed)
        const adapters = f.module.get(ProjectPipelineRuntimeAdapterRegistry)
        adapters.register(
            'evidence:neutral.report@1',
            { kind: 'evidence', ref: 'neutral.report@1', read: async () => value },
            { kind: 'builtin', scopeKey: 'builtin:global' }
        )
        adapters.register(
            'schema:neutral.report-schema@1',
            { kind: 'schema', ref: 'neutral.report-schema@1', parse: () => value },
            { kind: 'builtin', scopeKey: 'builtin:global' }
        )
        const handler = new ReadPipelineResultHandler(
            f.db,
            Object.assign(Object.create(XpertProjectAccessService.prototype) as XpertProjectAccessService, {
                assertCanRead: async () => undefined
            }),
            new ProjectPipelineEvidenceService(f.module.get(ProjectPipelineRuntimeAdapterRegistry)),
            f.module.get(ProjectPipelineRuntimeAdapterRegistry),
            conditions()
        )
        const result = await f.request(() =>
            handler.execute(
                new ReadPipelineResultQuery(f.context.projectId, {
                    instanceId: receipt.instanceId,
                    roundId: receipt.roundId
                })
            )
        )
        expect(result.outputs.length).toBeGreaterThan(0)
        const output = result.outputs[0]
        expect(output.evidence.producerOperationId).toBe(output.operationId)
        await expect(
            f.request(() =>
                handler.execute(new ReadPipelineResultQuery(randomUUID(), { instanceId: receipt.instanceId }))
            )
        ).rejects.toThrow()
        await expect(
            f.request(() =>
                handler.execute(
                    new ReadPipelineResultQuery(f.context.projectId, {
                        instanceId: receipt.instanceId,
                        outputKey: 'invented'
                    })
                )
            )
        ).rejects.toThrow()
        const values = await f.request(() =>
            handler.execute(
                new ReadPipelineResultQuery(f.context.projectId, {
                    instanceId: receipt.instanceId,
                    outputKey: output.key
                })
            )
        )
        expect(values.value).toBeDefined()
        const operation = await f.db
            .getRepository(ProjectPipelineOperationEntity)
            .findOneByOrFail({ id: output.operationId })
        if (operation.receipt.status !== 'succeeded') throw new Error('expected succeeded')
        operation.receipt.outputs[output.port].digest = 'f'.repeat(64)
        await f.db.getRepository(ProjectPipelineOperationEntity).save(operation)
        await expect(
            f.request(() =>
                handler.execute(
                    new ReadPipelineResultQuery(f.context.projectId, {
                        instanceId: receipt.instanceId,
                        outputKey: output.key
                    })
                )
            )
        ).rejects.toThrow('PIPELINE_EVIDENCE_DIGEST_MISMATCH')
    })
    it('rolls back the event and notifications with the owning transaction', async () => {
        const { receipt } = await launch()
        const before = (
            await f.db.getRepository(ProjectPipelineInstanceEntity).findOneByOrFail({ id: receipt.instanceId })
        ).revision
        await expect(
            f.db.transaction(async (manager) => {
                const operation = await manager.findOneByOrFail(ProjectPipelineOperationEntity, {
                    runId: receipt.runId
                })
                operation.state = 'failed'
                operation.receipt = { status: 'failed', receiptKey: 'failed', code: 'CHECK_FAILED' }
                await manager.save(operation)
                const { ProjectPipelineOperationObserverService } =
                    await import('../runtime/pipeline-operation-observer.service')
                await new ProjectPipelineOperationObserverService(f.coordinator).apply(manager, f.context, operation)
                throw new Error('rollback')
            })
        ).rejects.toThrow('rollback')
        expect(await facts(receipt.instanceId)).toEqual([])
        expect(await f.db.getRepository(PipelineEventDelivery).countBy({ runId: receipt.runId })).toBe(0)
        expect(
            (await f.db.getRepository(ProjectPipelineInstanceEntity).findOneByOrFail({ id: receipt.instanceId }))
                .revision
        ).toBe(before)
    })
})
