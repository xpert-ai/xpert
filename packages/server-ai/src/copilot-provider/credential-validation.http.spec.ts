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
    let app: INestApplication
    let origin: string
    const id = '00000000-0000-4000-8000-000000000001'
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [CopilotProviderController],
            providers: [
                { provide: CopilotProviderService, useValue: {} },
                { provide: CopilotProviderModelService, useValue: {} },
                { provide: AIProvidersService, useValue: {} },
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
