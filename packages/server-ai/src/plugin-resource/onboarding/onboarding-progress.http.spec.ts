import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { init } from 'i18next'
import { AiModelTypeEnum, ITenantSetting, LanguagesEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { TenantSettingGetCommand, TenantSettingSaveCommand } from '@xpert-ai/server-core'
import { FindCopilotModelsQuery } from '../../copilot/queries/copilot-model-find.query'
import { SetupApplicationsScopeService } from '../setup-applications/setup-applications-scope.service'
import { OnboardingProgressController } from './onboarding-progress.controller'
import { OnboardingProgressService } from './onboarding-progress.service'

describe('persisted onboarding HTTP flow', () => {
    let app: INestApplication
    let origin: string
    let settings: ITenantSetting
    let available: boolean
    const organization = { id: 'default', tenantId: 'tenant' }
    const scope = { context: jest.fn() }
    const commands = { execute: jest.fn() }
    const queries = { execute: jest.fn() }
    const request = (path = '', method = 'GET') => fetch(`${origin}/system/setup/onboarding${path}`, { method })

    beforeAll(async () => {
        await init({ lng: 'en' })
        const module = await Test.createTestingModule({
            controllers: [OnboardingProgressController],
            providers: [
                OnboardingProgressService,
                { provide: SetupApplicationsScopeService, useValue: scope },
                { provide: CommandBus, useValue: commands },
                { provide: QueryBus, useValue: queries }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        settings = { onboardingStep: 'model' }
        available = false
        scope.context.mockResolvedValue({ organization })
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('default')
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'getLanguageCode').mockReturnValue(LanguagesEnum.English)
        commands.execute.mockImplementation(async (command: TenantSettingGetCommand | TenantSettingSaveCommand) => {
            if (command instanceof TenantSettingSaveCommand) {
                settings = { ...settings, ...command.input }
                return
            }
            return { ...settings }
        })
        queries.execute.mockImplementation(async (query: object) =>
            query instanceof FindCopilotModelsQuery
                ? available
                    ? [
                          {
                              id: 'connection',
                              providerWithModels: { models: [{ model: 'model', model_type: AiModelTypeEnum.LLM }] }
                          }
                      ]
                    : []
                : { id: 'connection', copilotModel: { model: 'model' } }
        )
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app.close())

    it('restores the pending model step and default organization after a reload', async () => {
        expect(await (await request()).json()).toEqual({ step: 'model', organization })
        expect(commands.execute).not.toHaveBeenCalledWith(expect.any(TenantSettingSaveCommand))
    })
    it('lets an older incomplete installation re-enter without overwriting data', async () => {
        settings = {}
        expect(await (await request()).json()).toEqual({ step: 'model', organization })
        expect(settings).toEqual({})
    })
    it('does not advance after only a provider was installed or configured', async () => {
        expect((await request('/model-complete', 'POST')).status).toBe(400)
        expect(settings.onboardingStep).toBe('model')
        expect((await request('/finish', 'POST')).status).toBe(400)
    })
    it('persists model completion, resumes applications, then records explicit completion', async () => {
        available = true
        expect((await request('/model-complete', 'POST')).status).toBe(201)
        expect(await (await request()).json()).toEqual({ step: 'apps', organization })
        expect((await request('/finish', 'POST')).status).toBe(201)
        expect(await (await request()).json()).toEqual({ step: 'complete', organization })
        await request('/model-complete', 'POST')
        expect(settings.onboardingStep).toBe('complete')
    })
    it('rejects stale or unavailable default models even after the model step was saved', async () => {
        settings.onboardingStep = 'apps'
        expect((await request('/finish', 'POST')).status).toBe(400)
        expect(settings.onboardingStep).toBe('apps')
    })
    it('blocks other scopes and non-administrators without changing progress', async () => {
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('other')
        expect((await request('/model-complete', 'POST')).status).toBe(403)
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        expect((await request()).status).toBe(403)
        expect(settings.onboardingStep).toBe('model')
    })
})
