jest.mock('@xpert-ai/server-core', () => ({
    ExternalIdentityBinding: class {},
    IntegrationService: class {},
    ResolveExecutionIdentityCommand: class {}
}))
jest.mock('../notification-delivery.utils', () => ({ digest: (value: unknown) => JSON.stringify(value) }))
import { Reflector } from '@nestjs/core'
import {
    NotificationChannelRegistry,
    type INotificationChannel,
    type NotificationChannelContext
} from '@xpert-ai/plugin-sdk'
import { NotificationChannels } from './notification-channels.service'
import { randomUUID } from 'node:crypto'

function fixture() {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const registry = new NotificationChannelRegistry({ getProviders: () => [] } as never, new Reflector())
    const integration = { id: randomUUID(), provider: 'fixture.push' }
    const integrations = {
        availableForUsage: jest.fn().mockResolvedValue([integration]),
        readForUsage: jest.fn().mockResolvedValue(integration)
    }
    const identity = { id: randomUUID(), subjectId: 'bound', updatedAt: new Date(), profile: {} }
    const identityLookup = jest.fn().mockResolvedValue(identity)
    const db = { getRepository: () => ({ findOneBy: identityLookup }) }
    const send = jest.fn().mockResolvedValue({ status: 'accepted', messageId: 'push-1' })
    let context: NotificationChannelContext | undefined
    const provider: INotificationChannel = {
        acceptsInbound: (evidence) => evidence.adapter === 'fixture.inbound',
        configVersion: 1,
        label: { en_US: 'Fixture Push', zh_Hans: '测试推送' },
        form: async (ctx) => {
            context = ctx
            return {
                available: true,
                defaults: { integrationId: integration.id },
                fields: [
                    {
                        key: 'integrationId',
                        label: { en_US: 'Connection', zh_Hans: '连接' },
                        options: (await ctx.integrations('fixture.push')).map((i) => ({
                            value: i.id,
                            label: { en_US: i.name, zh_Hans: i.name }
                        }))
                    }
                ]
            }
        },
        normalize: async (_ctx, config, version) => {
            if (version !== 1 || config.integrationId !== integration.id) throw new Error('invalid')
            return config
        },
        resolve: async (ctx, config) => {
            if (!(await ctx.integration(config.integrationId, 'fixture.push')) || !(await ctx.identity('fixture.push')))
                return null
            return { fingerprint: 'identity-v1', connectionId: integration.id, send }
        }
    }
    registry.register('fixture.push', provider, {
        kind: 'plugin',
        pluginName: '@acme/push',
        scopeKey: scope.organizationId
    })
    return {
        scope,
        registry,
        integration,
        integrations,
        identityLookup,
        send,
        context: () => context,
        settings: { enabled: true, configVersion: 1, config: { integrationId: integration.id } },
        channels: new NotificationChannels(db as never, integrations as never, registry, {} as never)
    }
}

it('exposes and sends through a plugin channel using only host-bound recipient access', async () => {
    const f = fixture()
    const [form] = await f.channels.forms(f.scope, ['fixture.push'])
    expect(form).toMatchObject({ channel: 'fixture.push', available: true, defaults: f.settings.config })
    expect(Object.isFrozen(f.context()!.recipient)).toBe(true)
    const destination = await f.channels.resolve(f.scope, 'fixture.push', f.settings)
    await destination!.send({ title: 'Approval required', url: 'https://host/chat' }, 'attempt')
    expect(f.send).toHaveBeenCalledTimes(1)
    expect(f.integrations.readForUsage).toHaveBeenCalledWith(f.integration.id, 'invoke', f.scope)
    expect(f.identityLookup).toHaveBeenCalledWith({
        tenantId: f.scope.tenantId,
        userId: f.scope.userId,
        provider: 'fixture.push'
    })
})
it('preserves a missing channel descriptor and refuses dispatch after uninstall', async () => {
    const f = fixture()
    f.registry.remove(f.scope.organizationId, '@acme/push')
    expect(await f.channels.forms(f.scope, ['fixture.push'])).toMatchObject([
        { channel: 'fixture.push', available: false }
    ])
    expect(await f.channels.resolve(f.scope, 'fixture.push', f.settings)).toBeNull()
    expect(f.send).not.toHaveBeenCalled()
})
it('rejects invalid settings versions and prevents cross-provider integration access', async () => {
    const f = fixture()
    await expect(f.channels.normalize(f.scope, 'fixture.push', { ...f.settings, configVersion: 9 })).rejects.toThrow()
    f.integrations.readForUsage.mockResolvedValue({ ...f.integration, provider: 'someone.else' })
    expect(await f.channels.resolve(f.scope, 'fixture.push', f.settings)).toBeNull()
})

it('requires the registered plugin provenance before accepting an event adapter', () => {
    const f = fixture()
    const reply = {
        parentId: 'message',
        chatId: 'chat',
        sender: { recipientId: 'recipient' },
        input: { type: 'quoted_text' as const, text: 'approve' }
    }
    const evidence = {
        plugin: '@acme/push',
        adapter: 'fixture.inbound',
        eventType: 'reply',
        subject: { kind: 'chat', key: 'chat' }
    }
    expect(f.channels.inbound(f.scope, evidence, reply)).toBe('fixture.push')
    expect(f.channels.inbound(f.scope, { ...evidence, plugin: '@acme/impostor' }, reply)).toBeNull()
})
