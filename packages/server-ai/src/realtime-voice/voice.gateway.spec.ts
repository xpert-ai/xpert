import { Test } from '@nestjs/testing'
import { hasWebSocketUpgradeRoute } from '@xpert-ai/server-core'
import { once } from 'node:events'
import type { Server } from 'node:http'
import { WebSocket } from 'ws'
import { VoiceGateway } from './voice.gateway'
import { VOICE_STREAM_PATH } from './voice.schema'
import { VoiceSessionService } from './voice-session.service'
import { VoiceTaskService } from './voice-task.service'

it('claims the voice ticket path and keeps handshake validation with the voice gateway', async () => {
    const sessions = {
        consume: jest.fn().mockResolvedValue({ originMode: 'web' }),
        end: jest.fn()
    }
    const module = await Test.createTestingModule({
        providers: [
            VoiceGateway,
            { provide: VoiceSessionService, useValue: sessions },
            { provide: VoiceTaskService, useValue: {} }
        ]
    }).compile()
    const app = module.createNestApplication({ logger: false })
    const host: Server = app.getHttpServer()
    try {
        await app.listen(0, '127.0.0.1')
        expect(hasWebSocketUpgradeRoute(host, VOICE_STREAM_PATH)).toBe(true)
        const address = host.address()
        if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
        const url = `ws://127.0.0.1:${address.port}${VOICE_STREAM_PATH}`
        const ticket = 'a'.repeat(64)
        const protocols = ['xpert-voice-v1', `ticket.${ticket}`]
        const [queryError] = await once(new WebSocket(url + '?unexpected', protocols), 'error')
        expect(queryError.message).toMatch(/403/)
        expect(sessions.consume).not.toHaveBeenCalled()
        const [originError] = await once(new WebSocket(url, protocols, { origin: 'null' }), 'error')
        expect(originError.message).toMatch(/403/)
        expect(sessions.consume).toHaveBeenCalledWith(ticket)
        expect(sessions.end).toHaveBeenCalledTimes(1)
    } finally {
        await app.close()
    }
    expect(hasWebSocketUpgradeRoute(host, VOICE_STREAM_PATH)).toBe(false)
})
