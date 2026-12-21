import { ProviderManagementGuard } from '../copilot/provider-management.guard'
import { ProviderEditGuard } from './access/provider-edit.guard'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { PermissionGuard } from '@xpert-ai/server-core'
import { ConfigService } from '@xpert-ai/server-config'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { AIProvidersService } from '../ai-model'
import { CopilotProviderController } from './copilot-provider.controller'
import { CopilotProviderService } from './copilot-provider.service'
import { CopilotProviderModelService } from './models/copilot-provider-model.service'
import { CopilotProviderUpsertCommand } from './commands'

describe('credential target through provider save HTTP routes', () => {
    const execute = jest.fn()
    const findOne = jest.fn()
    const updatePrivateConnection = jest.fn()
    const getProvider = jest.fn()
    let app: INestApplication
    let origin: string
    const id = '00000000-0000-4000-8000-000000000001'
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [CopilotProviderController],
            providers: [
                { provide: CopilotProviderService, useValue: { findOne, updatePrivateConnection } },
                { provide: CopilotProviderModelService, useValue: {} },
                { provide: AIProvidersService, useValue: { getProvider } },
                { provide: ConfigService, useValue: { get: () => '' } },
                { provide: CommandBus, useValue: { execute } },
                { provide: QueryBus, useValue: {} }
            ]
        })
            .overrideGuard(ProviderManagementGuard)
            .useValue({ canActivate: () => true })
            .overrideGuard(ProviderEditGuard)
            .useValue({ canActivate: () => true })
            .overrideGuard(PermissionGuard)
            .useValue({ canActivate: () => true })
            .compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('actor')
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        execute.mockReset().mockResolvedValue({ id, credentials: { secret: 'hidden' } })
    })
    describe('private connection settings', () => {
        const revision = '1000.2000'
        const scope = { tenantId: 'tenant', organizationId: 'org' }
        const copilot = {
            ...scope,
            id: 'connection',
            updatedAt: new Date(1000),
            name: 'Work',
            visibility: 'private',
            createdById: 'actor'
        }
        const provider = {
            ...scope,
            id,
            copilotId: copilot.id,
            copilot,
            providerName: 'minimax',
            updatedAt: new Date(2000),
            credentials: { api_key: 'stored', base_url: 'original', group_id: 'one', unused: 'hidden' }
        }
        const validate = jest.fn()
        function request(method = 'GET', body?: unknown) {
            return fetch(origin + '/' + id + '/connection-settings' + (method === 'POST' ? '/test' : ''), {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body)
            })
        }
        beforeEach(() => {
            jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
            jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
            jest.spyOn(RequestContext, 'currentUser').mockReturnValue(null)
            findOne.mockReset().mockResolvedValue(provider)
            updatePrivateConnection.mockReset()
            validate.mockReset().mockResolvedValue(undefined)
            getProvider.mockReset().mockReturnValue({
                getProviderSchema: () => ({
                    provider_credential_schema: {
                        credential_form_schemas: [
                            { variable: 'api_key', type: 'secret-input', required: true },
                            { variable: 'second', type: 'secret-input' },
                            ...['base_url', 'group_id', 'api_host', 'use_international_endpoint', 'unknown_route'].map(
                                (variable) => ({ variable, type: 'text-input' })
                            )
                        ]
                    }
                }),
                validateProviderCredentials: validate
            })
        })
        it('returns just public values, protected field names and an edit revision', async () => {
            const response = await request()
            expect(response.status).toBe(200)
            expect(response.headers.get('cache-control')).toBe('no-store')
            expect(await response.json()).toEqual({
                revision,
                connectionName: 'Work',
                configuredSecrets: ['api_key'],
                values: { base_url: 'original', group_id: 'one' },
                endpointFields: ['base_url', 'api_host', 'use_international_endpoint', 'unknown_route']
            })
        })
        it('renames without provider validation or rewriting credentials', async () => {
            const response = await request('PATCH', { revision, connectionName: ' Updated ' })
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ updated: true })
            expect(getProvider).not.toHaveBeenCalled()
            expect(updatePrivateConnection).toHaveBeenCalledWith(provider, revision, 'Updated', undefined)
        })
        it('tests saved values without returning or writing them, and revalidates edits on save', async () => {
            const response = await request('POST', { revision })
            expect(await response.json()).toEqual({ verified: true })
            expect(validate).toHaveBeenCalledWith({ api_key: 'stored', base_url: 'original', group_id: 'one' })
            expect(updatePrivateConnection).not.toHaveBeenCalled()
            const result = await request('PATCH', { revision, connectionName: 'Work', changes: { group_id: 'two' } })
            expect(await result.json()).toEqual({ updated: true })
            expect(validate).toHaveBeenCalledTimes(2)
            expect(updatePrivateConnection).toHaveBeenCalledWith(provider, revision, 'Work', {
                api_key: 'stored',
                base_url: 'original',
                group_id: 'two'
            })
        })
        it.each([
            { base_url: 'new' },
            { base_url: null },
            { api_host: 'new' },
            { use_international_endpoint: 'true' },
            { unknown_route: 'new' },
            { api_key: '' },
            { api_key: null },
            { api_key: '  ' },
            { injected: 'new' }
        ])('rejects unsafe changes before both test and save %j', async (changes) => {
            expect((await request('POST', { revision, changes })).status).toBe(400)
            expect((await request('PATCH', { revision, changes, connectionName: 'Work' })).status).toBe(400)
            expect(validate).not.toHaveBeenCalled()
            expect(updatePrivateConnection).not.toHaveBeenCalled()
        })
        it('requires every saved secret to be replaced when routing changes', async () => {
            findOne.mockResolvedValue({ ...provider, credentials: { ...provider.credentials, second: 'another' } })
            const changes = { base_url: null, api_key: 'replacement' }
            expect((await request('POST', { revision, changes })).status).toBe(400)
            expect(validate).not.toHaveBeenCalled()
            expect(
                (await request('PATCH', { revision, connectionName: 'Work', changes: { ...changes, second: 'fresh' } }))
                    .status
            ).toBe(200)
            expect(validate).toHaveBeenCalledWith({ api_key: 'replacement', second: 'fresh', group_id: 'one' })
        })
        it('hides provider errors and never writes a failed replacement', async () => {
            validate.mockRejectedValue(new Error('provider echoed replacement'))
            const response = await request('PATCH', {
                revision,
                connectionName: 'Work',
                changes: { api_key: 'replacement' }
            })
            expect(response.status).toBe(400)
            expect(await response.text()).not.toContain('replacement')
            expect(updatePrivateConnection).not.toHaveBeenCalled()
        })
        it('rejects stale edits and attempts to change provider or ownership', async () => {
            expect((await request('POST', { revision: '1.2' })).status).toBe(409)
            expect((await request('PATCH', { revision, connectionName: 'Work', providerName: 'other' })).status).toBe(
                400
            )
            for (const fields of [
                { visibility: 'organization' },
                { createdById: 'other' },
                { tenantId: 'other' },
                { organizationId: 'other' }
            ]) {
                findOne.mockResolvedValue({ ...provider, copilot: { ...copilot, ...fields } })
                expect((await request()).status).toBe(403)
                expect((await request('POST', { revision })).status).toBe(403)
                expect((await request('PATCH', { revision, connectionName: 'Work' })).status).toBe(403)
            }
            expect(validate).not.toHaveBeenCalled()
            expect(updatePrivateConnection).not.toHaveBeenCalled()
        })
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app?.close())

    it.each([
        { visibility: 'organization' },
        { visibility: 'tenant' },
        { visibility: 'bogus' },
        { createdById: 'other' },
        { copilotId: id },
        { id }
    ])('does not let a member choose another owner, update a record on create or share it: %j', async (fields) => {
        const response = await fetch(origin, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ providerName: 'test', connectionName: 'New', ...fields })
        })
        expect([400, 403]).toContain(response.status)
        expect(execute).not.toHaveBeenCalled()
    })
    it.each([false, true])(
        'defaults an editor to owner visibility and requires explicit sharing (%s)',
        async (share) => {
            jest.mocked(RequestContext.hasPermission).mockReturnValue(true)
            const response = await fetch(origin, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    providerName: 'test',
                    connectionName: 'New',
                    ...(share ? { visibility: 'organization' } : {})
                })
            })
            expect(response.status).toBe(201)
            expect(await response.json()).not.toHaveProperty('credentials')
            expect(execute.mock.calls[0][0].visibility).toBe(share ? 'organization' : 'private')
        }
    )

    it.each(['POST', 'PUT'])(
        'passes a normalized target separately from persisted credentials for %s',
        async (method) => {
            const response = await fetch(`${origin}/${method === 'PUT' ? id : ''}`, {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    providerName: 'volcengine',
                    connectionName: 'test',
                    credentials: { ark_api_key: 'test' },
                    validationTarget: { modelType: 'llm', model: ' ep-private ' }
                })
            })
            expect(response.status).toBe(method === 'POST' ? 201 : 200)
            const command: CopilotProviderUpsertCommand = execute.mock.calls[0][0]
            expect(command.validationTarget).toEqual({ modelType: AiModelTypeEnum.LLM, model: 'ep-private' })
            expect(command.entity).not.toHaveProperty('validationTarget')
            expect(command.entity.credentials).toEqual({ ark_api_key: 'test' })
        }
    )
    it.each(['POST', 'PUT'])('rejects a malformed target on %s before persistence', async (method) => {
        const response = await fetch(`${origin}/${method === 'PUT' ? id : ''}`, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                providerName: 'volcengine',
                connectionName: 'test',
                credentials: { ark_api_key: 'test' },
                validationTarget: { modelType: 'llm', model: ' ' }
            })
        })
        expect(response.status).toBe(400)
        expect(execute).not.toHaveBeenCalled()
    })
})
