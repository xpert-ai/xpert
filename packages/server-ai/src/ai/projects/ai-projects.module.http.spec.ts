jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
// Keep the real AI route graph and replace the domain module before its workers load.
jest.mock('../../xpert-project/project.module', () => ({ XpertProjectModule: class XpertProjectModule {} }))
import { randomUUID } from 'node:crypto'
import { type INestApplication, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectGuard,
    XpertProjectPermissionGuard
} from '../../xpert-project/guards'
import { ProjectPipelineCatalogService } from '../../xpert-project/pipeline/configuration/pipeline-catalog.service'
import { ProjectPipelineSetupService } from '../../xpert-project/pipeline/setup/project-setup.service'
import { ProjectApplicationService } from '../../xpert-project/services/project-application.service'
import { XpertProjectModule } from '../../xpert-project/project.module'
import { XpertProjectTypeService } from '../../xpert-project/services/project-type.service'
import { AIProjectsModule } from './ai-projects.module'

const projectApplication = { available: jest.fn(), get: jest.fn() }
const types = { list: jest.fn() }
const setup = { preview: jest.fn() }
const permissions = {
    canActivate: jest.fn().mockResolvedValue(true),
    assertPermission: jest.fn().mockResolvedValue(true)
}
const providers = [
    { provide: ProjectApplicationService, useValue: projectApplication },
    { provide: XpertProjectTypeService, useValue: types },
    { provide: ProjectPipelineSetupService, useValue: setup },
    { provide: ProjectPipelineCatalogService, useValue: {} },
    { provide: XpertProjectPermissionGuard, useValue: permissions },
    { provide: XpertProjectFeatureGuard, useValue: { canActivate: () => true } }
]

@Module({ providers, exports: providers.map(({ provide }) => provide) })
class ProjectFixtureModule {}

describe('AI project routes', () => {
    let app: INestApplication
    let origin: string
    const projectId = randomUUID()
    const actor = { type: UserType.USER, id: randomUUID(), tenantId: randomUUID() }

    beforeAll(async () => {
        const module = await Test.createTestingModule({ imports: [AIProjectsModule] })
            .overrideModule(XpertProjectModule)
            .useModule(ProjectFixtureModule)
            .overrideGuard(XpertProjectGuard)
            .useValue({ canActivate: () => true })
            .compile()
        app = module.createNestApplication({ logger: false })
        app.setGlobalPrefix('api')
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })

    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(XpertProjectAuthGuard.prototype, 'canActivate').mockResolvedValue(true)
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(actor.tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(randomUUID())
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actor.id)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(actor)
    })
    afterEach(() => jest.restoreAllMocks())
    afterAll(async () => app?.close())

    it('resolves static project routes before the project ID and keeps the AI prefix', async () => {
        types.list.mockResolvedValue({ items: ['coding'] })
        projectApplication.available.mockResolvedValue({ items: [projectId] })
        projectApplication.get.mockResolvedValue({ id: projectId })
        const projects = origin + '/api/ai/projects/'
        expect(await (await fetch(projects + 'types')).json()).toEqual({ items: ['coding'] })
        expect(await (await fetch(projects + 'available')).json()).toEqual({ items: [projectId] })
        expect(await (await fetch(projects + projectId)).json()).toEqual({ id: projectId })
        expect(projectApplication.get).toHaveBeenCalledTimes(1)
        expect(projectApplication.get).toHaveBeenCalledWith(projectId)
        expect((await fetch(origin + '/api/projects/types')).status).toBe(404)
    })

    it('forwards setup previews under the same project route', async () => {
        const input = {
            requestId: randomUUID(),
            entryXpertId: randomUUID(),
            projectType: { applicationKey: 'demo:app', projectTypeKey: 'sample' }
        }
        setup.preview.mockResolvedValue({ scenarios: [] })
        const result = await fetch(origin + '/api/ai/projects/pipeline-setup/preview', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        })
        expect(result.status).toBe(200)
        expect(setup.preview).toHaveBeenCalledWith(expect.objectContaining(input))
    })

    it.each(['types', 'available'])('requires authentication before forwarding %s', async (route) => {
        jest.mocked(XpertProjectAuthGuard.prototype.canActivate).mockResolvedValue(false)
        expect((await fetch(origin + '/api/ai/projects/' + route)).status).toBe(403)
        expect(types.list).not.toHaveBeenCalled()
        expect(projectApplication.available).not.toHaveBeenCalled()
    })
})
