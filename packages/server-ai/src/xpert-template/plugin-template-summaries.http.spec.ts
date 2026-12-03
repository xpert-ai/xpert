import { NestExpressApplication } from '@nestjs/platform-express'
import { CommandBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import type { NextFunction, Request, Response } from 'express'
import { AssistantCapabilityService } from './capabilities/assistant-capability.service'
import { TemplateSkillSyncService } from './template-skill-sync.service'
import { XpertTemplateController } from './xpert-template.controller'
import { XpertTemplateService } from './xpert-template.service'

jest.mock('./xpert-template.service', () => ({ XpertTemplateService: class {} }))
jest.mock('./template-skill-sync.service', () => ({ TemplateSkillSyncService: class {} }))
jest.mock('./capabilities/assistant-capability.service', () => ({ AssistantCapabilityService: class {} }))

describe('POST /api/xpert-template/plugin-summaries', () => {
    let app: NestExpressApplication
    let url: string
    const templates = { getPluginSummaries: jest.fn().mockResolvedValue([]) }

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [XpertTemplateController],
            providers: [
                { provide: XpertTemplateService, useValue: templates },
                { provide: TemplateSkillSyncService, useValue: {} },
                { provide: AssistantCapabilityService, useValue: {} },
                { provide: CommandBus, useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication<NestExpressApplication>({ logger: false })
        app.set('query parser', 'extended')
        app.use((req: Request, _res: Response, next: NextFunction) => {
            Object.assign(req, { i18nContext: { lang: 'en-US' } })
            next()
        })
        app.setGlobalPrefix('api/xpert-template')
        await app.listen(0, '127.0.0.1')
        url = (await app.getUrl()) + '/api/xpert-template/plugin-summaries'
    })
    afterAll(async () => app?.close())
    beforeEach(() => templates.getPluginSummaries.mockClear())

    it.each([0, 1, 9, 20, 21, 50])('passes all %i IDs in order with the production query parser', async (count) => {
        const ids = Array.from({ length: count }, (_, i) => '@plugins/a:item-' + i)
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids })
        })
        expect(response.status).toBe(200)
        expect(await response.json()).toEqual([])
        expect(templates.getPluginSummaries.mock.calls[0][0]).toEqual(ids)
    })

    it.each([
        {},
        { ids: 'a:b' },
        { ids: ['missing-namespace'] },
        { ids: [''] },
        { ids: [' : '] },
        { ids: ['@p: '] },
        { ids: [' :key'] },
        { ids: ['@p:has space'] },
        { ids: ['@p:valid', 12] },
        { ids: { 0: '@p:key' } },
        { ids: ['@p:key'], tenantId: 'other' }
    ])('rejects invalid body %j before invoking the service', async (body) => {
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
        expect(response.status).toBe(400)
        expect(templates.getPluginSummaries).not.toHaveBeenCalled()
    })
})
