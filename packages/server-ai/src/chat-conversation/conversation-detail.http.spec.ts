import { ForbiddenException, INestApplication } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SuperAdminOrganizationScopeService } from '../shared/super-admin-organization-scope.service'
import { ChatConversationController } from './conversation.controller'
import { ChatConversationService } from './conversation.service'
import { ChatConversationGoalService } from './goal'
import { WorkbenchAssistantConversationNavigationService } from './workbench-assistant-conversation-navigation.service'

describe('Conversation detail HTTP boundary', () => {
    let app: INestApplication
    let origin: string
    const id = 'ed3b1d1a-caa7-42e9-b8b4-cc4873bb194e'
    const service = { assertAccess: jest.fn(), findOneDetail: jest.fn() }
    const run = jest.fn((_org: string | undefined, work: () => Promise<unknown>) => work())
    const get = (query: [string, string][] = []) => fetch(`${origin}/${id}?${new URLSearchParams(query)}`)

    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ChatConversationController],
            providers: [
                { provide: ChatConversationService, useValue: service },
                { provide: ChatConversationGoalService, useValue: {} },
                { provide: CommandBus, useValue: {} },
                { provide: QueryBus, useValue: {} },
                { provide: SuperAdminOrganizationScopeService, useValue: { run } },
                { provide: WorkbenchAssistantConversationNavigationService, useValue: {} }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    afterAll(async () => app?.close())
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(false)
        service.assertAccess.mockResolvedValue({ id })
        service.findOneDetail.mockResolvedValue({ id, title: 'Conversation' })
    })
    afterEach(() => jest.restoreAllMocks())

    it('opens a conversation when optional relation parameters are absent', async () => {
        const response = await get()
        expect(response.status).toBe(200)
        expect(await response.json()).toMatchObject({ id, title: 'Conversation' })
        expect(service.assertAccess).toHaveBeenCalledWith(id)
        expect(service.findOneDetail).toHaveBeenCalledWith(id, expect.objectContaining({ relations: undefined }))
    })

    it.each(['{}', '{"relations":[]}'])('opens workbench requests using legacy data=%s', async (data) => {
        expect((await get([['data', data]])).status).toBe(200)
        expect(service.assertAccess).toHaveBeenCalledWith(id)
    })

    it.each(['$relations', 'data'])('loads safe relations from %s in the requested organization', async (key) => {
        const value = key === 'data' ? '{"relations":["xpert"]}' : '["xpert"]'
        const response = await get([
            [key, value],
            ['organizationId', 'org'],
            ['$select', '["id","title"]']
        ])
        expect(response.status).toBe(200)
        expect(run).toHaveBeenCalledWith('org', expect.any(Function))
        expect(service.findOneDetail).toHaveBeenCalledWith(id, { relations: ['xpert'], select: ['id', 'title'] })
    })

    it('keeps selection-only requests working', async () => {
        expect((await get([['$select', '["id","title"]']])).status).toBe(200)
        expect(service.findOneDetail).toHaveBeenCalledWith(id, { relations: undefined, select: ['id', 'title'] })
    })

    it('does not forward unrelated legacy filters to the detail lookup', async () => {
        const response = await get([
            ['data', '{"relations":[],"where":{"id":"another"}}'],
            ['unused', 'ignored']
        ])
        expect(response.status).toBe(200)
        expect(service.assertAccess).toHaveBeenCalledWith(id)
        expect(service.findOneDetail).toHaveBeenCalledWith(id, { relations: [], select: null })
    })

    it.each(['$relations', 'data'])(
        'retains file relation restrictions for %s even with authoring permission',
        async (key) => {
            jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
            for (const relation of ['attachments', 'messages.attachments', 'messages.fileAssets']) {
                const value = JSON.stringify(key === 'data' ? { relations: [relation] } : [relation])
                const response = await get([[key, value]])
                expect(response.status).toBe(403)
            }
            expect(service.findOneDetail).not.toHaveBeenCalled()
        }
    )

    it.each(['$relations', 'data'])('retains authoring relation restrictions for %s', async (key) => {
        const value = JSON.stringify(key === 'data' ? { relations: ['executions'] } : ['executions'])
        expect((await get([[key, value]])).status).toBe(403)
        expect(service.findOneDetail).not.toHaveBeenCalled()
    })

    it('preserves resource authorization denial', async () => {
        service.assertAccess.mockRejectedValueOnce(new ForbiddenException('Conversation denied'))
        const response = await get([['data', '{"relations":[]}']])
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ message: 'Conversation denied' })
        expect(service.findOneDetail).not.toHaveBeenCalled()
    })

    it.each<[string, string]>([
        ['$relations', 'null'],
        ['$relations', ''],
        ['$relations', 'invalid-json'],
        ['$relations', '{}'],
        ['$relations', '"xpert"'],
        ['$relations', '[null]'],
        ['$relations', '[""]'],
        ['data', 'invalid-json'],
        ['data', 'null'],
        ['data', '[]'],
        ['data', '{"relations":null}'],
        ['data', '{"relations":"xpert"}'],
        ['data', '{"relations":[1]}']
    ])('rejects malformed relation options: %s=%s', async (key, value) => {
        expect((await get([[key, value]])).status).toBe(400)
        expect(service.assertAccess).not.toHaveBeenCalled()
        expect(service.findOneDetail).not.toHaveBeenCalled()
    })

    it.each(['$relations', 'data'])('rejects repeated %s query parameters', async (key) => {
        const value = key === 'data' ? '{"relations":[]}' : '[]'
        expect(
            (
                await get([
                    [key, value],
                    [key, value]
                ])
            ).status
        ).toBe(400)
        expect(service.findOneDetail).not.toHaveBeenCalled()
    })

    it('rejects competing relation formats instead of masking a sensitive legacy relation', async () => {
        const response = await get([
            ['$relations', '[]'],
            ['data', '{"relations":["attachments"]}']
        ])
        expect(response.status).toBe(400)
        expect(service.findOneDetail).not.toHaveBeenCalled()
    })
})
