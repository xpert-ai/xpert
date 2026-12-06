import { skillPipelineRefs } from '@xpert-ai/contracts'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { ResolveProjectDeliveryWorkQuery } from '../../../../xpert-project/queries/index'
import {
    PrepareEvolutionChangeCommand,
    DispatchEvolutionChangeCommand
} from '../../../../agent-evolution/commands/index'
import { FindEvolutionChangeQuery, ReadEvolutionChangeQuery } from '../../../../agent-evolution/queries/index'
import { randomUUID } from 'node:crypto'
import { ManagedSkill, SkillImprovementRequest } from '../../skill-governance.entities'
import { skillRecord } from '../../skill-governance.test-fixture'
import { SubmitSkillChangeCommand } from '../index'
import { SubmitSkillChangeHandler } from './submit-skill-change.handler'

describe('skill change submission', () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
    let skill: ManagedSkill, request: SkillImprovementRequest, committed: boolean
    const records = { list: jest.fn(), read: jest.fn() },
        evaluation = { find: jest.fn() }
    const changes = { prepare: jest.fn(), dispatchPrepared: jest.fn() },
        delivery = { ensure: jest.fn(), guard: jest.fn() }
    const authorizeWork = jest.fn()
    const access = { assertCanEdit: jest.fn() },
        versions = { findOneBy: jest.fn() }
    const requests = { findOne: jest.fn(), update: jest.fn() },
        get = jest.fn(),
        snapshot = jest.fn()
    const manager = {
        query: jest.fn(),
        findOne: jest.fn(),
        findOneBy: jest.fn(),
        getRepository: jest.fn(),
        transaction: jest.fn()
    }
    let handler: SubmitSkillChangeHandler
    const input = () => ({ requestId: randomUUID(), expectedRevision: 2, requestIds: [request.id] })
    const submit = (body = input()) => handler.execute(new SubmitSkillChangeCommand(skill.id, body))
    beforeEach(() => {
        jest.resetAllMocks()
        committed = false
        skill = Object.assign(new ManagedSkill(), skillRecord(scope), {
            id: randomUUID(),
            revision: 2,
            draftSnapshotId: randomUUID(),
            evaluationSuiteId: randomUUID(),
            publishedVersionId: null,
            changeRequest: null,
            pullRequest: null
        })
        request = Object.assign(new SkillImprovementRequest(), {
            id: randomUUID(),
            ...scope,
            skillId: skill.id,
            revision: 3,
            triage: { expectedRevision: 1, kind: 'skill_defect', summary: 'Fix' },
            changeId: null,
            deliveryAttempts: [],
            deliveryHistory: [],
            adoptionChoice: null,
            adoptedVersionId: null,
            adoptedAt: null,
            verification: null,
            verificationExecutionId: null
        })
        const row = { id: skill.draftSnapshotId, artifactHash: 'a'.repeat(64), manifest: { source: skill.source } }
        snapshot.mockResolvedValue({ row, bundle: {} })
        get.mockResolvedValue(skill)
        records.list.mockResolvedValue([])
        evaluation.find.mockResolvedValue({ id: skill.evaluationSuiteId, hash: 'b'.repeat(64) })
        changes.prepare.mockImplementation(async (data, options) => {
            expect(committed).toBe(false)
            expect(options).toEqual({ manager, defer: true })
            return { ...data, createdBy: actor.userId, changeId: `EVO-${randomUUID()}`, status: 'preparing' }
        })
        changes.dispatchPrepared.mockImplementation(async () => {
            expect(committed).toBe(true)
        })
        manager.findOne.mockImplementation(async (entity) => (entity === SkillImprovementRequest ? request : skill))
        manager.findOneBy.mockImplementation(async () => request)
        manager.getRepository.mockImplementation((entity: unknown) => {
            if (entity === SkillImprovementRequest) return requests
            throw new Error('Unexpected repository')
        })
        requests.findOne.mockResolvedValue(request)
        requests.update.mockImplementation(async (_where, update) => Object.assign(request, update))
        manager.transaction.mockImplementation(async (run) => {
            const before = structuredClone(request)
            try {
                const result = await run(manager)
                committed = true
                return result
            } catch (error) {
                Object.assign(request, before)
                throw error
            }
        })
        handler = new SubmitSkillChangeHandler(
            {
                identity: () => actor,
                scope: () => scope,
                get,
                skills: { manager },
                snapshot,
                artifact: () => ({ uri: `skill-snapshot:${row.id}` }),
                fromArtifact: jest.fn()
            } as never,
            evaluation as never,
            {
                execute: (command: PrepareEvolutionChangeCommand | DispatchEvolutionChangeCommand) => {
                    if (command instanceof PrepareEvolutionChangeCommand)
                        return changes.prepare(command.input, { manager: command.manager, defer: true })
                    return changes.dispatchPrepared(command.input)
                }
            } as never,
            {
                execute: (
                    query: FindEvolutionChangeQuery | ReadEvolutionChangeQuery | ResolveProjectDeliveryWorkQuery
                ) => {
                    if (query instanceof ResolveProjectDeliveryWorkQuery) return authorizeWork(query)
                    if (query instanceof FindEvolutionChangeQuery)
                        return records
                            .list(
                                { ...query.scope, targetId: query.targetId, requestId: query.requestId },
                                query.manager
                            )
                            .then((rows) => rows[0] ?? null)
                    return records.read(query.manager, query.scope, query.changeId)
                }
            } as never,
            delivery as never,
            access as never,
            versions as never
        )
    })

    it('rejects a pipeline Assistant submission before replay lookup or preparing Evolution work', async () => {
        delivery.guard.mockRejectedValue(new Error('wrong delivery phase'))
        await expect(submit()).rejects.toThrow('wrong delivery phase')
        expect(changes.prepare).not.toHaveBeenCalled()
        expect(changes.dispatchPrepared).not.toHaveBeenCalled()
        expect(manager.query).not.toHaveBeenCalled()
    })
    it('commits exact candidate/suite references and feedback linkage before dispatch', async () => {
        const body = input(),
            result = await submit({ ...body, requestIds: [request.id, request.id] })
        expect(get).toHaveBeenCalledWith(skill.id, 'edit')
        expect(access.assertCanEdit).toHaveBeenCalledWith(skill.engineeringProjectId)
        expect(manager.findOne).toHaveBeenCalledWith(ManagedSkill, {
            where: { ...scope, id: skill.id },
            lock: { mode: 'pessimistic_write' }
        })
        expect(evaluation.find).toHaveBeenCalledWith(skill, skill.evaluationSuiteId, manager)
        expect(result.status).toBe('preparing')
        expect(result.candidateInput).toMatchObject({
            snapshotId: skill.draftSnapshotId,
            suiteId: skill.evaluationSuiteId,
            revision: 2,
            requestIds: [request.id],
            changeRequest: 'null'
        })
        expect(request.changeId).toBe(result.changeId)
        expect(changes.dispatchPrepared).toHaveBeenCalledWith({ ...scope, changeId: result.changeId })
        expect(delivery.ensure).toHaveBeenCalledTimes(1)
    })

    it('replays a committed submission after queue failure without duplicating or relinking feedback', async () => {
        const body = input()
        changes.dispatchPrepared.mockRejectedValueOnce(new Error('queue unavailable'))
        await expect(submit(body)).rejects.toThrow('queue unavailable')
        const prior = await changes.prepare.mock.results[0].value
        records.list.mockResolvedValue([prior])
        request.changeId = 'newer-change'
        request.revision++
        expect(await submit(body)).toBe(prior)
        expect(changes.prepare).toHaveBeenCalledTimes(1)
        expect(request.changeId).toBe('newer-change')
        expect(requests.update).toHaveBeenCalledTimes(1)
        expect(delivery.ensure).not.toHaveBeenCalled()
        expect(changes.dispatchPrepared).toHaveBeenCalledTimes(2)
    })

    it('does not enqueue if feedback persistence fails', async () => {
        requests.update.mockRejectedValueOnce(new Error('write failed'))
        await expect(submit()).rejects.toThrow('write failed')
        expect(changes.dispatchPrepared).not.toHaveBeenCalled()
        expect(request.changeId).toBeNull()
    })

    it('rejects stale candidates, untriaged feedback and obsolete pipeline candidates before preparing', async () => {
        skill.revision = 3
        await expect(submit()).rejects.toMatchObject({ response: { code: 'skill_candidate_or_evaluation_not_ready' } })
        skill.revision = 2
        request.triage = null
        await expect(submit()).rejects.toMatchObject({ response: { code: 'skill_request_triage_required' } })
        request.triage = { expectedRevision: 1, kind: 'skill_defect', summary: 'Fix' }
        request.deliveryAttempts = [
            { id: randomUUID(), bindingId: randomUUID(), triage: request.triage, candidate: null, changeId: null }
        ]
        await expect(submit()).rejects.toMatchObject({ response: { code: 'skill_delivery_candidate_required' } })
        expect(changes.prepare).not.toHaveBeenCalled()
    })

    it('rejects active previous changes and mismatched idempotency ownership', async () => {
        request.changeId = `EVO-${randomUUID()}`
        records.read.mockResolvedValue({ status: 'approved' })
        await expect(submit()).rejects.toMatchObject({ response: { code: 'skill_request_already_linked' } })
        request.changeId = null
        const body = input(),
            first = await submit(body)
        records.list.mockResolvedValue([{ ...first, createdBy: randomUUID() }])
        await expect(submit(body)).rejects.toMatchObject({ response: { code: 'skill_submit_request_conflict' } })
    })
    function evaluationWork(): ProjectPipelineOperationContext {
        const attemptId = randomUUID()
        request.deliveryAttempts = [
            {
                id: attemptId,
                bindingId: randomUUID(),
                mode: 'assistant',
                triage: request.triage,
                candidate: {
                    snapshotId: skill.draftSnapshotId!,
                    artifactHash: 'a'.repeat(64),
                    source: skill.source,
                    changeRequest: {
                        provider: 'gitea',
                        repositoryId: skill.source.repositoryId,
                        externalId: '1',
                        displayId: '#1',
                        url: 'https://git.example.test/team/skills/pulls/1'
                    },
                    operationId: randomUUID()
                },
                changeId: null
            }
        ]
        const context: ProjectPipelineOperationContext = {
            context: {},
            actor,
            projectId: skill.engineeringProjectId,
            work: {
                operationId: randomUUID(),
                instanceId: randomUUID(),
                runId: randomUUID(),
                roundId: randomUUID(),
                nodeInstanceId: randomUUID(),
                generation: 1,
                inputDigest: 'a'.repeat(64)
            },
            subjects: [
                {
                    resolverRef: skillPipelineRefs.subject,
                    objectKey: `${skill.id}/${request.id}`,
                    version: `PREP-${attemptId}`,
                    digest: 'a'.repeat(64)
                }
            ],
            inputs: {},
            parameters: {},
            idempotencyKey: randomUUID()
        }
        authorizeWork.mockResolvedValue({ handlerRef: skillPipelineRefs.evaluate, context })
        return context
    }
    it('authorizes platform evaluation work in the same transaction before preparing and linking a change', async () => {
        const work = evaluationWork(),
            body = { ...input(), requestId: work.work.operationId }
        const result = await handler.execute(new SubmitSkillChangeCommand(skill.id, body, work))
        expect(authorizeWork).toHaveBeenCalledWith(new ResolveProjectDeliveryWorkQuery(work, manager as never))
        expect(authorizeWork.mock.invocationCallOrder[0]).toBeLessThan(manager.query.mock.invocationCallOrder[0])
        expect(request.deliveryAttempts[0].changeId).toBe(result.changeId)
        expect(changes.dispatchPrepared).toHaveBeenCalledTimes(1)
    })
    it.each(['phase', 'project', 'feedback', 'request-key', 'attempt', 'snapshot', 'mode', 'cancelled'])(
        'rejects mismatched platform %s work before preparing',
        async (scenario) => {
            const work = evaluationWork(),
                body = { ...input(), requestId: work.work.operationId }
            if (scenario === 'phase')
                authorizeWork.mockResolvedValue({ handlerRef: skillPipelineRefs.author, context: work })
            if (scenario === 'project') work.projectId = randomUUID()
            if (scenario === 'feedback') work.subjects[0].objectKey = `${skill.id}/${randomUUID()}`
            if (scenario === 'request-key') body.requestId = randomUUID()
            if (scenario === 'attempt') request.deliveryAttempts[0].id = randomUUID()
            if (scenario === 'snapshot') request.deliveryAttempts[0].candidate!.snapshotId = randomUUID()
            if (scenario === 'mode') delete request.deliveryAttempts[0].mode
            if (scenario === 'cancelled') authorizeWork.mockRejectedValue(new Error('cancelled work'))
            const result = handler.execute(new SubmitSkillChangeCommand(skill.id, body, work))
            if (scenario === 'cancelled') await expect(result).rejects.toThrow('cancelled work')
            else
                await expect(result).rejects.toMatchObject({
                    response: {
                        code: ['phase', 'project', 'feedback', 'request-key'].includes(scenario)
                            ? 'skill_delivery_phase_mismatch'
                            : 'skill_delivery_work_inactive'
                    }
                })
            expect(changes.prepare).not.toHaveBeenCalled()
            expect(changes.dispatchPrepared).not.toHaveBeenCalled()
        }
    )
    it('recovers a committed platform submission after queue failure but refuses replay from a replaced attempt', async () => {
        const work = evaluationWork(),
            body = { ...input(), requestId: work.work.operationId }
        changes.dispatchPrepared.mockRejectedValueOnce(new Error('queue unavailable'))
        await expect(handler.execute(new SubmitSkillChangeCommand(skill.id, body, work))).rejects.toThrow(
            'queue unavailable'
        )
        const prior = await changes.prepare.mock.results[0].value
        records.list.mockResolvedValue([prior])
        expect(await handler.execute(new SubmitSkillChangeCommand(skill.id, body, work))).toBe(prior)
        expect(changes.prepare).toHaveBeenCalledTimes(1)
        expect(requests.update).toHaveBeenCalledTimes(1)
        expect(changes.dispatchPrepared).toHaveBeenCalledTimes(2)
        request.deliveryAttempts[0].id = randomUUID()
        await expect(handler.execute(new SubmitSkillChangeCommand(skill.id, body, work))).rejects.toMatchObject({
            response: { code: 'skill_delivery_work_inactive' }
        })
        expect(changes.dispatchPrepared).toHaveBeenCalledTimes(2)
    })
})
