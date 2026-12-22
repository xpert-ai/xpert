jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import type { INestApplication } from '@nestjs/common'
import { ProjectSetupController } from './project-setup.controller'
import { ProjectPipelineSetupService } from './project-setup.service'
import {
    XpertProjectAuthGuard,
    XpertProjectFeatureGuard,
    XpertProjectPermissionGuard,
    XpertProjectGuard
} from '../../guards'
import { projectDirectory } from './project-directory'
import { configurationId, setupId } from './setup-selection'

describe('interactive project setup', () => {
    let app: INestApplication, base: string
    const setup = {
        options: jest.fn().mockResolvedValue({}),
        preview: jest.fn().mockResolvedValue({}),
        apply: jest.fn().mockResolvedValue({}),
        create: jest.fn().mockResolvedValue({})
    }
    const project = randomUUID(),
        entryXpertId = randomUUID(),
        requestId = randomUUID()
    const projectType = { applicationKey: 'sample:application', projectTypeKey: 'coding' }
    const choice = { sopKey: 'demo@1', contributionKey: 'demo', templateRef: 'demo@1.0' }
    const existing = {
        projectType,
        entryXpertId,
        choice,
        appointmentIds: { developer: randomUUID() },
        previewDigest: 'f'.repeat(64),
        confirmInstallationLink: true
    }
    const { confirmInstallationLink, ...common } = existing
    const create = { ...common, name: 'Example', requestId, initialSettings: { parameters: {} } }
    beforeAll(async () => {
        const module = Test.createTestingModule({
            controllers: [ProjectSetupController],
            providers: [{ provide: ProjectPipelineSetupService, useValue: setup }]
        })
        for (const guard of [
            XpertProjectAuthGuard,
            XpertProjectFeatureGuard,
            XpertProjectPermissionGuard,
            XpertProjectGuard
        ])
            module.overrideGuard(guard).useValue({ canActivate: () => true })
        app = (await module.compile()).createNestApplication()
        await app.listen(0, '127.0.0.1')
        base = await app.getUrl()
    })
    afterAll(async () => {
        await app?.close()
    })
    async function post(path: string, input: unknown) {
        const response = await fetch(base + '/' + path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(input)
        })
        await response.text()
        return response.status
    }
    it('distinguishes discovery, creation and an existing project change', async () => {
        expect(await post('pipeline-setup/preview', { projectType, entryXpertId, requestId })).toBe(200)
        expect(await post(project + '/pipeline-setup/preview', { projectType })).toBe(200)
        expect(await post('pipeline-setup/create', create)).toBe(201)
        expect(await post(project + '/pipeline-setup/apply', existing)).toBe(200)
        expect(setup.apply).toHaveBeenCalledWith(project, existing)
    })
    it('accepts only a project type for discovery and verifies directory fields on preview and creation', async () => {
        expect(await post('pipeline-setup/options', { projectType })).toBe(200)
        expect(setup.options).toHaveBeenCalledWith(projectType)
        const details = { description: 'Project goal', managementMode: 'advanced' }
        const input = { projectType, requestId, entryXpertId, ...details }
        expect(await post('pipeline-setup/preview', input)).toBe(200)
        expect(setup.preview).toHaveBeenCalledWith(input)
        expect(await post('pipeline-setup/create', { ...create, ...details })).toBe(201)
        expect(setup.create).toHaveBeenCalledWith({ ...create, ...details })
    })
    it.each([
        ['pipeline-setup/options', { projectType, organizationId: randomUUID() }],
        ['pipeline-setup/create', { ...create, managementMode: 'admin' }],
        ['pipeline-setup/preview', { projectType, entryXpertId, requestId, description: 'x'.repeat(4001) }],
        ['pipeline-setup/preview', { projectType, requestId }],
        ['pipeline-setup/create', { ...create, projectId: project }],
        ['pipeline-setup/create', { ...create, choice: { ...choice, sopKey: 'demo@0' } }],
        ['pipeline-setup/create', { ...create, initialSettings: { parameters: {}, appointmentIds: {} } }],
        ['pipeline-setup/create', { ...create, previewDigest: 'invalid' }],
        [project + '/pipeline-setup/preview', { projectType, requestId }],
        [project + '/pipeline-setup/apply', { ...existing, xpertIds: [] }],
        [project + '/pipeline-setup/apply', common]
    ] as const)('rejects mixed input at %s', async (path, input) => {
        expect(await post(path, input)).toBe(400)
    })
    it('separates actor scopes and binding identifiers', () => {
        const actor = { userId: randomUUID(), tenantId: randomUUID(), organizationId: randomUUID() }
        const project = setupId(actor, requestId)
        expect(setupId(actor, requestId.toUpperCase())).toBe(project)
        for (const key of Object.keys(actor))
            expect(setupId({ ...actor, [key]: randomUUID() }, requestId)).not.toBe(project)
        expect(configurationId(project, requestId)).not.toBe(project)
    })
    it('supports shared entries and exact variants but rejects dangling or ambiguous metadata', () => {
        const entry = { assistant: { primary: true }, projectTypeKey: 'coding', sopKeys: ['demo@1', 'demo@2'] }
        const config = { assistantSuite: { standaloneAssistants: [{ key: 'launch' }] } }
        const scenarios = entry.sopKeys.map((sopKey) => ({
            sopKey,
            title: { en_US: 'Demo' },
            launchAssistant: { memberKey: 'launch' },
            targets: ['demo@1.0', 'demo@1.1'].map((templateRef) => ({ contributionKey: 'demo', templateRef }))
        }))
        const directory = { entrypoints: [entry, { ...entry, assistant: { memberKey: 'launch' } }], scenarios }
        expect(projectDirectory(directory, config, ['coding'])).toEqual(directory)
        for (const invalid of [
            { ...directory, entrypoints: [entry] },
            { ...directory, entrypoints: [entry, entry] },
            { ...directory, scenarios: [...scenarios, scenarios[0]] },
            { ...directory, installationId: project }
        ])
            expect(() => projectDirectory(invalid, config, ['coding'])).toThrow()
        expect(() => projectDirectory(directory, {}, ['coding'])).toThrow()
    })
})
