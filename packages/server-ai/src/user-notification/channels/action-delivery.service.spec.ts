jest.mock('../notification.entities', () => ({
    UserNotificationEntity: class {},
    NotificationOutbox: class {},
    AgentOutputPreference: class {}
}))
jest.mock('./notification-delivery.entity', () => ({ ActionNotificationDelivery: class {} }))
jest.mock('../../plugin-resource/plugin-application-installation.entity', () => ({
    PluginApplicationInstallation: class {}
}))
jest.mock('./notification-channels.service', () => ({ NotificationChannels: class {} }))
jest.mock('../notification-delivery.utils', () => ({
    digest: (value: unknown) => JSON.stringify(value),
    quietUntil: () => null
}))
import { ActionDeliveryService } from './action-delivery.service'
import { ActionNotificationDelivery } from './notification-delivery.entity'
import { UserNotificationEntity, NotificationOutbox } from '../notification.entities'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'

function fixture() {
    const row = {
        id: 'delivery',
        tenantId: 'tenant',
        organizationId: 'org',
        userId: 'user',
        notificationId: 'notice',
        installationId: 'app',
        channel: 'fixture.push',
        settingsRevision: 1,
        state: 'pending',
        attemptId: null as string | null,
        targetDigest: 'verified',
        reason: null as string | null
    }
    const notice = { id: 'notice', source: { type: 'action', provider: 'pipeline', key: 'gate', version: '1' } }
    const app = {
        notifications: {
            schemaVersion: 2,
            revision: 1,
            channels: { 'fixture.push': { enabled: true, configVersion: 1, config: {} } }
        }
    }
    const current = { installationId: 'app', presentation: { title: 'Approve plan', state: 'pending' } }
    const send = jest.fn().mockResolvedValue({ status: 'accepted', messageId: 'smtp-id' })
    const target = { fingerprint: 'verified', send }
    const channels = {
        asRecipient: (_: unknown, work: () => Promise<unknown>) => work(),
        resolve: jest.fn().mockResolvedValue(target),
        link: () => 'https://host/chat?notification=notice'
    }
    const update = jest.fn(async (_where: unknown, changes: object) => {
        Object.assign(row, changes)
        return { affected: 1 }
    })
    const db = {
        getRepository: (entity: unknown) => ({
            findOneByOrFail: async () => row,
            findOneBy: async () =>
                entity === UserNotificationEntity ? notice : entity === PluginApplicationInstallation ? app : null,
            update
        }),
        transaction: async (work: (tx: unknown) => Promise<unknown>) =>
            work({
                findOne: async () => ({ leaseUntil: new Date(Date.now() + 10000) }),
                update: async (_entity: unknown, _where: unknown, changes: object) => {
                    if (row.attemptId) return { affected: 0 }
                    Object.assign(row, changes)
                    return { affected: 1 }
                }
            })
    }
    const sources = { delivery: jest.fn().mockResolvedValue(current) }
    const service = new ActionDeliveryService(db as never, sources as never, channels as never)
    const outbox = { id: 'outbox', tenantId: 'tenant', userId: 'user', leaseId: 'lease' } as NotificationOutbox
    return { row, app, current, send, target, channels, update, service, outbox }
}

it('sends once through a third-party channel when two dispatchers reach the same delivery', async () => {
    const f = fixture()
    await Promise.all([f.service.dispatch(f.outbox, 'delivery'), f.service.dispatch(f.outbox, 'delivery')])
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.row.state).toBe('accepted')
})
it('does not deliver an approval that has already been handled', async () => {
    const f = fixture()
    f.current.presentation.state = 'handled'
    await f.service.dispatch(f.outbox, 'delivery')
    expect(f.send).not.toHaveBeenCalled()
    expect(f.row.state).toBe('cancelled')
})
it('does not redirect queued messages after recipient or application configuration changes', async () => {
    for (const change of ['recipient', 'application']) {
        const f = fixture()
        if (change === 'recipient') f.target.fingerprint = 'another-account'
        else f.app.notifications.revision++
        await f.service.dispatch(f.outbox, 'delivery')
        expect(f.send).not.toHaveBeenCalled()
        expect(f.row.state).toBe('cancelled')
    }
})
it('records an uncertain provider send and does not send it again', async () => {
    const f = fixture()
    f.send.mockRejectedValue(new Error('socket interrupted'))
    await f.service.dispatch(f.outbox, 'delivery')
    await f.service.dispatch(f.outbox, 'delivery')
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.row.state).toBe('unknown')
})
it('recovers an interrupted attempt without another external call', async () => {
    const f = fixture()
    f.row.attemptId = 'prior-attempt'
    await f.service.dispatch(f.outbox, 'delivery')
    expect(f.channels.resolve).not.toHaveBeenCalled()
    expect(f.row.state).toBe('unknown')
})
