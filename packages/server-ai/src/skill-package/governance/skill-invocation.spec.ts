import type { SkillEngineeringApi } from '@xpert-ai/plugin-sdk'
import { currentSkillInvocation, scopedSkillEngineeringApi } from './skill-invocation'
const unused = (): never => {
    throw new Error('Unused operation')
}
const skeleton: SkillEngineeringApi = {
    catalog: unused,
    get: unused,
    readFile: unused,
    requests: unused,
    triage: unused,
    author: unused,
    submit: unused,
    startDelivery: unused,
    mine: unused,
    recentReads: unused,
    feedback: unused,
    choose: unused,
    verificationExecutions: unused,
    verify: unused
}

describe('host-bound skill invocation', () => {
    it('isolates concurrent conversations and restores the outer scope after each call', async () => {
        const seen: string[] = []
        const api: SkillEngineeringApi = {
            ...skeleton,
            triage: async () => {
                const before = currentSkillInvocation()?.conversationId
                await Promise.resolve()
                expect(currentSkillInvocation()?.conversationId).toBe(before)
                seen.push(before!)
                throw new Error('probe')
            }
        }
        const first = scopedSkillEngineeringApi(api, () => ({ conversationId: 'first' }))
        const second = scopedSkillEngineeringApi(api, () => ({ conversationId: 'second' }))
        await Promise.allSettled([
            first.triage('feedback', { expectedRevision: 1, kind: 'data', summary: 'data' }),
            second.triage('feedback', { expectedRevision: 1, kind: 'data', summary: 'data' })
        ])
        expect(seen.sort()).toEqual(['first', 'second'])
        expect(currentSkillInvocation()).toBeUndefined()
    })
    it('captures the host scope, rather than identifiers in tool input, for all pipeline mutations', async () => {
        const check = async (): Promise<never> => {
            expect(currentSkillInvocation()).toEqual({ conversationId: 'host-conversation', xpertId: 'host-assistant' })
            throw new Error('probe')
        }
        const api = scopedSkillEngineeringApi(
            { ...skeleton, triage: check, author: check, submit: check, startDelivery: check },
            () => ({ conversationId: 'host-conversation', xpertId: 'host-assistant' })
        )
        await expect(
            api.startDelivery({ skillId: 'skill', bindingId: 'binding', improvementRequestId: 'feedback' })
        ).rejects.toThrow('probe')
        await expect(
            api.triage('feedback', { expectedRevision: 1, kind: 'data', summary: 'model text' })
        ).rejects.toThrow('probe')
        await expect(
            api.author('skill', {
                requestId: 'op',
                expectedRevision: 1,
                files: [{ path: 'SKILL.md', content: 'text' }]
            })
        ).rejects.toThrow('probe')
        await expect(api.submit('skill', { requestId: 'op', expectedRevision: 1, requestIds: [] })).rejects.toThrow(
            'probe'
        )
        expect(currentSkillInvocation()).toBeUndefined()
    })
})
