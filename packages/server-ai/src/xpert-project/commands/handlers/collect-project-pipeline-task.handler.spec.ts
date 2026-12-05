jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { Test } from '@nestjs/testing'
import { CommandBus, CqrsModule } from '@nestjs/cqrs'
import { ForbiddenException } from '@nestjs/common'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { JsonContains } from 'typeorm'
import type { ConversationResourceCard, ProjectPipelineEvidenceRef } from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterRegistry,
    RequestContext,
    type ProjectPipelineOperationContext,
    type ProjectPipelineAssistantContext,
    type ProjectPipelineAssistantOperation
} from '@xpert-ai/plugin-sdk'
import { CollectProjectPipelineTaskHandler } from './collect-project-pipeline-task.handler'
import { CollectProjectPipelineTaskCommand } from '../index'
import { XpertProjectAccessService } from '../../services/project-access.service'
import { ProjectPipelineOperationEntity } from '../../pipeline/persistence/pipeline.entity'
import { pipelineAssistantTaskId } from '../../pipeline/runtime/pipeline-assistant-task'

async function fixture() {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(actor.organizationId)
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.userId)
    const projectId = randomUUID(),
        conversationId = randomUUID(),
        id = randomUUID()
    const context: ProjectPipelineOperationContext = {
        actor: { ...actor },
        projectId,
        work: {
            instanceId: randomUUID(),
            runId: randomUUID(),
            roundId: randomUUID(),
            nodeInstanceId: randomUUID(),
            operationId: id,
            generation: 1,
            inputDigest: 'a'.repeat(64)
        },
        idempotencyKey: id,
        context: { brief: 'brief.md' },
        inputs: {},
        parameters: {},
        subjects: []
    }
    const operation = {
        id,
        handlerRef: 'example@1',
        context,
        assistantIntent: {
            userId: actor.userId,
            conversationId,
            executionId: id,
            xpertId: randomUUID(),
            workspaceId: randomUUID(),
            publishedVersion: '1',
            input: { prompt: 'stage' }
        }
    }
    const repository = { findOne: jest.fn(async () => operation) }
    const access = { assertCanRead: jest.fn(), assertCanEdit: jest.fn() }
    const outputs: Record<string, ProjectPipelineEvidenceRef> = {
        result: { resolverRef: 'example.evidence@1', objectKey: id, version: '1', digest: 'b'.repeat(64) }
    }
    const card: ConversationResourceCard = {
        resource: { namespace: 'example', type: 'delivery', id },
        title: 'Result',
        open: { target: 'workbench.file', viewKey: 'example.delivery', targetId: id, fileKey: 'output' }
    }
    const collect = jest.fn(async (_c: ProjectPipelineAssistantContext): Promise<typeof outputs | null> => outputs)
    const cards = jest.fn(
        async (_c: ProjectPipelineAssistantContext, _outputs: typeof outputs): Promise<ConversationResourceCard[]> => [
            card
        ]
    )
    const adapter: Pick<ProjectPipelineAssistantOperation, 'collect' | 'resourceCards'> = {
        collect,
        resourceCards: cards
    }
    const adapters = { resolve: jest.fn(() => adapter) }
    const module = await Test.createTestingModule({
        imports: [CqrsModule],
        providers: [
            CollectProjectPipelineTaskHandler,
            { provide: getRepositoryToken(ProjectPipelineOperationEntity), useValue: repository },
            { provide: XpertProjectAccessService, useValue: access },
            { provide: ProjectPipelineRuntimeAdapterRegistry, useValue: adapters }
        ]
    }).compile()
    await module.init()
    const command = new CollectProjectPipelineTaskCommand(
        projectId,
        conversationId,
        pipelineAssistantTaskId({ actor, projectId }, id)
    )
    return {
        module,
        operation,
        actor,
        access,
        adapter,
        adapters,
        collect,
        cards,
        card,
        outputs,
        repository,
        command,
        execute: (input = command) => module.get(CommandBus).execute(input)
    }
}

describe('Pipeline task acceptance collection', () => {
    let f: Awaited<ReturnType<typeof fixture>>
    beforeEach(async () => {
        f = await fixture()
    })
    afterEach(async () => {
        await f?.module.close()
        jest.restoreAllMocks()
    })

    it('uses the registered command and persisted executor to collect and present the same evidence', async () => {
        expect(await f.execute()).toEqual({ collected: true, cards: [f.card] })
        const { input, ...executor } = f.operation.assistantIntent
        const expected = { ...f.operation.context, actor: f.actor, executor }
        expect(f.collect).toHaveBeenCalledWith(expected)
        expect(f.cards).toHaveBeenCalledWith(expected, f.outputs)
        expect(f.adapters.resolve).toHaveBeenCalledWith('assistant_operation', f.operation.handlerRef, f.actor)
        expect(f.collect.mock.calls[0][0].executor).not.toHaveProperty('input')
    })
    it('scopes the operation lookup to the current tenant, organization, Project and conversation', async () => {
        await f.execute()
        expect(f.repository.findOne).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    tenantId: f.actor.tenantId,
                    organizationId: f.actor.organizationId,
                    projectId: f.command.projectId,
                    assistantIntent: JsonContains({ conversationId: f.command.conversationId })
                }
            })
        )
    })
    it('does not collect another task under the same conversation', async () => {
        expect(
            await f.execute(
                new CollectProjectPipelineTaskCommand(f.command.projectId, f.command.conversationId, randomUUID())
            )
        ).toBeNull()
        expect(f.collect).not.toHaveBeenCalled()
        expect(f.cards).not.toHaveBeenCalled()
    })
    it('does not interpret an ordinary task conversation as a pipeline stage', async () => {
        f.repository.findOne.mockResolvedValue(null)
        expect(await f.execute()).toBeNull()
        expect(f.access.assertCanEdit).not.toHaveBeenCalled()
        expect(f.collect).not.toHaveBeenCalled()
    })
    it.each(['assertCanRead', 'assertCanEdit'] as const)(
        'rechecks %s before collecting or presenting',
        async (permission) => {
            f.access[permission].mockRejectedValueOnce(new ForbiddenException())
            await expect(f.execute()).rejects.toBeInstanceOf(ForbiddenException)
            expect(f.collect).not.toHaveBeenCalled()
            expect(f.cards).not.toHaveBeenCalled()
            if (permission === 'assertCanRead') expect(f.repository.findOne).not.toHaveBeenCalled()
        }
    )
    it('rejects a different execution actor before resolving the adapter', async () => {
        f.operation.assistantIntent.userId = randomUUID()
        await expect(f.execute()).rejects.toMatchObject({ status: 403 })
        expect(f.adapters.resolve).not.toHaveBeenCalled()
    })
    it('collects under the persisted executor when the original run owner differs', async () => {
        const owner = randomUUID()
        f.operation.context.actor.userId = owner
        await f.execute()
        expect(f.collect.mock.calls[0][0].actor.userId).toBe(f.actor.userId)
        expect(f.operation.context.actor.userId).toBe(owner)
    })
    it('does not present a delivery until evidence is collected', async () => {
        f.collect.mockResolvedValue(null)
        expect(await f.execute()).toEqual({ collected: false, cards: [] })
        expect(f.cards).not.toHaveBeenCalled()
    })
    it('supports accepted results without a presentation adapter', async () => {
        delete f.adapter.resourceCards
        expect(await f.execute()).toEqual({ collected: true, cards: [] })
    })
    it('preserves an uncertain collection error without presenting a success', async () => {
        const error = new Error('evidence temporarily unavailable')
        f.collect.mockRejectedValueOnce(error)
        await expect(f.execute()).rejects.toBe(error)
        expect(f.cards).not.toHaveBeenCalled()
    })
    it('retries card generation with the same accepted evidence and leaves operation state intact', async () => {
        const before = JSON.stringify(f.operation)
        const error = new Error('presentation temporarily unavailable')
        f.cards.mockRejectedValueOnce(error)
        await expect(f.execute()).rejects.toBe(error)
        expect(await f.execute()).toEqual({ collected: true, cards: [f.card] })
        expect(f.cards.mock.calls[0]).toEqual(f.cards.mock.calls[1])
        expect(JSON.stringify(f.operation)).toBe(before)
    })
})
