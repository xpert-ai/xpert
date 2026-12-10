import { Test } from '@nestjs/testing'
import type { INestApplication } from '@nestjs/common'
import {
    USER_NOTIFICATION_ACCEPT_V1,
    USER_NOTIFICATION_ACCEPT_V2,
    USER_NOTIFICATION_ACCEPT_V3,
    USER_NOTIFICATION_ACCEPT_V4
} from '@xpert-ai/contracts'
import { UserNotificationController } from './notification.controller'
import { UserNotificationService } from './notification.service'
import { NotificationRealtime } from './notification.realtime'
import { OutputPreferences } from './output/output-preferences'

describe('user notification protocol negotiation', () => {
    let app: INestApplication, origin: string
    const service = { snapshot: jest.fn(), list: jest.fn(), read: jest.fn() }
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [UserNotificationController],
            providers: [
                { provide: UserNotificationService, useValue: service },
                { provide: NotificationRealtime, useValue: {} },
                { provide: OutputPreferences, useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => jest.clearAllMocks())
    afterAll(() => app.close())
    it.each([
        [USER_NOTIFICATION_ACCEPT_V4, true, true, true, true],
        [USER_NOTIFICATION_ACCEPT_V3, true, true, true, false],
        [USER_NOTIFICATION_ACCEPT_V2, true, true, false, false],
        [USER_NOTIFICATION_ACCEPT_V1, true, false, false, false],
        ['application/json', false, false, false, false],
        ['application/json; profile="xpert-notifications-v99"', false, false, false, false]
    ])('only advertises supported representations for %s', async (accept, outputs, actions, views, pipelines) => {
        const headers = { accept: String(accept) }
        await fetch(`${origin}/user-notifications/sync?client=desktop`, { headers })
        expect(service.snapshot).toHaveBeenCalledWith('desktop', outputs, actions, views, pipelines)
        await fetch(`${origin}/user-notifications`, { headers })
        expect(service.list).toHaveBeenCalledWith(0, 30, outputs, false, actions, views, pipelines)
        await fetch(`${origin}/user-notifications/11111111-1111-4111-8111-111111111111/read`, {
            method: 'PUT',
            headers
        })
        expect(service.read).toHaveBeenCalledWith('11111111-1111-4111-8111-111111111111', views)
    })
    it('preserves explicit output opt-in and details without enabling newer representations', async () => {
        await fetch(`${origin}/user-notifications?outputs=1&offset=30&limit=10`, {
            headers: { prefer: 'return=representation' }
        })
        expect(service.list).toHaveBeenCalledWith(30, 10, true, true, false, false, false)
        await fetch(`${origin}/user-notifications/sync?client=web&outputs=1`)
        expect(service.snapshot).toHaveBeenCalledWith('web', true, false, false, false)
    })
})
