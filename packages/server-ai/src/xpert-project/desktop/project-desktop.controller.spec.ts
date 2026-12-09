jest.mock('../project.service', () => ({ XpertProjectService: class XpertProjectService {} }))
jest.mock('../guards', () => ({
    XpertProjectFeatureGuard: class {
        canActivate() {
            return true
        }
    },
    XpertProjectPermissionGuard: class {
        canActivate() {
            return true
        }
    },
    ProjectPermission: () => () => undefined
}))
jest.mock('@xpert-ai/server-core', () => ({
    ZodValidationPipe: jest.requireActual('../../../../server/src/shared/pipes/zod-validation.pipe').ZodValidationPipe
}))
import { ForbiddenException, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ProjectDesktopController } from './project-desktop.controller'
import { XpertProjectService } from '../project.service'

// Test real HTTP parameter pipes and projection; domain access is checked by its own service suites.
describe('Desktop Project HTTP boundary', () => {
    const service = { findAllMy: jest.fn(), assertRuntimeAccess: jest.fn(), getXperts: jest.fn() }
    let app: INestApplication, origin: string
    const projectId = '11111111-1111-4111-8111-111111111111'
    const assistantId = '22222222-2222-4222-8222-222222222222'
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ProjectDesktopController],
            providers: [{ provide: XpertProjectService, useValue: service }]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        service.findAllMy
            .mockReset()
            .mockResolvedValue({
                total: 1,
                items: [
                    {
                        id: projectId,
                        name: 'Project',
                        updatedAt: new Date('2026-12-09T00:00:00Z'),
                        privateMetadata: 'omit'
                    }
                ]
            })
        service.assertRuntimeAccess.mockReset().mockResolvedValue(undefined)
        service.getXperts.mockReset().mockResolvedValue({ items: [{ id: assistantId, name: 'Expert' }], total: 1 })
    })
    afterAll(async () => app?.close())
    it('defaults and coerces bounded directory pagination, projecting only directory fields', async () => {
        const response = await fetch(`${origin}/desktop/directory?skip=20&take=50`)
        expect(response.status).toBe(200)
        expect(service.findAllMy).toHaveBeenCalledWith(
            expect.objectContaining({ skip: 20, take: 50, where: { status: 'all' } })
        )
        expect(await response.json()).toEqual({
            total: 1,
            items: [{ id: projectId, name: 'Project', updatedAt: '2026-12-09T00:00:00.000Z' }]
        })
        await fetch(`${origin}/desktop/directory`)
        expect(service.findAllMy).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 0, take: 100 }))
    })
    it.each(['take=101', 'skip=-1', 'take=bad', 'organizationId=foreign'])(
        'rejects invalid or injected directory query %s',
        async (query) => {
            expect((await fetch(`${origin}/desktop/directory?${query}`)).status).toBe(400)
            expect(service.findAllMy).not.toHaveBeenCalled()
        }
    )
    it('validates expert identifiers before domain access and preserves runtime denial', async () => {
        expect((await fetch(`${origin}/desktop/invalid/experts/${assistantId}`)).status).toBe(400)
        expect(service.assertRuntimeAccess).not.toHaveBeenCalled()
        service.assertRuntimeAccess.mockRejectedValueOnce(new ForbiddenException('Expert binding revoked'))
        const denied = await fetch(`${origin}/desktop/${projectId}/experts/${assistantId}`)
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ message: 'Expert binding revoked' })
        expect(service.getXperts).not.toHaveBeenCalled()
        const response = await fetch(`${origin}/desktop/${projectId}/experts/${assistantId}`)
        expect(response.status).toBe(200)
        expect(service.assertRuntimeAccess).toHaveBeenLastCalledWith(projectId, assistantId)
        expect(await response.json()).toMatchObject({ id: assistantId, assistantId, name: 'Expert' })
    })
    it('does not expose the removed embedded-page credential endpoint', async () => {
        expect((await fetch(`${origin}/desktop/${projectId}/session`, { method: 'POST' })).status).toBe(404)
    })
})
