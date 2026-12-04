import { EntityManager, IsNull } from 'typeorm'
import type { ProjectPipelineResponsibilities } from '@xpert-ai/contracts'
import { pipelineParticipants, readPipelineResponsibilities } from './pipeline-participants'
import { participantsFixture } from './participants.fixture'
import { Xpert } from '../../../xpert/xpert.entity'

describe('pipeline responsibility projection', () => {
    const manager = Object.create(EntityManager.prototype) as EntityManager
    afterEach(() => jest.restoreAllMocks())
    it('uses explicit bindings rather than lane names and scopes Assistant metadata by tenant and organization', async () => {
        const { context, input, assistantId } = participantsFixture()
        const find = jest
            .spyOn(manager, 'findOne')
            .mockResolvedValue({ id: assistantId, title: 'Writer', version: '1.0.0' })
        const result = await pipelineParticipants(manager, context, input)
        expect(find).toHaveBeenCalledWith(
            Xpert,
            expect.objectContaining({
                where: {
                    id: assistantId,
                    tenantId: context.actor.tenantId,
                    organizationId: context.actor.organizationId
                }
            })
        )
        expect(result.find((item) => item.key === 'writer')).toMatchObject({
            kind: 'assistant',
            state: 'ready',
            nodeKeys: ['author'],
            participants: [{ id: assistantId, name: 'Writer' }]
        })
        expect(result.find((item) => item.key === 'reviewer')).toMatchObject({
            kind: 'human',
            state: 'unrecorded',
            participants: []
        })
        expect(result.find((item) => item.key === 'runner')).toMatchObject({ kind: 'service', source: 'platform' })
    })
    it('does not show a live Assistant as the historical actor', async () => {
        const { context, input } = participantsFixture()
        const find = jest.spyOn(manager, 'findOne')
        const result = await pipelineParticipants(manager, context, { ...input, historical: true })
        expect(find).not.toHaveBeenCalled()
        expect(result.every((item) => item.state === 'unrecorded' && !item.participants.length)).toBe(true)
    })
    it('does not broaden a null organization or mark an unavailable Assistant ready', async () => {
        const { context, input } = participantsFixture()
        const find = jest.spyOn(manager, 'findOne').mockResolvedValue(null)
        const result = await pipelineParticipants(
            manager,
            { ...context, actor: { ...context.actor, organizationId: null } },
            input
        )
        expect(find).toHaveBeenCalledWith(
            Xpert,
            expect.objectContaining({ where: expect.objectContaining({ organizationId: IsNull() }) })
        )
        expect(result.find((item) => item.key === 'writer')).toMatchObject({
            state: 'unknown',
            participants: [{ available: false }]
        })
    })
    it('keeps malformed Assistant selections unknown without issuing an invalid UUID query', async () => {
        const { context, input } = participantsFixture()
        input.binding.executorBindings.writer.selectionKey = '-'.repeat(36)
        const find = jest.spyOn(manager, 'findOne')
        const result = await pipelineParticipants(manager, context, input)
        expect(find).not.toHaveBeenCalled()
        expect(result.find((item) => item.key === 'writer')?.state).toBe('unknown')
    })
    const domain: ProjectPipelineResponsibilities = {
        participants: [
            {
                key: 'review',
                roleKey: 'reviewer',
                kind: 'human',
                source: 'domain',
                state: 'missing',
                nodeKeys: [],
                participants: [],
                issues: ['No eligible reviewer'],
                requiredAt: 'before_node',
                configuration: {
                    revision: '1',
                    scope: 'current_round',
                    mode: 'inherit',
                    selectedIds: [],
                    choices: [
                        { id: '44444444-4444-4444-8444-444444444444', name: 'Eligible reviewer', available: true }
                    ],
                    multiple: false,
                    canEdit: true
                }
            }
        ],
        results: [{ nodeKey: 'test', status: 'negative', label: 'Evaluation failed' }]
    }
    it('merges domain-owned missing-account and business-outcome facts without replacing other roles', async () => {
        const { context, input } = participantsFixture()
        jest.spyOn(manager, 'findOne').mockResolvedValue(null)
        const responsibilities = jest.fn().mockResolvedValue(domain)
        const result = await readPipelineResponsibilities(manager, context, input, { responsibilities })
        expect(responsibilities).toHaveBeenCalledWith(context, input)
        expect(result.participants).toHaveLength(3)
        expect(result.participants.find((item) => item.key === 'review')).toMatchObject(domain.participants[0])
        expect(result.results).toEqual(domain.results)
    })
    it.each([{ canManage: false }, { historical: true }, { closed: true }])(
        'cannot elevate read-only host scope: %s',
        async (restriction) => {
            const { context, input } = participantsFixture()
            jest.spyOn(manager, 'findOne').mockResolvedValue(null)
            const result = await readPipelineResponsibilities(
                manager,
                context,
                { ...input, ...restriction },
                { responsibilities: async () => domain }
            )
            expect(result.participants.find((item) => item.key === 'review')?.configuration?.canEdit).toBe(false)
            expect(result.participants.find((item) => item.key === 'review')?.configuration?.choices).toEqual([])
        }
    )
    it.each(['rejected', 'malformed'])(
        'reports unknown, not missing or ready, when the domain resolver is %s',
        async (mode) => {
            const { context, input } = participantsFixture()
            jest.spyOn(manager, 'findOne').mockResolvedValue(null)
            const responsibilities = jest.fn()
            if (mode === 'rejected') responsibilities.mockRejectedValue(new Error('Internal detail'))
            else responsibilities.mockResolvedValue({ participants: [{ kind: 'guessed' }] })
            const result = await readPipelineResponsibilities(manager, context, input, { responsibilities })
            expect(result.participants.find((item) => item.kind === 'human')).toMatchObject({ state: 'unknown' })
            expect(result.results).toEqual([])
            expect(JSON.stringify(result)).not.toContain('Internal detail')
        }
    )
})
