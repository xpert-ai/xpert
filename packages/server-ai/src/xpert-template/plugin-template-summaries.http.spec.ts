import { INestApplication } from '@nestjs/common'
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

describe('GET /api/xpert-template/plugin-summaries', () => {
    let app: INestApplication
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
        app = module.createNestApplication({ logger: false })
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

    it.each([{ ids: [] }, { ids: ['@plugins/a:one'] }, { ids: ['@plugins/a:one', '@plugins/b:two'] }])(
        'passes the ordered ids to the plugin lookup: $ids',
        async ({ ids }) => {
            const query = new URLSearchParams(ids.map((id) => ['id', id]))
            const response = await fetch(url + '?' + query)
            expect(response.status).toBe(200)
            expect(await response.json()).toEqual([])
            expect(templates.getPluginSummaries.mock.calls[0][0]).toEqual(ids)
        }
    )

    it.each(['id=missing-namespace', 'id=', 'id=%40p%3At&tenantId=other'])(
        'rejects invalid query %s',
        async (query) => {
            const response = await fetch(url + '?' + query)
            expect(response.status).toBe(400)
            expect(templates.getPluginSummaries).not.toHaveBeenCalled()
        }
    )
})
