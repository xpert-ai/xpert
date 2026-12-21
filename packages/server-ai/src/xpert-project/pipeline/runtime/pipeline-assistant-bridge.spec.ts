import { ProjectPipelineAppointmentsService } from './pipeline-appointments.service'
jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { ForbiddenException } from '@nestjs/common'
import { Test, type TestingModule } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { CommandBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { UserType } from '@xpert-ai/contracts'
import {
    createExecutionIdentity,
    runWithExecutionIdentity,
    type ResolvedExecutionIdentity
} from '@xpert-ai/server-core'
import {
    RequestContext,
    ProjectPipelineRuntimeAdapterRegistry,
    XPERT_RUNTIME_CAPABILITIES_TOKEN,
    type ProjectPipelineAssistantContext,
    type ProjectPipelineAssistantOperation,
    type ProjectPipelineContext,
    type AgentMiddlewareAssistantTaskResult
} from '@xpert-ai/plugin-sdk'
import { ProjectPipelineAssistantBridgeService } from './pipeline-assistant-bridge.service'
import { ProjectPipelineOperationEntity } from '../persistence/pipeline.entity'
import { ProjectPipelineOperationStore } from './pipeline-operation.store'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { PublishedXpertAccessService } from '../../../xpert/published-access/index'
import { ResolveAssistantPrincipalCommand } from '../../../xpert/assistant-principal/resolve-assistant-principal.command'

const modules: TestingModule[] = []
afterEach(async () => {
    await Promise.all(modules.splice(0).map((module) => module.close()))
})

async function fixture(ownerType = UserType.COMMUNICATION) {
    const scope = {
        projectId: randomUUID(),
        actor: { userId: randomUUID(), tenantId: randomUUID(), organizationId: randomUUID() }
    }
    const assistant = {
        id: randomUUID(),
        userId: randomUUID(),
        tenantId: scope.actor.tenantId,
        organizationId: scope.actor.organizationId,
        workspaceId: randomUUID(),
        version: '1'
    }
    const executorId = ownerType === UserType.COMMUNICATION ? assistant.userId : scope.actor.userId
    const ownerIdentity = createExecutionIdentity(
        { id: scope.actor.userId, tenantId: scope.actor.tenantId, type: ownerType },
        { ...scope.actor, kind: ownerType === UserType.USER ? 'user' : 'service' }
    )
    const resolve = jest.fn(
        async (_command: ResolveAssistantPrincipalCommand): Promise<ResolvedExecutionIdentity | null> =>
            createExecutionIdentity(
                { id: executorId, tenantId: scope.actor.tenantId, type: UserType.COMMUNICATION },
                { ...scope.actor, userId: executorId, kind: 'service' }
            )
    )
    const operation = new ProjectPipelineOperationEntity()
    operation.id = randomUUID()
    operation.handlerRef = 'example.work@1'
    operation.dispatchStartedAt = new Date()
    operation.context = {
        ...scope,
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: operation.id,
            inputDigest: 'a'.repeat(64),
            generation: 1
        },
        idempotencyKey: operation.id,
        inputs: {},
        context: { brief: 'brief.md' },
        parameters: {},
        subjects: []
    }
    const intent = {
        userId: executorId,
        xpertId: assistant.id,
        workspaceId: assistant.workspaceId,
        publishedVersion: '1',
        executionId: operation.id,
        conversationId: randomUUID(),
        input: { prompt: 'Stage' }
    }
    operation.assistantIntent = intent
    const native: AgentMiddlewareAssistantTaskResult = {
        status: 'succeeded',
        executionId: intent.executionId,
        conversationId: intent.conversationId,
        control: {
            version: 1,
            source: 'platform',
            subject: { kind: 'execution', id: intent.executionId },
            scope: 'owned_subtree',
            state: 'settled',
            desired: 'running',
            taskId: randomUUID(),
            rootId: randomUUID(),
            revision: 1,
            executionId: intent.executionId,
            threadId: 'thread',
            observedAt: new Date().toISOString()
        }
    }
    const query = {
        addSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getOneOrFail: async () => operation
    }
    const statusActors: string[] = []
    const getTaskStatus = jest.fn(async () => {
        statusActors.push(RequestContext.currentUserId())
        return native
    })
    const outputs = {
        result: {
            resolverRef: 'example.evidence@1',
            schemaRef: 'example.result@1',
            objectKey: 'result',
            version: '1',
            digest: 'b'.repeat(64)
        }
    }
    const collect = jest.fn(
        async (context: ProjectPipelineAssistantContext): ReturnType<ProjectPipelineAssistantOperation['collect']> => {
            expect(RequestContext.currentUserId()).toBe(executorId)
            expect(context.actor).toEqual({ ...scope.actor, userId: executorId })
            expect(RequestContext.currentTenantId()).toBe(scope.actor.tenantId)
            expect(RequestContext.getOrganizationId()).toBe(scope.actor.organizationId)
            return outputs
        }
    )
    const assertCanUseXpert = jest.fn()
    const getPublishedXpertInTenant = jest.fn().mockResolvedValue(assistant)
    const module = await Test.createTestingModule({
        providers: [
            ProjectPipelineAssistantBridgeService,
            {
                provide: ProjectPipelineAppointmentsService,
                useValue: {
                    assertCurrent: jest.fn(),
                    assertOperation: jest.fn(),
                    eligible: jest.fn().mockResolvedValue([])
                }
            },
            {
                provide: getRepositoryToken(ProjectPipelineOperationEntity),
                useValue: { createQueryBuilder: () => query }
            },
            { provide: XpertProjectAccessService, useValue: { assertCanUseXpert } },
            { provide: PublishedXpertAccessService, useValue: { getPublishedXpertInTenant } },
            { provide: ProjectPipelineOperationStore, useValue: {} },
            { provide: ProjectPipelineRuntimeAdapterRegistry, useValue: { resolve: () => ({ collect }) } },
            { provide: XPERT_RUNTIME_CAPABILITIES_TOKEN, useValue: { require: () => ({ getTaskStatus }) } },
            { provide: CommandBus, useValue: { execute: resolve } }
        ]
    }).compile()
    modules.push(module)
    const observe = (context: ProjectPipelineContext = scope) =>
        runWithExecutionIdentity(ownerIdentity, async () => {
            try {
                return await module
                    .get(ProjectPipelineAssistantBridgeService)
                    .observe(context, { mode: 'inspect', operation, fence: 1 }, randomUUID(), assistant.id)
            } finally {
                expect(RequestContext.currentUserId()).toBe(scope.actor.userId)
            }
        })
    const candidate = (context: ProjectPipelineContext = scope) =>
        runWithExecutionIdentity(ownerIdentity, () =>
            module.get(ProjectPipelineAssistantBridgeService).candidate(context, assistant.id)
        )
    return {
        candidate,
        assistant,
        getPublishedXpertInTenant,
        observe,
        scope,
        executorId,
        operation,
        intent,
        outputs,
        resolve,
        collect,
        getTaskStatus,
        statusActors,
        assertCanUseXpert,
        native
    }
}

describe('Pipeline Assistant catalog candidates', () => {
    it('uses a single authorized publication for the display name and version, and reads again on the next lookup', async () => {
        const f = await fixture(UserType.USER)
        f.getPublishedXpertInTenant
            .mockResolvedValueOnce({ ...f.assistant, title: 'Writer', name: 'internal' })
            .mockResolvedValueOnce({ ...f.assistant, name: 'Editor', version: '2' })
        await expect(f.candidate()).resolves.toEqual({ id: f.assistant.id, name: 'Writer', publishedVersion: '1' })
        expect(f.getPublishedXpertInTenant).toHaveBeenCalledTimes(1)
        expect(f.getPublishedXpertInTenant).toHaveBeenCalledWith(f.assistant.id)
        await expect(f.candidate()).resolves.toEqual({ id: f.assistant.id, name: 'Editor', publishedVersion: '2' })
        expect(f.getPublishedXpertInTenant).toHaveBeenCalledTimes(2)
        expect(f.assertCanUseXpert).toHaveBeenCalledTimes(2)
    })

    it('rechecks project access before reading the publication and propagates revocation', async () => {
        const f = await fixture()
        await expect(f.candidate()).resolves.toEqual({
            id: f.assistant.id,
            name: f.assistant.id,
            publishedVersion: '1'
        })
        const denied = new ForbiddenException()
        f.assertCanUseXpert.mockRejectedValueOnce(denied)
        await expect(f.candidate()).rejects.toBe(denied)
        expect(f.assertCanUseXpert).toHaveBeenCalledTimes(2)
        expect(f.getPublishedXpertInTenant).toHaveBeenCalledTimes(1)
    })

    it.each(['tenantId', 'organizationId', 'workspaceId'] as const)(
        'rejects an invalid publication %s',
        async (field) => {
            const f = await fixture()
            f.getPublishedXpertInTenant.mockResolvedValueOnce({
                ...f.assistant,
                [field]: field === 'workspaceId' ? null : randomUUID()
            })
            await expect(f.candidate()).rejects.toMatchObject({ response: { code: 'EXECUTOR_SCOPE_MISMATCH' } })
            expect(f.getPublishedXpertInTenant).toHaveBeenCalledTimes(1)
        }
    )

    it('rejects an actor mismatch before any project or publication read', async () => {
        const f = await fixture()
        await expect(
            f.candidate({ ...f.scope, actor: { ...f.scope.actor, userId: randomUUID() } })
        ).rejects.toMatchObject({ response: { code: 'EXECUTOR_ACTOR_CONTEXT_MISMATCH' } })
        expect(f.assertCanUseXpert).not.toHaveBeenCalled()
        expect(f.getPublishedXpertInTenant).not.toHaveBeenCalled()
    })
})

describe('Pipeline Assistant output read identity', () => {
    it('uses the persisted executor for status and output reads without rewriting the run owner or context', async () => {
        const f = await fixture()
        const original = JSON.stringify(f.operation)
        await expect(f.observe()).resolves.toMatchObject({ status: 'succeeded', outputs: f.outputs })
        expect(f.statusActors).toEqual([f.executorId])
        expect(f.collect).toHaveBeenCalledTimes(1)
        expect(f.collect).toHaveBeenCalledWith(
            expect.objectContaining({
                context: { brief: 'brief.md' },
                executor: expect.objectContaining({ userId: f.executorId, conversationId: f.intent.conversationId })
            })
        )
        expect(f.resolve.mock.calls).toEqual(
            Array.from({ length: 2 }, () => [
                new ResolveAssistantPrincipalCommand({
                    ...f.scope.actor,
                    userId: f.executorId,
                    assistantId: f.intent.xpertId,
                    projectId: f.scope.projectId
                })
            ])
        )
        expect(JSON.stringify(f.operation)).toBe(original)
    })

    it('keeps a human execution under its original user without switching to an Assistant account', async () => {
        const f = await fixture(UserType.USER)
        await expect(f.observe()).resolves.toMatchObject({ status: 'succeeded' })
        expect(f.statusActors).toEqual([f.scope.actor.userId])
        expect(f.collect).toHaveBeenCalledTimes(1)
        expect(f.resolve).not.toHaveBeenCalled()
    })

    it('does not fall back to the run owner when the executor is revoked between status and output reads', async () => {
        const f = await fixture()
        const restore = f.resolve.getMockImplementation()
        f.resolve.mockImplementationOnce(restore).mockRejectedValueOnce(new ForbiddenException('Principal revoked'))
        await expect(f.observe()).resolves.toMatchObject({ status: 'unknown' })
        expect(f.getTaskStatus).toHaveBeenCalledTimes(1)
        expect(f.collect).not.toHaveBeenCalled()
    })

    it('restores identity again on inspection after an uncertain output read', async () => {
        const f = await fixture()
        f.collect.mockRejectedValueOnce(new Error('Output read unavailable'))
        await expect(f.observe()).resolves.toMatchObject({ status: 'unknown' })
        await expect(f.observe()).resolves.toMatchObject({ status: 'succeeded', outputs: f.outputs })
        expect(f.resolve).toHaveBeenCalledTimes(4)
        expect(f.statusActors).toEqual([f.executorId, f.executorId])
    })

    it('preserves a settled execution and the concrete output rejection across plugin copies', async () => {
        const f = await fixture()
        f.collect.mockRejectedValueOnce({ kind: 'pipeline_output_rejected', code: 'REQUIRED_FILE_MISSING' })
        await expect(f.observe()).resolves.toMatchObject({
            status: 'failed',
            code: 'REQUIRED_FILE_MISSING',
            control: { state: 'settled' },
            execution: { status: 'succeeded' }
        })
    })
    it('retains known execution settlement when the output read is uncertain', async () => {
        const f = await fixture()
        f.collect.mockRejectedValueOnce(Error('private transport response'))
        const receipt = await f.observe()
        expect(receipt).toMatchObject({
            status: 'unknown',
            code: 'ASSISTANT_OUTPUT_COLLECTION_UNAVAILABLE',
            control: { state: 'settled' },
            execution: { status: 'succeeded' }
        })
        expect(JSON.stringify(receipt)).not.toContain('private transport response')
    })

    it('reports missing acceptance separately from an uncertain read', async () => {
        const f = await fixture()
        f.collect.mockResolvedValue(null)
        await expect(f.observe()).resolves.toMatchObject({ status: 'failed', code: 'ASSISTANT_OUTPUT_NOT_SUBMITTED' })
    })

    it('does not collect while native execution is still running', async () => {
        const f = await fixture()
        f.native.status = 'running'
        await expect(f.observe()).resolves.toMatchObject({ status: 'pending' })
        expect(f.collect).not.toHaveBeenCalled()
        expect(f.resolve).toHaveBeenCalledTimes(1)
    })

    it('preserves authorization denial before accessing execution or outputs', async () => {
        const f = await fixture(),
            denied = new ForbiddenException()
        f.assertCanUseXpert.mockRejectedValue(denied)
        await expect(f.observe()).rejects.toBe(denied)
        expect(f.getTaskStatus).not.toHaveBeenCalled()
        expect(f.collect).not.toHaveBeenCalled()
        expect(f.resolve).not.toHaveBeenCalled()
    })

    it.each(['userId', 'tenantId', 'organizationId'] as const)(
        'rejects a mismatched %s in the requested scope',
        async (field) => {
            const f = await fixture()
            await expect(
                f.observe({ ...f.scope, actor: { ...f.scope.actor, [field]: randomUUID() } })
            ).rejects.toMatchObject({ response: { code: 'EXECUTOR_ACTOR_CONTEXT_MISMATCH' } })
            expect(f.getTaskStatus).not.toHaveBeenCalled()
            expect(f.collect).not.toHaveBeenCalled()
        }
    )

    it('isolates executor identities across overlapping result reads', async () => {
        const first = await fixture(),
            second = await fixture()
        let release: () => void
        const barrier = new Promise<void>((resolve) => {
            release = resolve
        })
        const read = first.collect.getMockImplementation()
        first.collect.mockImplementationOnce(async (context) => {
            await barrier
            return read(context)
        })
        second.collect.mockImplementationOnce(async () => {
            expect(RequestContext.currentUserId()).toBe(second.executorId)
            release()
            return second.outputs
        })
        const results = await Promise.all([first.observe(), second.observe()])
        expect(results.map((result) => result.status)).toEqual(['succeeded', 'succeeded'])
        expect(first.collect).toHaveBeenCalledTimes(1)
        expect(second.collect).toHaveBeenCalledTimes(1)
    })
})
