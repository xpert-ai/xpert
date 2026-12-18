import { randomUUID } from 'node:crypto'
import type { DataSource, EntityManager } from 'typeorm'
import { ChatMessage } from '../../chat-message/chat-message.entity'
import type { ChatConversation } from '../../chat-conversation/conversation.entity'
import type { GroupMessagesService } from '../group-messages.service'
import { GroupParticipant, GroupMessageRecipient } from '../group.entity'
import { groupDenied } from '../group.errors'

type Fixture = {
    db: DataSource
    messages: GroupMessagesService
    group: ChatConversation
    a: GroupParticipant
    b: GroupParticipant
    c: GroupParticipant
    e: GroupParticipant
}

export function groupPublicationCases(fixture: () => Fixture) {
    const scenario = () => {
        const { db, messages, group, a, b, c, e } = fixture()
        const id = randomUUID()
        const check = jest.fn(async (_tx: EntityManager) => {})
        const request = {
            intent: 'request' as const,
            recipientIds: [e.id],
            clientMessageId: id,
            text: 'Check evidence'
        }
        const ask = { ...request, intent: 'message' as const, recipientIds: [] }
        const event = { kind: 'event' as const, owner: a.subjectId, check }
        const review = { kind: 'review' as const, check }
        const eventId = 'event:' + randomUUID() + ':1:' + randomUUID()
        const reviewId = 'review:' + id
        const origin = randomUUID()
        const publish = (
            sender: GroupParticipant,
            key: string,
            grant?: typeof event | typeof review,
            input: typeof request | typeof ask = request
        ) =>
            messages.publish(
                group,
                sender,
                input,
                undefined,
                key,
                false,
                grant?.kind === 'review' ? origin : undefined,
                undefined,
                undefined,
                grant
            )
        const counts = async () => ({
            messages: await db.getRepository(ChatMessage).countBy({ conversationId: group.id }),
            receipts: await db.getRepository(GroupMessageRecipient).countBy({ groupId: group.id })
        })
        return { db, a, b, c, e, check, request, ask, event, review, eventId, reviewId, publish, counts }
    }
    describe('event and review publication under the group lock', () => {
        it.each(['event', 'review'])('persists one %s request under concurrent identical deliveries', async (kind) => {
            const f = scenario()
            const send = () =>
                kind === 'event' ? f.publish(f.c, f.eventId, f.event) : f.publish(f.a, f.reviewId, f.review)
            const [first, second] = await Promise.all([send(), send()])
            expect(first.id).toBe(second.id)
            expect(first.communication).toMatchObject({
                rootUserId: f.a.subjectId,
                senderId: kind === 'event' ? f.c.id : f.a.id,
                recipientIds: [f.e.id]
            })
            expect(f.check).toHaveBeenCalledTimes(2)
            expect(await f.counts()).toEqual({ messages: 1, receipts: 1 })
            expect(await f.db.getRepository(GroupMessageRecipient).findOneBy({ messageId: first.id })).toMatchObject({
                participantId: f.e.id,
                wake: true,
                status: 'pending'
            })
            f.check.mockRejectedValueOnce(groupDenied())
            await expect(send()).rejects.toMatchObject({ status: 403 })
            expect(await f.counts()).toEqual({ messages: 1, receipts: 1 })
        })
        it('lets an Assistant ask the group without scheduling another Assistant', async () => {
            const f = scenario()
            await f.publish(f.c, f.eventId, f.event, f.ask)
            expect(await f.counts()).toEqual({ messages: 1, receipts: 0 })
        })
        it('rejects reserved keys, the wrong author, extra targets and misrouted requests before persistence', async () => {
            const f = scenario()
            const deny = (task: Promise<unknown>) => expect(task).rejects.toMatchObject({ status: 403 })
            await deny(f.publish(f.c, f.eventId))
            await deny(f.publish(f.a, f.reviewId))
            await deny(f.publish(f.a, f.eventId, f.event))
            await deny(f.publish(f.c, f.reviewId, f.review))
            await deny(f.publish(f.c, f.reviewId, f.event))
            await deny(f.publish(f.a, f.reviewId, f.review, f.ask))
            await deny(f.publish(f.c, f.eventId, f.event, { ...f.request, recipientIds: [f.e.id, f.a.id] }))
            await deny(f.publish(f.a, f.reviewId, f.review, { ...f.request, recipientIds: [f.b.id] }))
            expect(await f.counts()).toEqual({ messages: 0, receipts: 0 })
        })
        it('rejects a revoked subscription or a membership change inside the transaction', async () => {
            const f = scenario()
            f.check.mockRejectedValueOnce(groupDenied())
            await expect(f.publish(f.c, f.eventId, f.event)).rejects.toMatchObject({ status: 403 })
            await f.db.getRepository(GroupParticipant).update(f.e.id, { active: false })
            await expect(f.publish(f.a, f.reviewId, f.review)).rejects.toMatchObject({ status: 403 })
            expect(await f.counts()).toEqual({ messages: 0, receipts: 0 })
        })
    })
}
