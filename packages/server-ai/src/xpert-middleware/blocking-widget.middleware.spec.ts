import { pendingWidgetId } from '../chat-message/widgets/inline-widget-wait'
import { widgetState } from './blocking-widget.middleware'
import type { TMessageContentWidget } from '@xpert-ai/contracts'

function card(name: string, serverActions: string[] = [], agentActions: string[] = []): TMessageContentWidget {
    return {
        id: 'one',
        type: 'component',
        data: { category: 'Dashboard', type: 'Widget', widgets: [{ name, serverActions, agentActions }] }
    }
}
describe('blocking widget lifecycle', () => {
    it('requires an actionable server card from the bound provider', () => {
        expect(widgetState(card('page', ['other.cancel']), 'picker')).toBeNull()
        expect(widgetState(card('page', ['picker.cancel'], ['write']), 'picker')).toBeNull()
        expect(widgetState(card('page', ['picker.cancel', 'picker.next']), 'picker')).toEqual('pending')
    })
    it('only uses a terminal server receipt and never a label on a live form', () => {
        expect(widgetState(card('submitted', ['picker.cancel']), 'picker')).toEqual('pending')
        expect(widgetState(card('submitted'), 'picker')).toEqual('submitted')
        expect(widgetState(card('cancelled'), 'picker')).toEqual('cancelled')
        expect(widgetState(card('unknown'), 'picker')).toBeNull()
        expect(widgetState(undefined, 'picker')).toBeNull()
    })
})

describe('suspension signals', () => {
    it('recognizes only an unexecuted tool with a bounded server reference', () => {
        const offer = { ok: true, status: 'awaiting_selection', executed: false, widgetId: 'card' }
        expect(pendingWidgetId(offer)).toBe('card')
        expect(pendingWidgetId(JSON.stringify(offer))).toBe('card')
        for (const other of [
            'awaiting_selection',
            '{',
            null,
            { ...offer, executed: true },
            { ...offer, ok: false },
            { ...offer, widgetId: '' },
            { ...offer, widgetId: 'x'.repeat(129) },
            { ...offer, status: 'submitted' }
        ])
            expect(pendingWidgetId(other)).toBeUndefined()
    })
})
