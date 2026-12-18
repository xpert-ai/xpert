import { AgentEventBinding } from './agent-event.entity'
import { sourceContext } from './agent-event-sources'
import { continueGroupDelivery } from './group-continuation'

function fixture() {
    const since = '2026-11-11T00:00:00Z'
    const binding = Object.assign(new AgentEventBinding(), {
        capture: true,
        revision: 2,
        groupTarget: {
            groupId: 'room',
            sender: 'lead',
            audience: 'staff',
            candidates: [],
            objective: 'Assess',
            revision: 2,
            since
        }
    })
    const decision = { status: 'handled' as const, operationKey: 'result', resultRef: { kind: 'case', key: 'r' } }
    const claim = {
        receiptId: 'receipt',
        partition: 'p',
        owner: 'worker',
        fence: '1',
        event: {
            sourceEventId: 's',
            bindingRevision: 2,
            occurredAt: since,
            type: 'case.change',
            schemaVersion: 1,
            subject: { kind: 'case', key: 'k' },
            fact: { key: 'k', revision: '1', sha256: 'a'.repeat(64) }
        }
    }
    const source = {
        key: 'test',
        protocolVersion: 1 as const,
        eventTypes: [],
        configure: jest.fn(),
        handle: jest.fn(),
        drain: jest.fn(),
        describe: jest.fn().mockResolvedValue({ title: 'Summary' })
    }
    const store = { checkpoint: jest.fn().mockResolvedValue(true) }
    const commands = { execute: jest.fn() }
    const context = sourceContext(binding, new AbortController().signal)
    return { binding, claim, decision, source, context, store, commands }
}
describe('group continuation on an active receipt', () => {
    it('does not plan without a valid lease', async () => {
        const f = fixture()
        f.store.checkpoint.mockResolvedValue(false)
        await expect(continueGroupDelivery(f)).rejects.toThrow('group_lease_expired')
        expect(f.source.describe).not.toHaveBeenCalled()
        expect(f.commands.execute).not.toHaveBeenCalled()
    })
    it('ignores a source-only decision and refuses to resume a checkpoint with a stale route', async () => {
        const f = fixture()
        f.binding.groupTarget.revision--
        await continueGroupDelivery(f)
        await expect(
            continueGroupDelivery({ ...f, claim: { ...f.claim, handledDecision: f.decision } })
        ).rejects.toThrow('group_target_unavailable')
        expect(f.commands.execute).not.toHaveBeenCalled()
        expect(f.store.checkpoint).not.toHaveBeenCalled()
    })
    it('does not publish events that predate the authorized audience', async () => {
        const f = fixture()
        f.claim.event.occurredAt = '2026-11-10T00:00:00Z'
        await expect(continueGroupDelivery(f)).rejects.toThrow('group_target_unavailable')
        expect(f.commands.execute).not.toHaveBeenCalled()
    })
})
