jest.mock('./template-management.service', () => ({ PipelineTemplateManagement: class {} }))
jest.mock('../publication/publication.service', () => ({ AgentPluginPublicationService: class {} }))
jest.mock('../packages/agent-plugin.service', () => ({ requireResourceAdmin: jest.fn() }))
jest.mock('i18next', () => ({ t: (key: string) => key }))
import { ConflictException, ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { PipelineTemplateManagementController } from './template-management.controller'
import { PipelineTemplateManagement } from './template-management.service'
import { AgentPluginPublicationService } from '../publication/publication.service'
import { requireResourceAdmin } from '../packages/agent-plugin.service'

describe('Pipeline template management HTTP boundary', () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const target = { projectId: randomUUID(), xpertId: randomUUID() }
    const reference = {
        kind: 'pipeline_template',
        bindingId: randomUUID(),
        version: '1',
        digest: 'a'.repeat(64),
        key: 'coding',
        contentDigest: 'b'.repeat(64)
    }
    const requestId = randomUUID()
    const management = { list: jest.fn(), projects: jest.fn(), file: jest.fn(), copy: jest.fn(), actor: () => actor }
    const publications = { validate: jest.fn(), publish: jest.fn(), status: jest.fn() }
    const requests = {
        file: { reference, path: 'pipeline.json' },
        copy: { reference, ...target, directory: 'sops/copy' },
        validate: { ...target, directory: 'sops/copy' },
        publish: { ...target, directory: 'sops/copy', requestId },
        publication: { ...target, requestId }
    }
    let app: INestApplication, origin: string
    const request = (route: string, body: object) =>
        fetch(`${origin}/agent-plugins/pipelines/${route}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body)
        })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [PipelineTemplateManagementController],
            providers: [
                { provide: PipelineTemplateManagement, useValue: management },
                { provide: AgentPluginPublicationService, useValue: publications }
            ]
        }).compile()
        app = module.createNestApplication({ logger: false })
        await app.listen(0, '127.0.0.1')
        origin = await app.getUrl()
    })
    beforeEach(() => {
        jest.resetAllMocks()
        for (const method of [
            management.list,
            management.projects,
            management.file,
            management.copy,
            publications.validate,
            publications.publish,
            publications.status
        ])
            method.mockResolvedValue({ ok: true })
    })
    afterAll(async () => app?.close())

    it('routes list, destinations, verified file reads and copies to their authorized services', async () => {
        for (const route of ['', '/projects'])
            expect((await fetch(`${origin}/agent-plugins/pipelines${route}`)).status).toBe(200)
        expect(management.list).toHaveBeenCalledTimes(1)
        expect(management.projects).toHaveBeenCalledTimes(1)
        expect((await request('file', requests.file)).status).toBe(201)
        expect(management.file).toHaveBeenCalledWith(reference, 'pipeline.json')
        expect((await request('copy', requests.copy)).status).toBe(201)
        expect(management.copy).toHaveBeenCalledWith(requests.copy)
    })
    it('binds validate, publish and receipt lookup to the trusted actor and exact publication request', async () => {
        const scope = { context: { projectId: target.projectId, actor }, xpertId: target.xpertId }
        expect((await request('validate', requests.validate)).status).toBe(201)
        expect(publications.validate).toHaveBeenCalledWith(scope, 'sops/copy')
        const expectedDigest = 'c'.repeat(64)
        expect((await request('publish', { ...requests.publish, expectedDigest })).status).toBe(201)
        expect(publications.publish).toHaveBeenCalledWith(scope, { directory: 'sops/copy', requestId, expectedDigest })
        expect((await request('publication', requests.publication)).status).toBe(201)
        expect(publications.status).toHaveBeenCalledWith(scope, requestId)
        expect(requireResourceAdmin).toHaveBeenCalledTimes(3)
    })
    it.each(Object.entries(requests))('rejects injected authority at the %s HTTP boundary', async (route, body) => {
        for (const extra of [{ tenantId: randomUUID() }, { organizationId: randomUUID() }, { actor }]) {
            const response = await request(route, { ...body, ...extra })
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({
                message: 'server-ai:Error.ProjectPipelineConfigurationInvalid'
            })
        }
        expect(requireResourceAdmin).not.toHaveBeenCalled()
        for (const method of [
            management.file,
            management.copy,
            publications.validate,
            publications.publish,
            publications.status
        ])
            expect(method).not.toHaveBeenCalled()
    })
    it.each([
        ['file', { ...requests.file, path: '../outside' }],
        ['file', { ...requests.file, reference: { ...reference, contentDigest: 'bad' } }],
        ['copy', { ...requests.copy, directory: '/outside' }],
        ['copy', { ...requests.copy, xpertId: 'bad' }],
        ['validate', { ...requests.validate, directory: '../outside' }],
        ['validate', { ...requests.validate, projectId: 'bad' }],
        ['publish', { ...requests.publish, directory: '../outside' }],
        ['publish', { ...requests.publish, requestId: 'bad' }],
        ['publish', { ...requests.publish, expectedDigest: 'bad' }],
        ['publication', { ...requests.publication, requestId: 'bad' }],
        ['publication', { ...requests.publication, directory: 'sops/copy' }]
    ])('rejects malformed %s input before dispatch', async (route: string, body: object) => {
        expect((await request(route, body)).status).toBe(400)
        for (const method of [
            management.file,
            management.copy,
            publications.validate,
            publications.publish,
            publications.status
        ])
            expect(method).not.toHaveBeenCalled()
    })
    it.each(['validate', 'publish', 'publication'] as const)(
        'requires administrator access before %s',
        async (route) => {
            jest.mocked(requireResourceAdmin).mockImplementation(() => {
                throw new ForbiddenException('denied')
            })
            expect((await request(route, requests[route])).status).toBe(403)
            for (const method of Object.values(publications)) expect(method).not.toHaveBeenCalled()
        }
    )
    it('preserves service authorization and edited-destination conflicts', async () => {
        management.file.mockRejectedValue(new ForbiddenException('denied'))
        expect((await request('file', requests.file)).status).toBe(403)
        management.copy.mockRejectedValue(new ConflictException('edited destination'))
        const response = await request('copy', requests.copy)
        expect(response.status).toBe(409)
        expect(await response.json()).toMatchObject({ message: 'edited destination' })
    })
})
