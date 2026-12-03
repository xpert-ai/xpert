import { randomUUID } from 'node:crypto'
import type { SkillDeliveryAttempt, SkillDeliveryStart } from '@xpert-ai/contracts'
import { skillPipelineRefs } from '@xpert-ai/contracts'
import { ResolveProjectDeliveryBindingQuery } from '../../../../xpert-project/queries/index'
import { ReadEvolutionChangeQuery } from '../../../../agent-evolution/queries/index'
import { EnsureProjectDeliveryCommand } from '../../../../xpert-project/commands/index'
import { SkillImprovementRequest } from '../../skill-governance.entities'
import { StartSkillDeliveryCommand } from '../index'
import { StartSkillDeliveryHandler } from './start-skill-delivery.handler'

describe('governed skill delivery start', () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const scope = { tenantId: actor.tenantId, organizationId: actor.organizationId }
    const skill = { id: randomUUID(), engineeringProjectId: randomUUID(), name: 'Units' }
    const bindingId = randomUUID(),
        context = { actor, projectId: skill.engineeringProjectId }
    const guard = jest.fn(),
        get = jest.fn(),
        select = jest.fn(),
        readChange = jest.fn()
    const commands = { execute: jest.fn() },
        pipeline = { resolve: jest.fn() }
    const manager = { transaction: jest.fn(), findOne: jest.fn(), update: jest.fn() }
    let handler: StartSkillDeliveryHandler, request: SkillImprovementRequest, committed: boolean
    const input = (): SkillDeliveryStart => ({ skillId: skill.id, improvementRequestId: request.id, bindingId })
    const start = (body = input()) => handler.execute(new StartSkillDeliveryCommand(body))
    const attempt = (changeId: string | null = null): SkillDeliveryAttempt => ({
        id: randomUUID(),
        bindingId,
        mode: 'assistant',
        triage: null,
        candidate: null,
        changeId
    })
    beforeEach(() => {
        jest.resetAllMocks()
        committed = false
        request = Object.assign(new SkillImprovementRequest(), {
            ...scope,
            id: randomUUID(),
            skillId: skill.id,
            revision: 3,
            changeId: null,
            triage: null,
            verification: null,
            deliveryAttempts: []
        })
        get.mockResolvedValue(skill)
        select.mockResolvedValue({ id: bindingId, templateRef: skillPipelineRefs.assistantTemplate })
        readChange.mockResolvedValue({ status: 'test_failed' })
        manager.findOne.mockResolvedValue(request)
        manager.update.mockImplementation(async (_entity, _where, patch) => Object.assign(request, patch))
        manager.transaction.mockImplementation(async (work) => {
            committed = false
            const before = structuredClone(request)
            try {
                const result = await work(manager)
                committed = true
                return result
            } catch (error) {
                Object.assign(request, before)
                throw error
            }
        })
        commands.execute.mockImplementation(async (command) => {
            expect(committed).toBe(true)
            expect(command).toBeInstanceOf(EnsureProjectDeliveryCommand)
            return { instanceId: 'instance', runId: 'run', roundId: 'round', revision: 2 }
        })
        handler = new StartSkillDeliveryHandler(
            { get, identity: () => actor, scope: () => scope, skills: { manager } } as never,
            { guard } as never,
            pipeline as never,
            commands as never,
            {
                execute: (query: ResolveProjectDeliveryBindingQuery | ReadEvolutionChangeQuery) =>
                    query instanceof ResolveProjectDeliveryBindingQuery ? select(query) : readChange(query)
            } as never
        )
    })
    it('creates a preparation subject before triage or PR and ensures delivery only after commit', async () => {
        const body = input(),
            result = await start(body)
        expect(result).toEqual({ instanceId: 'instance', runId: 'run', roundId: 'round', revision: 2 })
        expect(get).toHaveBeenCalledWith(skill.id, 'edit')
        expect(guard).toHaveBeenCalledWith(manager, context, 'start', skill.id, [request.id])
        expect(select).toHaveBeenCalledWith(
            new ResolveProjectDeliveryBindingQuery(
                context,
                skillPipelineRefs.subject,
                bindingId,
                skillPipelineRefs.assistantTemplate,
                manager as never
            )
        )
        expect(select.mock.invocationCallOrder[0]).toBeLessThan(manager.findOne.mock.invocationCallOrder[0])
        expect(manager.findOne).toHaveBeenCalledWith(SkillImprovementRequest, {
            where: { ...scope, id: request.id, skillId: skill.id },
            lock: { mode: 'pessimistic_write' }
        })
        expect(request.deliveryAttempts).toEqual([
            expect.objectContaining({ bindingId, mode: 'assistant', triage: null, candidate: null, changeId: null })
        ])
        expect(request.revision).toBe(4)
        expect(pipeline.resolve).toHaveBeenCalledWith(context, `${skill.id}/${request.id}`)
        expect(commands.execute.mock.calls[0][0].input).toMatchObject({
            bindingId,
            objectKey: `${skill.id}/${request.id}`,
            triggerKey: `${skill.id}/${request.id}`
        })
    })
    it('recovers the same attempt after orchestration failure without incrementing feedback again', async () => {
        commands.execute.mockRejectedValueOnce(new Error('dispatcher unavailable'))
        await expect(start()).rejects.toThrow('dispatcher unavailable')
        const original = structuredClone(request.deliveryAttempts)
        await start()
        expect(request.deliveryAttempts).toEqual(original)
        expect(manager.update).toHaveBeenCalledTimes(1)
        expect(request.revision).toBe(4)
    })
    it('replays the current explicit attempt ID without opening another round', async () => {
        const body = { ...input(), attemptRequestId: randomUUID() }
        await start(body)
        await start(body)
        expect(manager.update).toHaveBeenCalledTimes(1)
        expect(request.deliveryAttempts[0].id).toBe(body.attemptRequestId)
    })
    it.each(['rejected', 'test_failed', 'failed', 'stale'])(
        'preserves %s history when explicitly starting rework',
        async (status) => {
            const previous = attempt(`EVO-${randomUUID()}`)
            previous.triage = { expectedRevision: 2, kind: 'skill_defect', summary: 'Earlier diagnosis' }
            previous.triageOperationId = randomUUID()
            request.deliveryAttempts = [previous]
            request.changeId = previous.changeId
            readChange.mockResolvedValue({ status })
            const body = { ...input(), attemptRequestId: randomUUID() }
            await start(body)
            expect(request.deliveryAttempts).toEqual([
                previous,
                {
                    id: body.attemptRequestId,
                    bindingId,
                    mode: 'assistant',
                    triage: null,
                    candidate: null,
                    changeId: null
                }
            ])
            expect(request.changeId).toBe(previous.changeId)
            expect(readChange).toHaveBeenCalledWith(
                new ReadEvolutionChangeQuery(scope, previous.changeId!, manager as never)
            )
            await start(body)
            expect(manager.update).toHaveBeenCalledTimes(1)
        }
    )
    it('requires a still-failing verdict for the same published change before rework', async () => {
        const previous = attempt(`EVO-${randomUUID()}`)
        request.deliveryAttempts = [previous]
        request.changeId = previous.changeId
        readChange.mockResolvedValue({ status: 'published' })
        const body = { ...input(), attemptRequestId: randomUUID() }
        await expect(start(body)).rejects.toMatchObject({ response: { code: 'skill_request_already_linked' } })
        request.verification = { verdict: 'still_failing', summary: 'Still wrong' }
        await start(body)
        expect(request.deliveryAttempts).toHaveLength(2)
    })
    it('rejects an obsolete attempt ID and does not launch the newer subject on its behalf', async () => {
        const previous = attempt(`EVO-${randomUUID()}`)
        request.deliveryAttempts = [previous, attempt()]
        await expect(start({ ...input(), attemptRequestId: previous.id })).rejects.toMatchObject({
            response: { code: 'skill_delivery_work_inactive' }
        })
        expect(commands.execute).not.toHaveBeenCalled()
        expect(manager.update).not.toHaveBeenCalled()
    })
    it('rejects a different binding even when reusing the current attempt ID', async () => {
        const current = attempt()
        request.deliveryAttempts = [current]
        await expect(
            start({ ...input(), bindingId: randomUUID(), attemptRequestId: current.id })
        ).rejects.toMatchObject({ response: { code: 'skill_delivery_work_inactive' } })
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it.each([null, 'preparing', 'approved'])('cannot replace unfinished work (%s)', async (status) => {
        const current = attempt(status ? `EVO-${randomUUID()}` : null)
        request.deliveryAttempts = [current]
        readChange.mockResolvedValue({ status })
        await expect(start({ ...input(), attemptRequestId: randomUUID() })).rejects.toThrow()
        expect(manager.update).not.toHaveBeenCalled()
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('checks a supplied change reference before mutating preparation', async () => {
        await expect(start({ ...input(), changeId: `EVO-${randomUUID()}` })).rejects.toMatchObject({
            response: { code: 'skill_pipeline_subject_changed' }
        })
        expect(manager.update).not.toHaveBeenCalled()
        expect(pipeline.resolve).not.toHaveBeenCalled()
    })
    it('rejects feedback outside this skill and organization', async () => {
        manager.findOne.mockResolvedValue(null)
        await expect(start()).rejects.toMatchObject({ response: { code: 'skill_request_not_found' } })
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('rejects pipeline Assistant restarts before any binding or feedback mutation', async () => {
        guard.mockRejectedValue(new Error('wrong phase'))
        await expect(start()).rejects.toThrow('wrong phase')
        expect(select).not.toHaveBeenCalled()
        expect(manager.findOne).not.toHaveBeenCalled()
    })
    it('does not prepare or launch when live project edit access is revoked', async () => {
        get.mockRejectedValue(new Error('forbidden'))
        await expect(start()).rejects.toThrow('forbidden')
        expect(manager.transaction).not.toHaveBeenCalled()
    })
    it('preserves legacy delivery subjects and rejects incompatible Assistant conversion', async () => {
        request.changeId = `EVO-${randomUUID()}`
        select.mockResolvedValue({ id: bindingId, templateRef: 'legacy@1' })
        await start()
        expect(manager.update).not.toHaveBeenCalled()
        select.mockResolvedValue({ id: bindingId, templateRef: skillPipelineRefs.assistantTemplate })
        await expect(start()).rejects.toMatchObject({ response: { code: 'skill_delivery_existing_round' } })
    })
})
