import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApplicationManagementController } from './application-management.controller'
import { ApplicationManagementService } from './application-management.service'

describe('application management routes', () => {
    let app: INestApplication, url: string
    const target = { pluginName: 'plugin', appName: 'orders', installationScope: 'personal' }
    const version = '1890000000000.' + 'b'.repeat(64)
    const management = {
        list: jest.fn(async () => ({ cards: [], unavailable: [] })),
        detail: jest.fn(async () => ({ state: 'new' })),
        owner: jest.fn(async () => target),
        preview: jest.fn(async () => ({ version })),
        reset: jest.fn(async () => ({ outcome: 'archived' }))
    }
    beforeAll(async () => {
        jest.spyOn(RequestContext, 'hasPermission').mockReturnValue(true)
        const module = await Test.createTestingModule({
            controllers: [ApplicationManagementController],
            providers: [{ provide: ApplicationManagementService, useValue: management }]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        url = (await app.getUrl()) + '/plugin-applications/'
    })
    beforeEach(() => jest.clearAllMocks())
    afterAll(async () => {
        await app?.close()
        jest.restoreAllMocks()
    })
    const post = (path: string, body: object) =>
        fetch(url + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })

    it('requires an explicit supported scope and rejects caller-provided identity or resources', async () => {
        for (const path of [
            'management',
            'management?installationScope=tenant',
            'management?installationScope=personal&userId=another',
            'management/owner?workspaceId=invalid',
            'management/detail?pluginName=plugin&appName=orders'
        ]) {
            expect((await fetch(url + path)).status).toBe(400)
        }
        for (const body of [
            { ...target, workspaceId: 'arbitrary' },
            { ...target, ownerUserId: 'user' },
            { ...target, installationScope: undefined },
            { ...target, installationScope: 'tenant' }
        ]) {
            const response = await post('reset-preview', body)
            expect(response.status).toBe(400)
            expect(await response.text()).not.toContain('arbitrary')
        }
        for (const body of [target, { ...target, version: 'bad' }, { ...target, version, workspaceId: 'wrong' }]) {
            expect((await post('reset', body)).status).toBe(400)
        }
        for (const method of Object.values(management)) expect(method).not.toHaveBeenCalled()
    })

    it('trims the target and keeps preview and confirmation separate', async () => {
        const id = '11111111-1111-4111-8111-111111111111'
        await fetch(url + 'management/owner?workspaceId=' + id)
        expect(management.owner).toHaveBeenCalledWith(id)
        await fetch(url + 'management?installationScope=organization')
        expect(management.list).toHaveBeenCalledWith('organization')
        await fetch(url + 'management/detail?' + new URLSearchParams(target))
        expect(management.detail).toHaveBeenCalledWith(target)
        expect(await (await post('reset-preview', { ...target, appName: ' orders ' })).json()).toEqual({ version })
        expect(management.preview).toHaveBeenCalledWith(target)
        expect(management.reset).not.toHaveBeenCalled()
        expect(await (await post('reset', { ...target, version, acknowledgeArchive: true })).json()).toEqual({
            outcome: 'archived'
        })
        expect(management.reset).toHaveBeenCalledWith({ ...target, version, acknowledgeArchive: true })
    })
})
