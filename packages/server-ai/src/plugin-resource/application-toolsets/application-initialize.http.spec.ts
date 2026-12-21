import { ApplicationNotificationsService } from '../application-setup/application-notifications.service'
import { INestApplication, ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { init } from 'i18next'
import { OrganizationSettingsService } from '../application-setup/organization-settings.service'
import { PluginApplicationController } from '../application/plugin-application.controller'
import { PluginApplicationService } from '../application/plugin-application.service'

describe('application initialize HTTP validation', () => {
    const service = {
        getDefinition: jest.fn().mockReturnValue({ scope: 'organization' }),
        getDetail: jest.fn().mockResolvedValue({ status: { status: 'not_installed' } }),
        initialize: jest.fn(),
        prepare: jest.fn(),
        bindToolset: jest.fn(),
        discardConfiguration: jest.fn()
    }
    let app: INestApplication
    let origin: string
    const selection = { key: 'requirement', toolsetId: '11111111-1111-4111-8111-111111111111' }
    const input = { pluginName: '@acme/app', appName: 'example', operationId: 'operation', toolsets: [selection] }

    beforeAll(async () => {
        await init({
            lng: 'en',
            resources: {
                en: { 'server-ai': { Error: { ApplicationInitializeRequestInvalid: 'Invalid setup request' } } }
            }
        })
        const module = await Test.createTestingModule({
            controllers: [PluginApplicationController],
            providers: [
                {
                    provide: ApplicationNotificationsService,
                    useValue: {
                        form: () => ({ settings: { revision: 0 } }),
                        save: (_: unknown, settings: unknown) => ({ settings })
                    }
                },
                { provide: PluginApplicationService, useValue: service },
                {
                    provide: OrganizationSettingsService,
                    useValue: { form: () => ({}), complete: () => ({ revision: 1 }) }
                }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        service.initialize.mockReset().mockResolvedValue({ status: 'ready' })
        service.prepare.mockReset().mockResolvedValue({ status: 'configuring', workspaceId: selection.toolsetId })
        service.bindToolset.mockReset().mockResolvedValue({ status: 'configuring' })
        service.discardConfiguration.mockReset().mockResolvedValue({ status: 'not_installed' })
    })
    afterAll(async () => app?.close())
    const request = (body: unknown) =>
        fetch(`${origin}/plugin-applications/initialize`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })

    it('accepts keyed selections and rejects extra fields, malformed IDs and unknown kinds before dispatch', async () => {
        const data = { kind: 'integration', integrationId: selection.toolsetId }
        const reader = {
            kind: 'document-transformer',
            transformerType: 'parser',
            transformerIntegration: selection.toolsetId
        }
        const body = { ...input, systemIntegrations: { data, reader } }
        expect((await request(body)).ok).toBe(true)
        expect(service.initialize.mock.calls[0][0]).toEqual(body)
        for (const invalid of [
            null,
            { ...data, kind: 'unknown' },
            { ...reader, workspaceId: 'foreign' },
            { ...data, integrationId: 'bad' }
        ])
            expect((await request({ ...input, systemIntegrations: { invalid } })).status).toBe(400)
        expect(service.initialize).toHaveBeenCalledTimes(1)
    })

    it('preserves integration choices and assistant appointments in the same initialization request', async () => {
        const body = {
            ...input,
            roleAssignments: { 'assistant:primary': { roleKey: 'reviewer', appointmentId: null } },
            systemIntegrations: { data: { kind: 'integration', integrationId: selection.toolsetId } }
        }
        expect((await request(body)).ok).toBe(true)
        expect(service.initialize.mock.calls[0][0]).toEqual(body)
    })

    it('validates notification settings on HTTP and never accepts recipient identities or credentials', async () => {
        const body = {
            pluginName: input.pluginName,
            appName: input.appName,
            installationScope: 'organization',
            notifications: {
                schemaVersion: 2,
                revision: 0,
                channels: {
                    'fixture.push': { enabled: true, configVersion: 1, config: { integrationId: selection.toolsetId } }
                }
            }
        }
        const save = (value: unknown) =>
            fetch(origin + '/plugin-applications/notification-settings', {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(value)
            })
        expect((await save(body)).status).toBe(200)
        expect((await save({ ...body, organizationId: 'foreign' })).status).toBe(400)
        expect(
            (await save({ ...body, notifications: { ...body.notifications, to: 'injected@example.invalid' } })).status
        ).toBe(400)
        expect(
            (
                await save({
                    ...body,
                    notifications: {
                        ...body.notifications,
                        channels: {
                            'fixture.push': { enabled: true, configVersion: 1, config: { integrationId: null } }
                        }
                    }
                })
            ).status
        ).toBe(400)
        expect((await save({ ...body, notifications: { ...body.notifications, password: 'injected' } })).status).toBe(
            400
        )
        expect(
            (
                await fetch(
                    origin +
                        '/plugin-applications/notification-settings?pluginName=example&appName=example&tenantId=foreign'
                )
            ).status
        ).toBe(400)
        expect((await request({ ...input, notifications: body.notifications })).status).toBe(201)
        expect(service.initialize).toHaveBeenCalledWith(expect.objectContaining({ notifications: body.notifications }))
    })

    it('validates configuration updates and forbids client-supplied organization and Assistant IDs', async () => {
        const body = {
            pluginName: input.pluginName,
            appName: input.appName,
            installationScope: 'organization',
            organizationSettings: { revision: 0, members: { finance: [selection.toolsetId] }, queries: {} }
        }
        const save = (value: unknown) =>
            fetch(origin + '/plugin-applications/organization-settings', {
                method: 'PUT',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(value)
            })
        expect((await save(body)).status).toBe(200)
        expect((await save({ ...body, organizationId: 'other' })).status).toBe(400)
        expect(
            (await save({ ...body, organizationSettings: { ...body.organizationSettings, roles: {} } })).status
        ).toBe(400)
        expect(
            (
                await fetch(
                    origin +
                        '/plugin-applications/organization-settings?pluginName=example&appName=example&tenantId=other'
                )
            ).status
        ).toBe(400)
    })

    it('validates the scope selector on the actual detail query boundary', async () => {
        const params = new URLSearchParams({
            pluginName: input.pluginName,
            appName: input.appName,
            installationScope: 'personal'
        })
        expect((await fetch(`${origin}/plugin-applications/detail?${params}`)).status).toBe(200)
        expect(service.getDetail).toHaveBeenCalledWith(input.pluginName, input.appName, 'personal')
        params.set('ownerUserId', 'injected')
        expect((await fetch(`${origin}/plugin-applications/detail?${params}`)).status).toBe(400)
        params.delete('ownerUserId')
        params.append('installationScope', 'organization')
        expect((await fetch(`${origin}/plugin-applications/detail?${params}`)).status).toBe(400)
    })

    it('accepts only source IDs and transforms whitespace through the actual route pipe', async () => {
        expect((await request({ ...input, appName: ' example ' })).status).toBe(201)
        expect(service.initialize).toHaveBeenCalledWith(input)
    })
    it('accepts and trims the speech model option ID through the route pipe', async () => {
        expect((await request({ ...input, speechToTextModelId: ' speech-provider/model ' })).status).toBe(201)
        expect(service.initialize).toHaveBeenCalledWith({ ...input, speechToTextModelId: 'speech-provider/model' })
    })
    it('accepts and trims the primary model option ID through the route pipe', async () => {
        expect((await request({ ...input, primaryModelId: ' connection/model ' })).status).toBe(201)
        expect(service.initialize).toHaveBeenCalledWith({ ...input, primaryModelId: 'connection/model' })
    })
    it.each([
        { ...input, primaryModelId: '' },
        { ...input, primaryModelId: ' ' },
        { ...input, primaryModelId: 'm'.repeat(256) },
        { ...input, primaryModelId: { copilotId: 'injected' } },
        { ...input, primaryModel: { copilotId: 'injected', model: 'model' } },
        { ...input, speechToTextModelId: '' },
        { ...input, speechToTextModelId: { copilotId: 'injected' } },
        { ...input, workspaceId: 'injected' },
        { ...input, ownerUserId: 'injected' },
        { ...input, installationScope: ['personal'] },
        { ...input, installationScope: 'user' },
        { ...input, tenantId: 'injected' },
        { ...input, organizationId: 'injected' },
        { ...input, credentials: { api_key: 'secret' } },
        { ...input, toolsets: [{ ...selection, credentials: {} }] },
        { ...input, toolsets: [selection, selection] },
        { ...input, toolsets: [{ ...selection, toolsetId: '../foreign' }] },
        { ...input, toolsets: 'invalid' },
        { ...input, operationId: '' }
    ])('rejects malformed selections or injected authority fields', async (body) => {
        const response = await request(body)
        expect(response.status).toBe(400)
        expect((await response.json()).message).toBe('Invalid setup request')
        expect(service.initialize).not.toHaveBeenCalled()
    })
    it('accepts an installation choice without accepting the owner', async () => {
        expect((await request({ ...input, installationScope: 'personal' })).status).toBe(201)
        expect(service.initialize).toHaveBeenCalledWith({ ...input, installationScope: 'personal' })
    })
    it('retains compatibility for applications without toolsets', async () => {
        expect((await request({ pluginName: '@acme/app', appName: 'example', operationId: 'op' })).status).toBe(201)
    })
    it('preserves scope-aware business authorization errors', async () => {
        service.initialize.mockRejectedValueOnce(new ForbiddenException())
        expect((await request(input)).status).toBe(403)
    })

    it.each(['prepare', 'bind-toolset', 'discard-configuration'])(
        'validates %s requests without accepting owner identity',
        async (route) => {
            const body = {
                pluginName: input.pluginName,
                appName: input.appName,
                ...(route === 'bind-toolset' ? selection : {})
            }
            const post = (payload: object) =>
                fetch(`${origin}/plugin-applications/${route}`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                })
            expect((await post(body)).status).toBe(201)
            for (const field of ['workspaceId', 'organizationId', 'tenantId', 'credentials']) {
                expect((await post({ ...body, [field]: 'injected' })).status).toBe(400)
            }
            if (route === 'bind-toolset') expect((await post({ ...body, toolsetId: 'null' })).status).toBe(400)
        }
    )
})
