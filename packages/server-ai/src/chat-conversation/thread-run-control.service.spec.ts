import { testRegistry, unitOwner } from './testing/process-owner.fixture'
import * as quotaPolicy from '../shared/volume/storage-quota-policy'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AppPlatformDelivery } from '../plugin-resource/app-platform/app-platform-delivery.entity'
import { ExecutionControlStore } from '../execution-control/execution-control.store'
jest.mock('i18next', () => ({ t: (_key: string, options?: { defaultValue: string }) => options?.defaultValue ?? _key }))
import { ThreadDTO } from '../ai/dto/thread.dto'
import { ChatConversation } from './conversation.entity'
import { RUN_OWNER_KEY } from './thread-run-owner'
import { ExecutionCancelService } from '../execution-control/execution-cancel.service'
import { readThreadDisplayPause } from './thread-display-pause'
import { ConflictException } from '@nestjs/common'
import { instanceToPlain } from 'class-transformer'
import { DataSource, EntityManager, FindOneOptions, In, Repository } from 'typeorm'
import { CopilotCheckpoint } from '../copilot-checkpoint/copilot-checkpoint.entity'
import { ChatConversationThread } from './conversation-thread.entity'
import { ThreadRunControlService, threadGraphRevision } from './thread-run-control.service'
import { XpertAgentExecution } from '../xpert-agent-execution/agent-execution.entity'
import { TXpertGraph, XpertAgentExecutionStatusEnum as ExecutionStatus } from '@xpert-ai/contracts'
import { threadControlSchema } from '../execution-control/control-admission'

describe('ThreadRunControlService', () => {
    beforeEach(() => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('organization')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
    })
    afterEach(() => jest.restoreAllMocks())
    async function setup(context?: Record<string, unknown>) {
        const owner = unitOwner()
        const thread = {
            threadId: 'thread',
            tenantId: 'tenant',
            organizationId: 'organization',
            status: 'busy',
            runControl: {
                state: 'running',
                executionId: 'run',
                graphRevision: 'revision'
            }
        } as ChatConversationThread
        const checkpointRepository = {
            findOne: jest
                .fn<Promise<Pick<CopilotCheckpoint, 'checkpoint_id'> | null>, [FindOneOptions<CopilotCheckpoint>]>()
                .mockResolvedValue({ checkpoint_id: 'saved' })
        }
        const threadRepository = { findOne: jest.fn(async () => thread), countBy: jest.fn().mockResolvedValue(0) }
        const accounts = { find: jest.fn().mockResolvedValue([]) }
        const usage = { externalBytes: 0, databaseBytes: 0, measuredAt: new Date() }
        const manager = {
            query: jest.fn(
                async (sql: string) =>
                    owner.query(sql) ??
                    (sql.includes('app_platform_storage_usage')
                        ? [usage]
                        : sql.includes('app_platform_storage_grant')
                          ? [{ bytes: null }]
                          : owner.columns.concat(
                                threadControlSchema.flatMap((item) =>
                                    item.columns.map((column) => ({ table_name: item.table, column_name: column }))
                                )
                            ))
            ),
            findOneOrFail: async () => thread,
            getRepository: jest.fn((entity: unknown) =>
                entity === AppPlatformDelivery
                    ? accounts
                    : entity === ChatConversationThread
                      ? threadRepository
                      : entity === CopilotCheckpoint
                        ? checkpointRepository
                        : { findOne: async () => null }
            ),
            findOneBy: jest.fn().mockResolvedValue(null),
            update: jest.fn(),
            save: jest.fn(async () => thread)
        } as unknown as EntityManager
        const cancellations = Object.assign(Object.create(ExecutionCancelService.prototype) as ExecutionCancelService, {
            notifyTermination: jest.fn()
        })
        const controls = {
            tasks: { execution: jest.fn().mockResolvedValue(null), bind: jest.fn(), restoreAttempt: jest.fn() },
            has: jest.fn(),
            root: jest.fn().mockResolvedValue({ desired: 'running' }),
            intent: jest.fn(),
            end: jest.fn().mockResolvedValue(true),
            settleOrphan: jest.fn().mockResolvedValue(true),
            drainedExecution: jest.fn().mockResolvedValue(true)
        }
        const service = new ThreadRunControlService(
            { findOne: jest.fn(async () => thread) } as unknown as Repository<ChatConversationThread>,
            {
                manager,
                transaction: async (work: (m: EntityManager) => Promise<unknown>) => work(manager)
            } as DataSource,
            controls as unknown as ExecutionControlStore,
            cancellations,
            testRegistry()
        )
        await service.start('thread', 'run', context)
        thread.runControl.graphRevision = 'revision'
        jest.mocked(manager.save).mockClear()
        return {
            owner,
            thread,
            service,
            manager,
            controls,
            cancellations,
            checkpointRepository,
            threadRepository,
            accounts,
            usage
        }
    }

    it.each([
        { used: 100, active: 0, rejected: 413 },
        { used: 20, active: 2, rejected: 429 },
        { used: 20, active: 0, rejected: null }
    ])('checks account capacity before resuming a paused thread: %j', async ({ used, active, rejected }) => {
        jest.spyOn(quotaPolicy, 'enforcesStorageQuota').mockReturnValue(true)
        const f = await setup()
        const pause = await f.service.requestPause('thread', 'run')
        const reference = { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' }
        await f.service.stageCheckpoint('thread', 'run', reference, f.service.captureWriter('thread', 'run'))
        await f.service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            f.service.captureWriter('thread', 'run')
        )
        f.accounts.find.mockResolvedValue([
            {
                tenantId: 'tenant',
                userId: 'user',
                organizationId: 'organization',
                configuration: {
                    definition: { entitlements: { defaultPlanRef: 'trial' } },
                    environment: { plans: { trial: { maxStorageBytes: 100, maxConcurrentRuns: 2 } } }
                }
            }
        ])
        f.usage.externalBytes = used
        f.threadRepository.countBy.mockResolvedValue(active)
        f.threadRepository.findOne.mockClear()
        jest.mocked(f.manager.save).mockClear()
        jest.mocked(f.manager.query).mockClear()
        if (rejected) {
            await expect(f.service.claimResume('thread', 'run', pause.pauseId, 'revision')).rejects.toMatchObject({
                status: rejected
            })
            expect(f.thread.status).toBe('paused')
            expect(f.thread.runControl.state).toBe('paused')
            expect(f.threadRepository.findOne).not.toHaveBeenCalled()
            expect(f.manager.save).not.toHaveBeenCalled()
        } else {
            await expect(f.service.claimResume('thread', 'run', pause.pauseId, 'revision')).resolves.toEqual(reference)
            expect(f.thread.status).toBe('busy')
            const lockIndex = jest
                .mocked(f.manager.query)
                .mock.calls.findIndex(([sql]) => sql.includes('pg_advisory_xact_lock'))
            expect(lockIndex).toBeGreaterThanOrEqual(0)
            expect(jest.mocked(f.manager.query).mock.invocationCallOrder[lockIndex]).toBeLessThan(
                f.threadRepository.findOne.mock.invocationCallOrder[0]
            )
        }
    })

    it('admits one approval and rejects duplicate or stale decisions before changing the active run', async () => {
        const { thread, service, manager } = await setup()
        thread.status = 'interrupted'
        thread.runControl.state = 'input_wait'
        thread.operation = { tasks: [] }
        await service.start('thread', 'run', {}, true)
        expect(thread.status).toBe('busy')
        expect(thread.runControl.executionId).toBe('run')
        expect(thread.operation).toBeNull()
        const writes = jest.mocked(manager.save).mock.calls.length
        await expect(service.start('thread', 'run', {}, true)).rejects.toBeInstanceOf(ConflictException)
        expect(jest.mocked(manager.save).mock.calls).toHaveLength(writes)
    })

    const snapshot = JSON.stringify({ version: 1, messages: [{ type: 'ai', content: 'Visible prefix' }] })

    it.each(['position', 'size', 'hash'] as const)(
        'resumes the saved checkpoint after a %s-only publication',
        async (field) => {
            const { thread, service } = await setup()
            const graph: TXpertGraph = {
                nodes: [
                    {
                        key: 'agent',
                        type: 'agent',
                        position: { x: 0, y: 0 },
                        entity: { key: 'agent', prompt: 'same task' }
                    }
                ],
                connections: []
            }
            thread.runControl.graphRevision = threadGraphRevision(graph)
            const pause = await service.requestPause('thread', 'run')
            const reference = { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' }
            await service.stageCheckpoint('thread', 'run', reference, service.captureWriter('thread', 'run'))
            await service.finish(
                'thread',
                'run',
                'interrupted',
                undefined,
                undefined,
                service.captureWriter('thread', 'run')
            )
            if (field === 'position') graph.nodes[0].position = { x: 300, y: 200 }
            if (field === 'size') graph.nodes[0].size = { width: 320, height: 180 }
            if (field === 'hash') graph.nodes[0].hash = 'new-layout-cache'

            await expect(
                service.claimResume('thread', 'run', pause.pauseId, threadGraphRevision(graph))
            ).resolves.toEqual(reference)
        }
    )

    it.each(['', 'agent:child'])('resumes using only the checkpoint ID in namespace "%s"', async (checkpointNs) => {
        const { thread, service, checkpointRepository, threadRepository } = await setup()
        const pause = await service.requestPause('thread', 'run')
        const reference = { threadId: 'thread', checkpointNs, checkpointId: 'saved' }
        await service.stageCheckpoint('thread', 'run', reference, service.captureWriter('thread', 'run'))
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )

        await expect(service.claimResume('thread', 'run', pause.pauseId, 'revision')).resolves.toEqual(reference)

        expect(checkpointRepository.findOne).toHaveBeenCalledWith({
            select: { checkpoint_id: true },
            where: {
                thread_id: 'thread',
                checkpoint_ns: checkpointNs,
                checkpoint_id: 'saved',
                tenantId: 'tenant',
                organizationId: 'organization'
            }
        })
        expect(threadRepository.findOne).toHaveBeenLastCalledWith({
            where: { threadId: 'thread' },
            lock: { mode: 'pessimistic_write' }
        })
        expect(thread.status).toBe('busy')
        expect(thread.runControl.state).toBe('running')
    })

    it('leaves the thread paused when the saved checkpoint no longer exists', async () => {
        const { thread, service, manager, checkpointRepository } = await setup()
        const pause = await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        checkpointRepository.findOne.mockResolvedValue(null)
        jest.mocked(manager.save).mockClear()

        await expect(service.claimResume('thread', 'run', pause.pauseId, 'revision')).rejects.toThrow(
            'The saved checkpoint is unavailable.'
        )

        expect(thread.status).toBe('paused')
        expect(thread.runControl.state).toBe('paused')
        expect(manager.save).not.toHaveBeenCalled()
    })

    it('propagates checkpoint lookup failures without claiming the paused thread', async () => {
        const { thread, service, manager, checkpointRepository } = await setup()
        const pause = await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        const error = new Error('Checkpoint database unavailable')
        checkpointRepository.findOne.mockRejectedValue(error)
        jest.mocked(manager.save).mockClear()

        await expect(service.claimResume('thread', 'run', pause.pauseId, 'revision')).rejects.toBe(error)

        expect(thread.status).toBe('paused')
        expect(thread.runControl.state).toBe('paused')
        expect(manager.save).not.toHaveBeenCalled()
    })

    it.each(['execution', 'pause', 'revision'] as const)(
        'rejects a stale %s before reading the checkpoint',
        async (mismatch) => {
            const { thread, service, checkpointRepository } = await setup()
            const pause = await service.requestPause('thread', 'run')
            await service.stageCheckpoint(
                'thread',
                'run',
                {
                    threadId: 'thread',
                    checkpointNs: '',
                    checkpointId: 'saved'
                },
                service.captureWriter('thread', 'run')
            )
            await service.finish(
                'thread',
                'run',
                'interrupted',
                undefined,
                undefined,
                service.captureWriter('thread', 'run')
            )

            await expect(
                service.claimResume(
                    'thread',
                    mismatch === 'execution' ? 'other-run' : 'run',
                    mismatch === 'pause' ? 'other-pause' : pause.pauseId,
                    mismatch === 'revision' ? 'other-revision' : 'revision'
                )
            ).rejects.toBeInstanceOf(ConflictException)

            expect(checkpointRepository.findOne).not.toHaveBeenCalled()
            expect(thread.status).toBe('paused')
        }
    )

    it('releases a rejected run and preserves its error through repeated cleanup', async () => {
        const { thread, service } = await setup()
        await service.finish(
            'thread',
            'run',
            'error',
            'Model unavailable',
            undefined,
            service.captureWriter('thread', 'run')
        )
        expect(thread.runControl).toBeNull()
        expect(thread.encryptedRunContext).toBeNull()
        expect(
            await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        ).toBe('error')
        expect(thread.error).toBe('Model unavailable')
        await service.start('thread', 'retry')
        expect(thread.runControl?.executionId).toBe('retry')
        expect(thread.runControl?.state).toBe('running')
    })

    it('retains a copied graph revision through failed first attempts and clears it on success', async () => {
        const { thread, service } = await setup()
        thread.metadata = { ...thread.metadata, forkGraphRevision: 'revision' }
        await service.recordGraph('thread', 'run', 'revision', undefined, service.captureWriter('thread', 'run'))
        expect(thread.metadata.forkGraphRevision).toBe('revision')
        await service.finish('thread', 'run', 'error', undefined, undefined, service.captureWriter('thread', 'run'))
        await service.start('thread', 'retry')
        await expect(
            service.recordGraph('thread', 'retry', 'changed', undefined, service.captureWriter('thread', 'retry'))
        ).rejects.toBeInstanceOf(ConflictException)
        await service.recordGraph('thread', 'retry', 'revision', undefined, service.captureWriter('thread', 'retry'))
        await service.finish('thread', 'retry', 'idle', undefined, undefined, service.captureWriter('thread', 'retry'))
        expect(thread.metadata.forkGraphRevision).toBeUndefined()
    })

    it('never exposes legacy snapshots in detail or lists', async () => {
        const { thread } = await setup()
        thread.metadata = { chatkitDisplayPause: { executionId: 'run', pauseId: 'old', createdAt: 'date', snapshot } }
        const conversation = { id: 'conversation' } as ChatConversation
        for (const includeSnapshot of [true, false]) {
            const dto = instanceToPlain(new ThreadDTO(conversation, undefined, thread, includeSnapshot))
            expect(dto.displayPause).toBeUndefined()
            expect(dto.metadata.chatkitDisplayPause).toBeUndefined()
            expect(JSON.stringify(dto)).not.toContain('Visible prefix')
        }
    })

    it('persists only a small idempotent control command and discards legacy UI state', async () => {
        const { thread, service } = await setup()
        thread.metadata = {
            ...thread.metadata,
            chatkitDisplayPause: { snapshot: 'x'.repeat(3 * 1024 * 1024) },
            keep: 'metadata'
        }
        const request = await service.requestPause('thread', 'run')
        const duplicate = await service.requestPause('thread', 'run')
        expect(duplicate).toEqual(request)
        expect(request.pauseId).toBeTruthy()
        expect(JSON.stringify(request).length).toBeLessThan(512)
        expect(thread.metadata).toEqual({
            keep: 'metadata',
            [RUN_OWNER_KEY]: service.captureWriter('thread', 'run').binding
        })
        await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        expect(thread.runControl).toBeNull()
        expect(readThreadDisplayPause(thread)).toBeNull()
    })

    it('resumes legacy paused checkpoints independently of malformed UI snapshots', async () => {
        const { thread, service } = await setup()
        const pause = await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        thread.metadata = { chatkitDisplayPause: { snapshot: '{broken' } }
        await service.claimResume('thread', 'run', pause.pauseId, 'revision')
        await service.bindResumedExecution('thread', pause.pauseId, 'resumed')
        await service.releaseResume('thread', 'run', pause.pauseId)
        expect(thread.status).toBe('paused')
        await service.claimResume('thread', 'run', pause.pauseId, 'revision')
        await service.bindResumedExecution('thread', pause.pauseId, 'resumed')
        await service.finish(
            'thread',
            'resumed',
            'idle',
            undefined,
            undefined,
            service.captureWriter('thread', 'resumed')
        )
        expect(thread.metadata.chatkitDisplayPause).toBeUndefined()
    })

    it('keeps cancellation barriers while admitting a fresh run after cancellation', async () => {
        const { thread, service } = await setup()
        await service.requestPause('thread', 'run')
        expect(await service.cancel('thread', ['old-run'])).toBe(false)
        expect(thread.runControl.executionId).toBe('run')
        expect(await service.cancel('thread', ['run'])).toBe(true)
        expect(thread.runControl.state).toBe('terminating')
        await expect(service.start('thread', 'next')).rejects.toThrow()
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        expect(thread.runtimeContinuationBlockedAt).toBeInstanceOf(Date)
        thread.status = 'busy'
        await service.start('thread', 'next')
        await service.requestPause('thread', 'next')
        await expect(service.start('thread', 'new')).rejects.toBeInstanceOf(ConflictException)
        await service.cancel('thread', ['next'])
        await service.finish(
            'thread',
            'next',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'next')
        )
        await service.start('thread', 'new')
        expect(thread.runControl.executionId).toBe('new')
        expect(thread.runControl.state).toBe('running')
    })

    it('recovers a revoked process without falsely confirming a staged pause or replaying work', async () => {
        const { owner, thread, service, cancellations, manager } = await setup()
        await service.start('thread', 'run')
        expect(service.displaySnapshotOwner('thread', 'run')).toEqual(expect.any(String))
        expect(service.displaySnapshotOwner('thread', 'other-run')).toBeUndefined()
        await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        owner.revoke()
        expect(await service.recoverOrphanRun('thread')).toBe(true)
        expect(service.displaySnapshotOwner('thread', 'run')).toBeUndefined()
        expect(manager.update).toHaveBeenCalledWith(
            XpertAgentExecution,
            expect.objectContaining({
                id: In(['run']),
                threadId: 'thread',
                status: In([ExecutionStatus.RUNNING, ExecutionStatus.PENDING])
            }),
            expect.objectContaining({ status: ExecutionStatus.INTERRUPTED, completedAt: expect.any(Date) })
        )
        expect(thread.status).toBe('error')
        expect(thread.runControl).toBeNull()
        expect(thread.encryptedRunContext).toBeNull()
        expect(cancellations.notifyTermination).toHaveBeenCalledWith(['run'], 'Run owner lost')
        expect(
            await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        ).toBe('error')
        await expect(
            service.shouldPause('thread', 'run', undefined, service.captureWriter('thread', 'run'))
        ).rejects.toThrow('Execution ownership ended')
        expect(await service.recoverOrphanRun('thread')).toBe(false)
    })

    it('marks an unsettled revoked thread terminating once without repeated writes or cancel broadcasts', async () => {
        const { owner, thread, service, manager, controls, cancellations } = await setup()
        controls.settleOrphan.mockResolvedValue(false)
        owner.revoke()
        expect(await service.recoverOrphanRun('thread')).toBe(true)
        const firstBlockedAt = thread.runtimeContinuationBlockedAt
        expect(firstBlockedAt).toBeInstanceOf(Date)
        expect(thread.runControl).toMatchObject({ executionId: 'run', state: 'terminating' })
        expect(thread.encryptedRunContext).toBeNull()
        expect(manager.save).toHaveBeenCalledTimes(1)
        expect(cancellations.notifyTermination).toHaveBeenCalledTimes(1)

        expect(await service.recoverOrphanRun('thread')).toBe(false)
        expect(thread.runtimeContinuationBlockedAt).toBe(firstBlockedAt)
        expect(manager.save).toHaveBeenCalledTimes(1)
        expect(cancellations.notifyTermination).toHaveBeenCalledTimes(1)
    })

    it.each(['busy', 'pausing', 'paused'] as const)(
        'does not interrupt a healthy or finalized %s run',
        async (status) => {
            const { thread, service, cancellations } = await setup()
            await service.start('thread', 'run')
            thread.status = status
            expect(await service.recoverOrphanRun('thread')).toBe(false)
            expect(cancellations.notifyTermination).not.toHaveBeenCalled()
        }
    )

    it('fences foreign execution identities and obsolete owners', async () => {
        const { thread, service } = await setup()
        expect(await service.recoverOrphanRun('thread')).toBe(false)
        await expect(service.start('thread', 'replacement')).rejects.toBeInstanceOf(ConflictException)
        await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        await service.start('thread', 'replacement')
        await expect(
            service.shouldPause(
                'thread',
                'child-execution',
                undefined,
                service.captureWriter('thread', 'child-execution')
            )
        ).rejects.toThrow('Execution ownership ended')
        thread.metadata = {
            ...thread.metadata,
            [RUN_OWNER_KEY]: {
                owner: 'expired',
                executionId: 'replacement',
                expiresAt: new Date(0).toISOString()
            }
        }
        await expect(
            service.shouldPause('thread', 'replacement', undefined, service.captureWriter('thread', 'replacement'))
        ).rejects.toThrow('Execution ownership ended')
    })

    it('acknowledges pause only after checkpoint and finalization, then exclusively claims the saved checkpoint', async () => {
        const { thread, service } = await setup()
        const request = await service.requestPause('thread', 'run')
        expect(thread.status).toBe('pausing')
        await expect(service.claimResume('thread', 'run', request.pauseId, 'revision')).rejects.toBeInstanceOf(
            ConflictException
        )
        const checkpoint = { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' }
        await service.stageCheckpoint('thread', 'run', checkpoint, service.captureWriter('thread', 'run'))
        expect(thread.status).toBe('pausing')
        expect(
            await service.finish(
                'thread',
                'run',
                'interrupted',
                undefined,
                undefined,
                service.captureWriter('thread', 'run')
            )
        ).toBe('paused')
        await expect(service.claimResume('thread', 'run', request.pauseId, 'changed')).rejects.toBeInstanceOf(
            ConflictException
        )
        await expect(service.claimResume('thread', 'run', request.pauseId, 'revision')).resolves.toEqual(checkpoint)
        await expect(service.claimResume('thread', 'run', request.pauseId, 'revision')).rejects.toBeInstanceOf(
            ConflictException
        )
        await service.bindResumedExecution('thread', request.pauseId, 'new-run')
        expect(
            await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        ).toBe('busy')
        expect(thread.runControl.executionId).toBe('new-run')
    })

    it('lets completion win when no pending graph work remains', async () => {
        const { thread, service } = await setup()
        await service.requestPause('thread', 'run')
        expect(
            await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        ).toBe('idle')
        expect(thread.runControl).toBeNull()
    })

    it('restores an encrypted context after reloading the paused thread and keeps it across resume failure', async () => {
        const context = { targetXpertId: 'target', env: { workspaceId: 'workspace', token: 'private-value' } }
        const { thread, service } = await setup(context)
        const original = thread.encryptedRunContext
        await service.start('thread', 'run', { targetXpertId: 'duplicate' })
        expect(thread.encryptedRunContext).toBe(original)
        expect(thread.runControl.graphRevision).toBe('revision')
        expect(thread.encryptedRunContext).not.toContain('private-value')
        expect(instanceToPlain(Object.assign(new ChatConversationThread(), thread))).not.toHaveProperty(
            'encryptedRunContext'
        )
        const pause = await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        context.env.workspaceId = 'changed-after-save'
        await expect(service.getResumeContext('thread', 'run', pause.pauseId)).resolves.toEqual({
            targetXpertId: 'target',
            env: { workspaceId: 'workspace', token: 'private-value' }
        })
        await expect(service.getResumeContext('thread', 'other-run', pause.pauseId)).rejects.toBeInstanceOf(
            ConflictException
        )
        await service.claimResume('thread', 'run', pause.pauseId, 'revision')
        await service.bindResumedExecution('thread', pause.pauseId, 'new-run')
        await service.releaseResume('thread', 'run', pause.pauseId)
        await expect(service.getResumeContext('thread', 'run', pause.pauseId)).resolves.toHaveProperty(
            'targetXpertId',
            'target'
        )
        await service.cancel('thread', ['run'])
        expect(thread.encryptedRunContext).toBeNull()
    })

    it.each([undefined, 'invalid-ciphertext'])('rejects an unavailable saved context: %s', async (ciphertext) => {
        const { thread, service } = await setup()
        const pause = await service.requestPause('thread', 'run')
        await service.stageCheckpoint(
            'thread',
            'run',
            { threadId: 'thread', checkpointNs: '', checkpointId: 'saved' },
            service.captureWriter('thread', 'run')
        )
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        thread.encryptedRunContext = ciphertext
        await expect(service.getResumeContext('thread', 'run', pause.pauseId)).rejects.toBeInstanceOf(ConflictException)
        expect(thread.status).toBe('paused')
    })

    it('rejects a stale run and preserves an explicit cancellation against late finalization', async () => {
        const { thread, service } = await setup()
        await expect(service.requestPause('thread', 'old-run')).rejects.toBeInstanceOf(ConflictException)
        thread.runControl = null
        thread.status = 'interrupted'
        thread.error = 'Canceled by user'
        expect(
            await service.finish('thread', 'run', 'idle', undefined, undefined, service.captureWriter('thread', 'run'))
        ).toBe('interrupted')
    })
    it('does not let cancellation of an older execution clear the resumed run control', async () => {
        const { thread, service } = await setup()
        expect(await service.cancel('thread', ['old-run'])).toBe(false)
        expect(thread.status).toBe('busy')
        expect(thread.runControl.executionId).toBe('run')
        expect(await service.cancel('thread', ['run'])).toBe(true)
        expect(thread.status).toBe('busy')
        await service.finish(
            'thread',
            'run',
            'interrupted',
            undefined,
            undefined,
            service.captureWriter('thread', 'run')
        )
        expect(thread.status).toBe('interrupted')
        expect(thread.runControl).toBeNull()
    })
})
