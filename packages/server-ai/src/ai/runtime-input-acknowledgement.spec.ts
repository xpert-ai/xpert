import { firstValueFrom, of, toArray } from 'rxjs'
import { runtimeStream, runtimeStreamPayload } from './runtime-presentation'

describe('restricted runtime input acknowledgement', () => {
    const receipt = {
        id: 'persisted-message',
        clientMessageId: 'client-message',
        createdAt: '2026-12-11T10:00:00Z',
        updatedAt: '2026-12-11T10:00:01Z'
    }
    const start = {
        type: 'event',
        event: 'on_conversation_start',
        data: {
            id: 'conversation',
            userMessage: {
                ...receipt,
                content: 'private input',
                messageEnvelope: { source: { type: 'runtime', bindingId: 'private-binding' } },
                environment: { secret: 'private-value' }
            },
            messages: [{ content: 'private history' }],
            environment: { secret: 'private-value' }
        }
    }
    it('retains only the identity receipt required to reconcile an optimistic input', () => {
        expect(runtimeStreamPayload(start)).toEqual({
            type: 'event',
            event: 'on_conversation_start',
            data: { id: 'conversation', userMessage: receipt }
        })
    })
    it.each([undefined, null, {}, { id: 'persisted-message' }, { ...receipt, clientMessageId: 42 }])(
        'retains the conversation event without an invalid or absent receipt: %j',
        (userMessage) => {
            expect(runtimeStreamPayload({ ...start, data: { ...start.data, userMessage } })).toEqual({
                type: 'event',
                event: 'on_conversation_start',
                data: { id: 'conversation' }
            })
        }
    )
    it('does not expose nested user data on other lifecycle events', () => {
        expect(runtimeStreamPayload({ ...start, event: 'on_conversation_end' })).toEqual({
            type: 'event',
            event: 'on_conversation_end',
            data: { id: 'conversation' }
        })
    })
    it('preserves the minimal receipt through live and replayed SSE serialization', async () => {
        const events = await firstValueFrom(
            runtimeStream(of({ data: start }, { data: JSON.stringify(start) }), true).pipe(toArray())
        )
        expect(events).toEqual([
            {
                data: {
                    type: 'event',
                    event: 'on_conversation_start',
                    data: { id: 'conversation', userMessage: receipt }
                }
            },
            {
                data: {
                    type: 'event',
                    event: 'on_conversation_start',
                    data: { id: 'conversation', userMessage: receipt }
                }
            }
        ])
    })
})
