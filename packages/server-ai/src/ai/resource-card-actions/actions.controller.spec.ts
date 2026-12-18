import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ApiKeyOrClientSecretAuthGuard } from '@xpert-ai/server-core'
import type { ResourceCardActionRequest } from '@xpert-ai/contracts'
import { result } from './action-result'
import { ResourceCardActionGateway } from './action-gateway.service'
import { ResourceCardActionsController } from './actions.controller'

describe('ResourceCard action HTTP protocol', () => {
    let app: INestApplication
    let base: string
    const input: ResourceCardActionRequest = {
        protocolVersion: 1,
        actionId: 'inventory:resource-card.refresh',
        input: {},
        cardId: 'stock-card',
        messageId: randomUUID(),
        conversationId: randomUUID(),
        requestId: randomUUID(),
        idempotencyKey: randomUUID()
    }
    const submit = jest.fn(async (request: ResourceCardActionRequest) => result(request, 'success'))
    const post = (body: unknown, path = '/api/ai/resource-cards/actions') =>
        fetch(base + path, {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' }
        })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ResourceCardActionsController],
            providers: [{ provide: ResourceCardActionGateway, useValue: { submit } }]
        })
            .overrideGuard(ApiKeyOrClientSecretAuthGuard)
            .useValue({ canActivate: () => true })
            .compile()
        app = module.createNestApplication({ logger: false })
        app.setGlobalPrefix('api/ai')
        await app.listen(0, '127.0.0.1')
        base = await app.getUrl()
    })
    afterAll(async () => {
        await app?.close()
    })
    it('posts a single validated receipt to the dedicated endpoint', async () => {
        const response = await post(input)
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual(result(input, 'success'))
        expect(submit).toHaveBeenCalledWith(input)
    })
    it('disallows unscoped actions, forged identity and unsolicited fields at the boundary', async () => {
        submit.mockClear()
        for (const fields of [
            { protocolVersion: 2 },
            { conversationId: null },
            { conversationId: undefined },
            { principal: {} },
            { resource: {} },
            { selectionId: 'raw' }
        ]) {
            const response = await post({ ...input, ...fields })
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ outcome: 'invalid', retryable: false })
        }
        expect(submit).not.toHaveBeenCalled()
    })
})
