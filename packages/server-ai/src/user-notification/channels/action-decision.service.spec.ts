import { ForbiddenException } from '@nestjs/common'
jest.mock('../notification.entities', () => ({ UserNotificationEntity: class {}, AgentOutputPreference: class {} }))
jest.mock('./notification-delivery.entity', () => ({ ActionNotificationDelivery: class {} }))
jest.mock('../../plugin-resource/plugin-application-installation.entity', () => ({
    PluginApplicationInstallation: class {}
}))
jest.mock('./notification-channels.service', () => ({ NotificationChannels: class {} }))
jest.mock('../notification-delivery.utils', () => ({ digest: (value: unknown) => JSON.stringify(value) }))
jest.mock('../notification.outbox', () => ({ enqueueNotification: jest.fn() }))
jest.mock('../../shared/runtime', () => ({ RuntimeCapabilityProvider: () => () => undefined }))
import { randomUUID } from 'node:crypto'
import { ActionDecisionService } from './action-decision.service'
import { ActionNotificationDelivery } from './notification-delivery.entity'
import { UserNotificationEntity } from '../notification.entities'
import { PluginApplicationInstallation } from '../../plugin-resource/plugin-application-installation.entity'
import { enqueueNotification } from '../notification.outbox'
import type { PrivateDecisionReply } from '@xpert-ai/contracts'

function fixture() {
    const scope = {
        tenantId: randomUUID(),
        organizationId: randomUUID(),
        integrationId: randomUUID(),
        channel: 'fixture.push'
    }
    const row = {
        ...scope,
        id: randomUUID(),
        userId: randomUUID(),
        state: 'accepted',
        attemptId: randomUUID(),
        decisionVersion: 'v1',
        settingsRevision: 1,
        chatDigest: JSON.stringify(['private-chat']),
        targetDigest: 'bound-account',
        notificationId: randomUUID(),
        installationId: randomUUID(),
        decision: { choices: [{ key: 'approve', label: { en_US: 'Approve', zh_Hans: '通过' } }] }
    }
    const reply: PrivateDecisionReply = {
        parentId: 'message',
        chatId: 'private-chat',
        sender: { recipientId: 'user-open-id', subjectId: 'user-union-id' },
        input: { type: 'button', interactionId: row.attemptId, choice: 'approve' }
    }
    const app = {
        notifications: {
            schemaVersion: 2,
            revision: 1,
            channels: {
                'fixture.push': { enabled: true, configVersion: 1, config: { connection: scope.integrationId } }
            }
        }
    }
    const preference = { enabled: true }
    const target = {
        fingerprint: 'bound-account',
        connectionId: scope.integrationId,
        sendDecision: jest.fn(),
        acceptsReply: (value: PrivateDecisionReply) =>
            value.sender.recipientId === 'user-open-id' && value.sender.subjectId === 'user-union-id',
        updateDecision: jest.fn()
    }
    const findBy = jest.fn().mockResolvedValue([row])
    const db = {
        getRepository: (entity: unknown) => ({
            findBy,
            existsBy: async () => false,
            findOneBy: async () =>
                entity === ActionNotificationDelivery
                    ? row
                    : entity === PluginApplicationInstallation
                      ? app
                      : entity === UserNotificationEntity
                        ? { source: { type: 'action' } }
                        : preference
        }),
        transaction: async (work: (tx: unknown) => Promise<unknown>) => work({})
    }
    const channels = { asRecipient: (_: unknown, work: () => Promise<unknown>) => work(), resolve: async () => target }
    const sources = { decide: jest.fn().mockResolvedValue({ status: 'recorded', decisionId: 'decision' }) }
    return {
        scope,
        row,
        reply,
        app,
        preference,
        target,
        sources,
        findBy,
        service: new ActionDecisionService(db as never, channels as never, sources as never)
    }
}

it('binds callback lookup to the tenant, organization, integration and original message', async () => {
    const f = fixture()
    f.findBy.mockResolvedValue([])
    expect(await f.service.submit(f.scope, f.reply, randomUUID())).toBeNull()
    expect(f.findBy).toHaveBeenCalledWith({ ...f.scope, channel: 'fixture.push', providerMessageId: 'message' })
    expect(f.sources.decide).not.toHaveBeenCalled()
})
it.each(['sender', 'chat', 'interaction', 'account', 'settings', 'disabled'])(
    'rejects a changed %s before applying a decision',
    async (change) => {
        const f = fixture()
        if (change === 'sender') f.reply.sender.recipientId = 'someone-else'
        if (change === 'chat') f.reply.chatId = 'forwarded-chat'
        if (change === 'interaction' && f.reply.input.type === 'button') f.reply.input.interactionId = randomUUID()
        if (change === 'account') f.target.fingerprint = 'rebound'
        if (change === 'settings') f.app.notifications.revision++
        if (change === 'disabled') f.preference.enabled = false
        expect(await f.service.submit(f.scope, f.reply, randomUUID())).toEqual({ status: 'forbidden' })
        expect(f.sources.decide).not.toHaveBeenCalled()
        expect(f.target.updateDecision).not.toHaveBeenCalled()
    }
)
it('passes the delivered revision and stable command ID to the domain and patches only its original card', async () => {
    const f = fixture()
    const commandId = randomUUID()
    expect(await f.service.submit(f.scope, f.reply, commandId)).toEqual({ status: 'recorded', decisionId: 'decision' })
    expect(f.sources.decide).toHaveBeenCalledWith(
        f.row,
        { type: 'action' },
        { version: 'v1', choice: 'approve', commandId }
    )
    expect(f.target.updateDecision).toHaveBeenCalledWith('message', 'recorded', { en_US: 'Approve', zh_Hans: '通过' })
})
it('acknowledges durable intake before business execution, including a callback arriving before the send receipt', async () => {
    const f = fixture()
    f.row.state = 'pending'
    expect(await f.service.capture(f.scope, f.reply, 'provider-event')).toBe(true)
    expect(enqueueNotification).toHaveBeenCalledWith(
        expect.anything(),
        f.row.tenantId,
        f.row.userId,
        expect.stringContaining('action-decision:'),
        {
            type: 'action.decision.submit',
            channel: 'fixture.push',
            integrationId: f.scope.integrationId,
            organizationId: f.scope.organizationId,
            reply: f.reply
        }
    )
    expect(f.sources.decide).not.toHaveBeenCalled()
})

it('does not disguise a feedback transport failure as a rejected business decision', async () => {
    const f = fixture()
    const error = new ForbiddenException('transport permission expired')
    f.target.updateDecision.mockRejectedValue(error)
    await expect(f.service.submit(f.scope, f.reply, randomUUID())).rejects.toBe(error)
    expect(f.sources.decide).toHaveBeenCalledTimes(1)
})
