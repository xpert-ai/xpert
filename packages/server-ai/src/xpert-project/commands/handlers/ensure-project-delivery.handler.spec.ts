import { ConflictException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { ProjectPipelineRuntimeAdapterRegistry } from '@xpert-ai/plugin-sdk'
import { EnsureProjectDeliveryHandler } from './ensure-project-delivery.handler'
import { ProjectPipelineCommandsService } from '../../pipeline/runtime/pipeline-commands.service'
import { ProjectPipelineInstanceEntity } from '../../pipeline/persistence/pipeline.entity'
import { pipelineDigest } from '../../pipeline/persistence/pipeline-identity'
import { EnsureProjectDeliveryCommand } from '../index'
jest.mock('../../pipeline/runtime/pipeline-commands.service', () => ({ ProjectPipelineCommandsService: class {} }))

const context = {
    actor: { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() },
    projectId: randomUUID()
}
const resolverRef = 'skill_engineering.delivery-subject@1'
const bindingId = randomUUID()

const subject = {
    resolverRef,
    objectKey: `${randomUUID()}/${randomUUID()}`,
    version: `PREP-${randomUUID()}`,
    digest: 'a'.repeat(64)
}
const instance = { id: randomUUID(), currentRunId: randomUUID(), currentRoundId: randomUUID(), revision: 8, subject }

describe('domain delivery reconciliation', () => {
    const start = jest.fn(),
        nextRound = jest.fn(),
        round = jest.fn()
    let ensure: EnsureProjectDeliveryHandler
    beforeEach(async () => {
        jest.resetAllMocks()
        start.mockResolvedValue({
            instanceId: instance.id,
            runId: instance.currentRunId,
            roundId: 'original-round',
            revision: 1
        })
        round.mockResolvedValue({ id: instance.currentRoundId, inputDigest: pipelineDigest([subject]) })
        const module = await Test.createTestingModule({
            providers: [
                EnsureProjectDeliveryHandler,
                { provide: ProjectPipelineCommandsService, useValue: { start, nextRound } },
                {
                    provide: ProjectPipelineRuntimeAdapterRegistry,
                    useValue: { resolve: () => ({ resolve: async () => subject }) }
                },
                {
                    provide: getRepositoryToken(ProjectPipelineInstanceEntity),
                    useValue: {
                        findOneByOrFail: async () => instance,
                        manager: { findOneByOrFail: round }
                    }
                }
            ]
        }).compile()
        ensure = module.get(EnsureProjectDeliveryHandler)
    })
    it('returns the actual current round on repeated starts instead of the original receipt', async () => {
        const input = {
            bindingId,
            objectKey: subject.objectKey,
            triggerKey: subject.objectKey,
            title: 'Skill delivery'
        }
        const result = await ensure.execute(new EnsureProjectDeliveryCommand(context, input))
        expect(result).toEqual({
            instanceId: instance.id,
            runId: instance.currentRunId,
            roundId: instance.currentRoundId,
            revision: 8
        })
        expect(nextRound).not.toHaveBeenCalled()
    })
    it('uses one deterministic next-round request when a different candidate supersedes the subject', async () => {
        round.mockResolvedValue({ id: instance.currentRoundId, inputDigest: 'previous' })
        nextRound.mockResolvedValue({ roundId: 'new' })
        const input = {
            bindingId,
            objectKey: subject.objectKey,
            triggerKey: subject.objectKey,
            title: 'Skill delivery'
        }
        await ensure.execute(new EnsureProjectDeliveryCommand(context, input))
        await ensure.execute(new EnsureProjectDeliveryCommand(context, input))
        expect(nextRound.mock.calls[0]).toEqual(nextRound.mock.calls[1])
        expect(nextRound.mock.calls[0][1]).toMatchObject({ instanceId: instance.id, expectedRevision: 8 })
    })
    it('reconciles a revision race while preserving the deterministic request key', async () => {
        round.mockResolvedValue({ id: instance.currentRoundId, inputDigest: 'previous' })
        nextRound
            .mockRejectedValueOnce(new ConflictException({ code: 'ROUND_REVISION_CONFLICT' }))
            .mockResolvedValue({ roundId: 'new' })
        const result = await ensure.execute(
            new EnsureProjectDeliveryCommand(context, {
                bindingId,
                objectKey: subject.objectKey,
                triggerKey: subject.objectKey,
                title: 'Delivery'
            })
        )
        expect(result).toEqual({ roundId: 'new' })
        expect(nextRound.mock.calls[0]).toEqual(nextRound.mock.calls[1])
    })
    it('does not retry unrelated conflicts even if their display text mentions a revision conflict', async () => {
        round.mockResolvedValue({ id: instance.currentRoundId, inputDigest: 'previous' })
        nextRound.mockRejectedValue(
            new ConflictException({ code: 'ROUND_LIMIT_EXCEEDED', message: 'Not ROUND_REVISION_CONFLICT' })
        )
        await expect(
            ensure.execute(
                new EnsureProjectDeliveryCommand(context, {
                    bindingId,
                    objectKey: subject.objectKey,
                    triggerKey: subject.objectKey,
                    title: 'Delivery'
                })
            )
        ).rejects.toMatchObject({ response: { code: 'ROUND_LIMIT_EXCEEDED' } })
        expect(nextRound).toHaveBeenCalledTimes(1)
    })
})
