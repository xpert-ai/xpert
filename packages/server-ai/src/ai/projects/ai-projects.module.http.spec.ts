jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
// Keep the real AI route graph and replace the domain module before its workers load.
jest.mock('../../xpert-project/project.module', () => ({ XpertProjectModule: class XpertProjectModule {} }))
import { randomUUID } from 'node:crypto'
import { ForbiddenException, type INestApplication, Module } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { ViewExtensionService } from '@xpert-ai/server-core'
import { GENERAL_PROJECT_TYPE, WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND, UserType } from '@xpert-ai/contracts'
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

const projectApplication = { available: jest.fn(), get: jest.fn(), create: jest.fn() }
const types = { list: jest.fn(), applicationAssistants: jest.fn() }
const views = { listSlotViews: jest.fn() }
const setup = { preview: jest.fn() }
const permissions = {
    canActivate: jest.fn().mockResolvedValue(true),
    assertPermission: jest.fn().mockResolvedValue(true)
}
const providers = [
    { provide: ViewExtensionService, useValue: views },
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

    const xpertId = randomUUID()
    const projectType = { applicationKey: 'demo:app', projectTypeKey: 'sample' }
    const application = { xpertIds: [xpertId], projectType, name: '  Example  ' }
    const create = (input: object, query = '?entryXpertId=' + xpertId) =>
        fetch(origin + '/api/ai/projects' + query, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(input)
        })

    it('limits the team and creation response to public fields and rechecks the declared View', async () => {
        const assistants = [{ id: xpertId, name: 'Entry' }]
        const team = { projectType, assistants, installationId: 'internal' }
        types.applicationAssistants.mockResolvedValue(team)
        views.listSlotViews.mockResolvedValue([
            { key: 'sample', clientCommands: [{ key: WORKBENCH_PROJECT_CREATE_FROM_APP_COMMAND }] }
        ])
        projectApplication.create.mockResolvedValue({ id: projectId, name: 'Example', status: 'active', owner: actor })
        const url = origin + '/api/ai/projects/assistants?xpertId=' + xpertId + '&viewKey=sample'
        expect(await (await fetch(url)).json()).toEqual({ projectType, assistants })
        expect(types.applicationAssistants).toHaveBeenCalledWith(xpertId, 'preview')
        const submit = (type = projectType) =>
            create({ ...application, projectType: type }, '?entryXpertId=' + xpertId + '&viewKey=sample')
        views.listSlotViews.mockResolvedValueOnce([])
        expect((await submit()).status).toBe(403)
        expect(projectApplication.create).not.toHaveBeenCalled()
        expect(await (await submit()).json()).toEqual({ id: projectId, name: 'Example', status: 'active' })
        expect(types.applicationAssistants).toHaveBeenLastCalledWith(xpertId, [xpertId])
        expect(projectApplication.create).toHaveBeenCalledWith(
            { name: 'Example', projectType, xpertIds: [xpertId] },
            'internal'
        )
        expect((await submit({ ...projectType, projectTypeKey: 'forged' })).status).toBe(409)
        expect(projectApplication.create).toHaveBeenCalledTimes(1)
    })

    it('keeps General for unclassified Assistants and does not silently replace an App', async () => {
        types.list.mockResolvedValue({ items: [] })
        projectApplication.create.mockResolvedValue({ id: projectId })
        const url = origin + '/api/ai/projects/types?purpose=creation&xpertId=' + xpertId
        expect(await (await fetch(url)).json()).toEqual({ items: [] })
        const input = { xpertIds: [xpertId], name: 'New', projectType: GENERAL_PROJECT_TYPE }
        expect((await create(input)).status).toBe(201)
        expect(projectApplication.create).toHaveBeenCalledWith({
            name: 'New',
            xpertIds: [xpertId],
            projectType: GENERAL_PROJECT_TYPE
        })
        types.list.mockResolvedValue({ items: [], defaultProjectType: projectType })
        expect((await create(input)).status).toBe(409)
        expect(projectApplication.create).toHaveBeenCalledTimes(1)
    })

    it('checks both organization permissions before a manual write and rejects an unrelated Assistant', async () => {
        const input = { name: 'New', xpertIds: [xpertId], projectType: GENERAL_PROJECT_TYPE }
        permissions.assertPermission.mockResolvedValueOnce(true).mockRejectedValueOnce(new ForbiddenException())
        expect((await create(input)).status).toBe(403)
        types.list.mockResolvedValue({ items: [] })
        expect((await create({ ...input, xpertIds: [randomUUID()] })).status).toBe(409)
        expect(projectApplication.create).not.toHaveBeenCalled()
    })

    it('preserves existing creates and rejects invalid manual scope', async () => {
        const input = { name: 'Existing', xpertIds: [xpertId] }
        projectApplication.create.mockResolvedValue({ id: projectId })
        expect((await create(input, '')).status).toBe(201)
        expect(projectApplication.create).toHaveBeenCalledWith(input)
        for (const query of [
            '?entryXpertId=invalid',
            '?viewKey=forged',
            '?entryXpertId=' + xpertId + '&projectId=' + projectId
        ]) {
            expect((await create(input, query)).status).toBe(400)
        }
        expect(projectApplication.create).toHaveBeenCalledTimes(1)
    })

    it.each([
        { name: ' ' },
        { xpertIds: [] },
        { kind: 'general' },
        { projectId },
        { installationId: 'other' },
        { xpertId: 'invalid' }
    ])('rejects invalid or client-owned scope before creation %#', async (fields) => {
        expect((await create({ ...application, ...fields })).status).toBe(400)
        expect(projectApplication.create).not.toHaveBeenCalled()
    })

    it.each(['types', 'available', 'assistants'])('requires authentication before forwarding %s', async (route) => {
        jest.mocked(XpertProjectAuthGuard.prototype.canActivate).mockResolvedValue(false)
        expect((await fetch(origin + '/api/ai/projects/' + route)).status).toBe(403)
        expect(types.list).not.toHaveBeenCalled()
        expect(projectApplication.available).not.toHaveBeenCalled()
    })
})
