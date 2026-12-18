import { ruleSchema } from './rules.schema'

const base = {
    name: 'Order notice',
    description: 'Notify when an order needs review.',
    notice: 'Please review the order.',
    triggers: [{ kind: 'user', id: '65f4c0a1-9b92-4c5b-97aa-3f6e8a6a1d2f' }],
    recipients: [
        {
            target: { kind: 'user', id: '65f4c0a1-9b92-4c5b-97aa-3f6e8a6a1d2f' },
            channels: null
        }
    ],
    content: 'notice' as const,
    maxRecipients: 10,
    perHour: 5
}

describe('Agent Outbox rule schema', () => {
    it('reads first-phase allowProjects rules as their equivalent scope', () => {
        expect(ruleSchema.parse({ ...base, allowProjects: false })).toMatchObject({ scope: 'organization' })
        expect(ruleSchema.parse({ ...base, allowProjects: true })).toMatchObject({ scope: 'both' })
    })

    it('requires project selectors to use the project scope', () => {
        expect(
            ruleSchema.safeParse({
                ...base,
                scope: 'organization',
                recipients: [{ target: { kind: 'project_members' }, channels: null }]
            }).success
        ).toBe(false)
        expect(
            ruleSchema.safeParse({
                ...base,
                scope: 'project',
                triggers: [{ kind: 'project_role', role: 'manager' }]
            }).success
        ).toBe(true)
    })
})
