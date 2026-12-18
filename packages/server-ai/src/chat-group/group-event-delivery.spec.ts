import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { AgentEventBinding } from '../agent-event/agent-event.entity'
import { ChatConversation } from '../chat-conversation/conversation.entity'
import { GroupAccessService } from './group-access.service'
import { audienceKey } from './group-audience'
import { DeliverGroupEvent } from './group-event.command'
import { GroupEventPlanner } from './group-event-planner'
import { DeliverGroupEventHandler } from './group-event.service'
import { GroupMessagesService } from './group-messages.service'
import { GroupOutboxService } from './group-outbox.service'
import { GroupParticipant } from './group.entity'

describe('event delivery through the existing group outbox', () => {
    async function fixture(action: 'consult' | 'observe' | 'ask' = 'consult') {
        const publishedAt = new Date()
        const stamp = publishedAt.toISOString()
        const members = ['owner', 'lead', 'colleague'].map((id, i) =>
            Object.assign(new GroupParticipant(), {
                id,
                subjectId: id,
                kind: i ? 'assistant' : 'user',
                role: i ? 'member' : 'owner',
                runtimeConversationId: 'conversation-' + id,
                runtimeThreadId: 'thread-' + id
            })
        )
        const binding = Object.assign(new AgentEventBinding(), {
            id: 'binding',
            revision: 1,
            xpertId: 'lead',
            workspaceId: 'workspace',
            userId: 'owner',
            state: 'enabled',
            capture: true,
            publishedAt,
            groupTarget: {
                groupId: 'group',
                revision: 1,
                sender: 'lead',
                since: stamp,
                audience: audienceKey(members),
                objective: 'Assess impact',
                candidates: [{ id: 'colleague', assistant: 'colleague', published: stamp }]
            }
        })
        const manager = {
            findBy: async () => members,
            existsBy: async () => true,
            findOne: async () => binding,
            findOneBy: jest.fn().mockResolvedValue({ state: 'processing' }),
            update: jest.fn()
        }
        const publish = jest.fn().mockResolvedValue({ id: 'published' })
        const flush = jest.fn().mockResolvedValue(undefined)
        const plan = jest.fn().mockResolvedValue({
            action,
            recipient: action === 'consult' ? 'colleague' : undefined,
            receipt: 'receipt',
            at: stamp,
            reason: 'review',
            question: 'What changed?'
        })
        const module = await Test.createTestingModule({
            providers: [
                DeliverGroupEventHandler,
                {
                    provide: DataSource,
                    useValue: {
                        manager: { ...manager, existsBy: async (entity: unknown) => entity === ChatConversation },
                        transaction: (work: (tx: typeof manager) => Promise<unknown>) => work(manager)
                    }
                },
                { provide: GroupEventPlanner, useValue: { plan } },
                { provide: GroupMessagesService, useValue: { publish } },
                { provide: GroupOutboxService, useValue: { flush } },
                {
                    provide: GroupAccessService,
                    useValue: {
                        authorize: async () => ({ group: { id: 'group', xpertId: 'lead' }, actor: members[0] }),
                        user: async () => true,
                        assistant: async () => ({ workspaceId: 'workspace', publishAt: publishedAt })
                    }
                }
            ]
        }).compile()
        const command = new DeliverGroupEvent(
            binding,
            {
                receiptId: 'receipt',
                partition: 'partition',
                owner: 'lease',
                fence: '1',
                event: {
                    sourceEventId: 'event',
                    type: 'test.fact',
                    schemaVersion: 1,
                    occurredAt: stamp,
                    bindingRevision: 1,
                    subject: { kind: 'case', key: 'subject' },
                    fact: { key: 'event', revision: '1', sha256: 'a'.repeat(64) }
                }
            },
            { title: 'Event' },
            new AbortController().signal
        )
        return { publish, flush, plan, manager, execute: () => module.get(DeliverGroupEventHandler).execute(command) }
    }

    it('refuses to disclose an event to the planner if its current receipt is no longer eligible', async () => {
        const f = await fixture()
        f.manager.findOneBy.mockResolvedValueOnce(null)
        await expect(f.execute()).rejects.toMatchObject({ status: 403 })
        expect(f.plan).not.toHaveBeenCalled()
        expect(f.publish).not.toHaveBeenCalled()
    })

    it('revalidates after planning and refuses a withdrawn grant before saving a decision', async () => {
        const f = await fixture()
        f.manager.findOneBy.mockResolvedValueOnce({ state: 'processing' }).mockResolvedValueOnce(null)
        await expect(f.execute()).rejects.toMatchObject({ status: 403 })
        expect(f.plan).toHaveBeenCalledTimes(1)
        expect(f.manager.update).not.toHaveBeenCalled()
        expect(f.publish).not.toHaveBeenCalled()
    })

    it('flushes only after a successful publication, with no second model call', async () => {
        const f = await fixture()
        await f.execute()
        expect(f.flush).toHaveBeenCalledWith('group')
        expect(f.publish.mock.invocationCallOrder[0]).toBeLessThan(f.flush.mock.invocationCallOrder[0])
        expect(f.plan).toHaveBeenCalledTimes(1)
    })

    it.each(['observe', 'ask'] as const)('does not dispatch an Assistant for %s', async (action) => {
        const f = await fixture(action)
        await f.execute()
        expect(f.flush).not.toHaveBeenCalled()
        expect(f.publish).toHaveBeenCalledTimes(action === 'ask' ? 1 : 0)
    })

    it('does not flush an uncommitted request', async () => {
        const f = await fixture()
        f.publish.mockRejectedValueOnce(new Error('commit failed'))
        await expect(f.execute()).rejects.toThrow('commit failed')
        expect(f.flush).not.toHaveBeenCalled()
    })

    it('keeps the committed receipt for recovery without replaying the request', async () => {
        const f = await fixture()
        f.flush.mockRejectedValueOnce(new Error('transport unavailable'))
        await expect(f.execute()).resolves.toBeUndefined()
        expect(f.publish).toHaveBeenCalledTimes(1)
    })
})
