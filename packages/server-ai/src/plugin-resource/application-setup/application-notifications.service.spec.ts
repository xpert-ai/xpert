jest.mock('../plugin-application-installation.entity', () => ({ PluginApplicationInstallation: class {} }))
jest.mock('../application/application-scope', () => ({
    applicationInstallationIdentity: () => ({
        tenantId: 'tenant',
        organizationId: 'org',
        pluginName: '@fixture/app',
        appName: 'app',
        scopeKey: 'org'
    })
}))
jest.mock('../../user-notification/channels/notification-channels.service', () => ({ NotificationChannels: class {} }))
import { BadRequestException } from '@nestjs/common'
import { ApplicationNotificationsService } from './application-notifications.service'
import type { ApplicationNotificationForm, PluginTemplateApplicationSummary } from '@xpert-ai/contracts'

function fixture() {
    const app = { config: { notifications: { channels: ['fixture.push'] } } } as PluginTemplateApplicationSummary
    const form: ApplicationNotificationForm = {
        settings: {
            schemaVersion: 2,
            revision: 2,
            channels: {
                'fixture.push': { enabled: true, configVersion: 1, config: { route: 'a' } }
            }
        },
        channels: [
            {
                channel: 'fixture.push',
                label: { en_US: 'Push', zh_Hans: '推送' },
                available: true,
                configVersion: 1,
                defaults: { route: 'a' },
                fields: []
            }
        ]
    }
    const channels = {
        normalize: jest.fn(async (_scope, _channel, value) => value),
        invalid: () => new BadRequestException()
    }
    const update = {
        update: jest.fn().mockReturnThis(),
        set: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        execute: jest.fn().mockResolvedValue({ affected: 1 })
    }
    const db = {
        getRepository: () => ({
            findOneByOrFail: async () => ({ id: 'app', tenantId: 'tenant' }),
            createQueryBuilder: () => update
        })
    }
    const service = new ApplicationNotificationsService(db as never, {} as never, channels as never)
    jest.spyOn(service, 'form').mockResolvedValue(form)
    return { app, form, channels, update, service }
}
it('delegates enabled configuration validation and retains compare-and-swap revision fencing', async () => {
    const f = fixture()
    await f.service.save(f.app, structuredClone(f.form.settings))
    expect(f.channels.normalize).toHaveBeenCalledWith(
        expect.objectContaining({ tenantId: 'tenant', organizationId: 'org' }),
        'fixture.push',
        f.form.settings.channels['fixture.push']
    )
    expect(f.update.set).toHaveBeenCalledWith({ notifications: { ...f.form.settings, revision: 3 } })
    expect(f.update.andWhere).toHaveBeenCalledWith(expect.stringContaining("notifications->>'revision'"), {
        revision: 2
    })
    f.update.execute.mockResolvedValue({ affected: 0 })
    await expect(f.service.save(f.app, structuredClone(f.form.settings))).rejects.toMatchObject({ status: 409 })
})
it('rejects undeclared channels and stale form revisions before saving', async () => {
    const f = fixture()
    await expect(f.service.validate(f.app, { ...f.form.settings, revision: 1 })).rejects.toMatchObject({ status: 409 })
    await expect(
        f.service.validate(f.app, {
            ...f.form.settings,
            channels: { attacker: { enabled: true, configVersion: 1, config: {} } }
        })
    ).rejects.toMatchObject({ status: 400 })
    expect(f.update.execute).not.toHaveBeenCalled()
})
it('preserves unavailable plugin settings, allows disabling, and rejects re-enabling or retargeting', async () => {
    const f = fixture()
    f.form.channels[0].available = false
    await expect(f.service.validate(f.app, structuredClone(f.form.settings))).resolves.toEqual(f.form.settings)
    const disabled = structuredClone(f.form.settings)
    disabled.channels['fixture.push'].enabled = false
    await expect(f.service.validate(f.app, disabled)).resolves.toEqual(disabled)
    const modified = structuredClone(f.form.settings)
    modified.channels['fixture.push'].config.route = 'other'
    await expect(f.service.validate(f.app, modified)).rejects.toMatchObject({ status: 400 })
    f.form.settings.channels['fixture.push'].enabled = false
    await expect(
        f.service.validate(f.app, {
            ...modified,
            channels: { 'fixture.push': { enabled: true, configVersion: 1, config: { route: 'a' } } }
        })
    ).rejects.toMatchObject({ status: 400 })
    expect(f.channels.normalize).not.toHaveBeenCalled()
})
