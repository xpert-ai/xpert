import { QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { AgentEventBinding } from '../agent-event/agent-event.entity'
import { PublishedXpertAccessService } from '../xpert/published-access/index'
import { GroupParticipant } from './group.entity'
import { GroupEventPlanner, parsePlan } from './group-event-planner'
import { InvalidGroupDecision } from './group-event.command'

describe('domain-neutral event decisions', () => {
    const team = ['warehouse', 'returns'].map((id) =>
        Object.assign(new GroupParticipant(), { id, subjectId: id, name: id })
    )
    const at = new Date()
    const binding = Object.assign(new AgentEventBinding(), {
        xpertId: 'owner',
        publishedAt: at,
        workspaceId: 'w',
        groupTarget: { objective: 'Check quality' }
    })
    const run = async (...answers: string[]) => {
        const invoke = jest.fn(async () => ({ content: answers.shift() }))
        const module = await Test.createTestingModule({
            providers: [
                GroupEventPlanner,
                {
                    provide: PublishedXpertAccessService,
                    useValue: {
                        getAccessiblePublishedXpert: async () => ({ agent: {}, publishAt: at, workspaceId: 'w' })
                    }
                },
                { provide: QueryBus, useValue: { execute: async () => ({ invoke }) } }
            ]
        }).compile()
        return {
            invoke,
            decide: () =>
                module
                    .get(GroupEventPlanner)
                    .plan(binding, { title: 'Shipment' }, team, 'r', new AbortController().signal)
        }
    }
    it('may decide to involve either an eligible colleague, a human, or nobody', () => {
        for (const member of [1, '2']) {
            expect(
                parsePlan(JSON.stringify({ action: 'consult', member, reason: 'why', question: 'what?' }), team, 'r')
                    .recipient
            ).toBe(team[Number(member) - 1].id)
        }
        expect(parsePlan('{"action":"ask","reason":"change","question":"which?"}', team, 'r').recipient).toBeUndefined()
        expect(parsePlan('{"action":"observe","reason":"regular"}', team, 'r').question).toBeUndefined()
    })
    it('does not guess another destination on a forged member index', () => {
        expect(() =>
            parsePlan('{"action":"consult","member":3,"reason":"why","question":"what?"}', team, 'r')
        ).toThrow()
    })
    it('provides constrained corrective feedback before a publish, without copying raw responses', async () => {
        const { invoke, decide } = await run(
            '{"action":"observe","private-data":"secret","reason":"test"}',
            '{"action":"observe","reason":"routine"}'
        )
        await expect(decide()).resolves.toMatchObject({ action: 'observe', reason: 'routine' })
        expect(invoke).toHaveBeenCalledTimes(2)
        expect(JSON.stringify(invoke.mock.calls)).toContain('output.unrecognized_keys')
        expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/private-data|secret/)
        expect(JSON.stringify(invoke.mock.calls)).not.toMatch(/[一-龥]/)
    })
    it('rejects repeated malformed answers without an automatic posting fallback', async () => {
        const { invoke, decide } = await run('not JSON', '{"action":"observe","reason":"https://example.org"}')
        await expect(decide()).rejects.toBeInstanceOf(InvalidGroupDecision)
        expect(invoke).toHaveBeenCalledTimes(2)
    })
})
