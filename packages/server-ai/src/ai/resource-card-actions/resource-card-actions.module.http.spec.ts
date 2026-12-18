import { Module } from '@nestjs/common'
import type { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { RouterModule } from '@nestjs/core'
import { ApiKeyOrClientSecretAuthGuard } from '@xpert-ai/server-core'
import { ResourceCardActionGateway } from './action-gateway.service'
import { ResourceCardActionsController } from './actions.controller'
import { AI_ROUTE_PATH } from '../ai-route'

const request = {
    protocolVersion: 1 as const,
    actionId: '@test/resource:resource-card.quote',
    cardId: 'card-1',
    messageId: 'message-1',
    conversationId: 'conversation-1',
    requestId: 'request-1',
    idempotencyKey: 'idempotency-1',
    input: {},
    locale: 'en-US'
}

const response = {
    protocolVersion: 1 as const,
    actionId: request.actionId,
    idempotencyKey: request.idempotencyKey,
    outcome: 'success' as const,
    messageKey: 'resourceCard.actions.success',
    retryable: false
}

describe('ResourceCardActionsController route assembly', () => {
    let app: INestApplication
    const submit = jest.fn().mockResolvedValue(response)

    @Module({
        imports: [RouterModule.register([{ path: AI_ROUTE_PATH, module: HostResourceCardModule }])],
        controllers: [ResourceCardActionsController],
        providers: [{ provide: ResourceCardActionGateway, useValue: { submit } }]
    })
    class HostResourceCardModule {}

    beforeAll(async () => {
        const module = await Test.createTestingModule({ imports: [HostResourceCardModule] })
            .overrideGuard(ApiKeyOrClientSecretAuthGuard)
            .useValue({ canActivate: () => true })
            .compile()
        app = module.createNestApplication({ logger: false })
        app.setGlobalPrefix('api')
        await app.listen(0, '127.0.0.1')
    })

    beforeEach(() => jest.clearAllMocks())

    afterAll(async () => {
        await app?.close()
    })

    it('keeps the endpoint under /api/ai and dispatches to the Gateway', async () => {
        const origin = await app.getUrl()
        const result = await fetch(origin + '/api/ai/resource-cards/actions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request)
        })

        expect(result.status).toBe(200)
        expect(await result.json()).toEqual(response)
        expect(submit).toHaveBeenCalledWith(request)
        const legacy = await fetch(origin + '/api/resource-cards/actions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(request)
        })
        expect(legacy.status).toBe(404)
    })
})
