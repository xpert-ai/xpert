import { ConflictException, ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { randomUUID } from 'node:crypto'
import { UserType, type IUser } from '@xpert-ai/contracts'
import {
    ProjectPipelineRuntimeAdapterRegistry,
    RequestContext,
    type ProjectPipelineSubjectResolver
} from '@xpert-ai/plugin-sdk'
import { ConfigureProjectPipelineParticipantHandler } from './configure-project-pipeline-participant.handler'
import { ConfigureProjectPipelineParticipantCommand } from '../configure-project-pipeline-participant.command'
import { ProjectAccessRuntimeService } from '../../services/project-access-runtime.service'
import {
    ProjectPipelineInstanceEntity,
    ProjectPipelineRoundEntity,
    ProjectPipelineRunEntity,
    ProjectPipelineDefinitionEntity
} from '../../pipeline/persistence/pipeline.entity'
import { participantsFixture } from '../../pipeline/queries/participants.fixture'
import { EntityManager } from 'typeorm'
jest.mock('../../services/project-access-runtime.service', () => ({ ProjectAccessRuntimeService: class {} }))

async function fixture() {
    const { context, input } = participantsFixture(),
        runId = randomUUID(),
        definitionId = randomUUID()
    const change = {
        instanceId: input.instanceId,
        roundId: input.roundId,
        key: 'review',
        expectedRevision: '2',
        requestId: randomUUID(),
        mode: 'inherit' as const,
        userIds: [],
        reason: 'Restore eligible reviewers'
    }
    const instance = { id: input.instanceId, currentRoundId: input.roundId, currentRunId: runId, authority: 'platform' }
    const round = { id: input.roundId, runId, state: 'active', subjectVersionSet: input.subjects }
    const run = { id: runId, instanceId: instance.id, definitionId, state: 'active', bindingSnapshot: input.binding }
    const readable = [{ projectId: context.projectId, canManage: true, archived: false }]
    const access = { listReadable: jest.fn().mockResolvedValue(readable) }
    const events: string[] = []
    const configureParticipant = jest.fn(async () => {
        events.push('domain-write')
    })
    const resolve = jest.fn(
        (): Pick<ProjectPipelineSubjectResolver, 'configureParticipant'> => ({ configureParticipant })
    )
    const manager = Object.create(EntityManager.prototype) as EntityManager
    const transaction = jest.fn(async (callback: (manager: EntityManager) => Promise<unknown>) => callback(manager))
    Object.defineProperty(manager, 'transaction', { value: transaction, configurable: true })
    jest.spyOn(manager, 'query').mockResolvedValue([])
    const lock = jest.spyOn(manager, 'findOneOrFail').mockImplementation(async () => {
        events.push('project-lock')
        return {}
    })
    const read = jest
        .spyOn(manager, 'findOneBy')
        .mockImplementation(async (entity) =>
            entity === ProjectPipelineInstanceEntity
                ? instance
                : entity === ProjectPipelineRoundEntity
                  ? round
                  : entity === ProjectPipelineRunEntity
                    ? run
                    : entity === ProjectPipelineDefinitionEntity
                      ? { definition: input.definition }
                      : null
        )
    jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(context.actor.userId)
    jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(context.actor.tenantId)
    jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(context.actor.organizationId)
    jest.spyOn(RequestContext, 'currentUser').mockReturnValue({
        id: context.actor.userId,
        type: UserType.USER
    } as IUser)
    const module = await Test.createTestingModule({
        providers: [
            ConfigureProjectPipelineParticipantHandler,
            { provide: getRepositoryToken(ProjectPipelineInstanceEntity), useValue: { manager } },
            { provide: ProjectAccessRuntimeService, useValue: access },
            { provide: ProjectPipelineRuntimeAdapterRegistry, useValue: { resolve } }
        ]
    }).compile()
    const handler = module.get(ConfigureProjectPipelineParticipantHandler)
    return {
        context,
        input,
        change,
        instance,
        round,
        run,
        access,
        readable,
        configureParticipant,
        resolve,
        transaction,
        lock,
        read,
        events,
        execute: () => handler.execute(new ConfigureProjectPipelineParticipantCommand(context, change))
    }
}

describe('configure current pipeline responsibility', () => {
    afterEach(() => jest.restoreAllMocks())
    it('locks the Project and delegates saved scope plus the unchanged revision and retry identity', async () => {
        const f = await fixture()
        await expect(f.execute()).resolves.toEqual({ accepted: true })
        expect(f.events).toEqual(['project-lock', 'domain-write'])
        expect(f.resolve).toHaveBeenCalledWith('subject', f.input.definition.subjectResolverRef, f.context.actor)
        expect(f.configureParticipant).toHaveBeenCalledWith(f.context, { ...f.input, canManage: true }, f.change)
        expect(f.lock).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                where: {
                    id: f.context.projectId,
                    tenantId: f.context.actor.tenantId,
                    organizationId: f.context.actor.organizationId
                },
                lock: { mode: 'pessimistic_write' }
            })
        )
        await f.execute()
        expect(f.configureParticipant.mock.calls[0]).toEqual(f.configureParticipant.mock.calls[1])
        for (const [, scope] of f.read.mock.calls)
            expect(scope).toMatchObject({
                projectId: f.context.projectId,
                tenantId: f.context.actor.tenantId,
                organizationId: f.context.actor.organizationId
            })
    })
    it.each(['user', 'tenant', 'organization', 'communication'])(
        'rejects mismatched or delegated actor: %s',
        async (kind) => {
            const f = await fixture()
            if (kind === 'user') jest.mocked(RequestContext.currentUserId).mockReturnValue(randomUUID())
            if (kind === 'tenant') jest.mocked(RequestContext.currentTenantId).mockReturnValue(randomUUID())
            if (kind === 'organization') jest.mocked(RequestContext.getOrganizationId).mockReturnValue(randomUUID())
            if (kind === 'communication')
                jest.mocked(RequestContext.currentUser).mockReturnValue({ type: UserType.COMMUNICATION } as IUser)
            await expect(f.execute()).rejects.toThrow(ForbiddenException)
            expect(f.transaction).not.toHaveBeenCalled()
        }
    )
    it.each(['member', 'archived', 'other-project'])('rejects insufficient Project management: %s', async (kind) => {
        const f = await fixture()
        if (kind === 'member') f.readable[0].canManage = false
        if (kind === 'archived') f.readable[0].archived = true
        if (kind === 'other-project') f.readable[0].projectId = randomUUID()
        await expect(f.execute()).rejects.toThrow(ForbiddenException)
        expect(f.transaction).not.toHaveBeenCalled()
    })
    it.each(['round', 'run', 'round-owner', 'provider'])(
        'rejects stale or mismatched saved scope: %s',
        async (kind) => {
            const f = await fixture()
            if (kind === 'round') f.instance.currentRoundId = randomUUID()
            if (kind === 'run') f.instance.currentRunId = randomUUID()
            if (kind === 'round-owner')
                f.read.mockImplementationOnce(async () => f.instance).mockImplementationOnce(async () => null)
            if (kind === 'provider') f.instance.authority = 'provider'
            await expect(f.execute()).rejects.toThrow(ConflictException)
            expect(f.configureParticipant).not.toHaveBeenCalled()
        }
    )
    it('leaves completed-domain policy to the resolver but supplies the closed flag', async () => {
        const f = await fixture()
        f.run.state = 'completed'
        await f.execute()
        expect(f.configureParticipant).toHaveBeenCalledWith(
            f.context,
            expect.objectContaining({ closed: true, historical: false }),
            f.change
        )
    })
    it('propagates domain eligibility/revision rejection without returning an accepted receipt', async () => {
        const f = await fixture()
        f.configureParticipant.mockRejectedValueOnce(new ConflictException('changed'))
        await expect(f.execute()).rejects.toThrow(ConflictException)
    })
    it('rejects a domain that does not expose responsibility configuration', async () => {
        const f = await fixture()
        f.resolve.mockReturnValueOnce({})
        await expect(f.execute()).rejects.toThrow(ForbiddenException)
        expect(f.configureParticipant).not.toHaveBeenCalled()
    })
})
