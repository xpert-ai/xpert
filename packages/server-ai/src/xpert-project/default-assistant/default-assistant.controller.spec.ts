jest.mock('./default-assistant.service', () => ({
    ProjectDefaultAssistantService: class ProjectDefaultAssistantService {}
}))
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
    ProjectPermission: jest.requireActual('../guards/project-permission.decorator').ProjectPermission
}))
jest.mock('@xpert-ai/server-core', () => ({
    ZodValidationPipe: jest.requireActual('../../../../server/src/shared/pipes/zod-validation.pipe').ZodValidationPipe
}))
import { ForbiddenException, INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ProjectDefaultAssistantController } from './default-assistant.controller'
import { ProjectDefaultAssistantService } from './default-assistant.service'
import { XPERT_PROJECT_PERMISSION } from '../guards/project-permission.decorator'

describe('Project default assistant HTTP boundary', () => {
    let app: INestApplication, origin: string
    const projectId = '11111111-1111-4111-8111-111111111111'
    const assistantId = '22222222-2222-4222-8222-222222222222'
    const service = { get: jest.fn(), set: jest.fn() }
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [ProjectDefaultAssistantController],
            providers: [{ provide: ProjectDefaultAssistantService, useValue: service }]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        service.get.mockReset().mockResolvedValue({ assistantId })
        service.set.mockReset().mockResolvedValue({ assistantId })
    })
    afterAll(async () => app?.close())
    const put = (body: unknown, id = projectId) =>
        fetch(`${origin}/${id}/default-assistant`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        })

    it('publishes a read endpoint and management-only write with strict request validation', async () => {
        expect(Reflect.getMetadata(XPERT_PROJECT_PERMISSION, ProjectDefaultAssistantController.prototype.set)).toBe(
            AIPermissionsEnum.XPERT_PROJECT_MANAGE
        )
        expect(Reflect.getMetadata(XPERT_PROJECT_PERMISSION, ProjectDefaultAssistantController.prototype.get)).toBe(
            AIPermissionsEnum.XPERT_PROJECT_VIEW
        )
        expect(await (await fetch(`${origin}/${projectId}/default-assistant`)).json()).toEqual({ assistantId })
        expect((await put({ assistantId })).status).toBe(200)
        expect(service.set).toHaveBeenCalledWith(projectId, assistantId)
    })
    it.each([
        {},
        { assistantId: null },
        { assistantId: 9 },
        { assistantId: 'invalid' },
        { assistantId, organizationId: 'foreign' },
        { assistantId, projectId: 'foreign' }
    ])('rejects invalid selection %j before executing', async (body) => {
        expect((await put(body)).status).toBe(400)
        expect(service.set).not.toHaveBeenCalled()
    })
    it('rejects malformed routes and preserves domain authorization errors', async () => {
        expect((await put({ assistantId }, 'invalid')).status).toBe(400)
        expect(service.set).not.toHaveBeenCalled()
        service.set.mockRejectedValue(new ForbiddenException('Manager required'))
        const denied = await put({ assistantId })
        expect(denied.status).toBe(403)
        expect(await denied.json()).toMatchObject({ message: 'Manager required' })
    })
})
