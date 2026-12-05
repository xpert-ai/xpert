import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { parseProjectApp } from './project-app-parser'
import { writeProjectAppFixture } from './project-app-fixture'
import { agentProjectDescriptors } from './project-app-descriptors'

describe('file-only Project application import', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'project-app-'))
    })
    afterEach(() => rm(root, { recursive: true, force: true }))
    it('uses the existing Pipeline checker and only fixed host adapters', async () => {
        await writeProjectAppFixture(root)
        const app = await parseProjectApp(root, 'app/project.json')
        expect(checkProjectPipelineConfiguration(app.configuration, agentProjectDescriptors).issues).toEqual([])
        expect(app.document.maxBytes).toBe(65536)
    })
    it('accepts a document declaration without a directory, template or input schema', async () => {
        const { put } = await writeProjectAppFixture(root)
        await put('app/document.json', { schemaVersion: 1, title: 'Requirements' })
        const app = await parseProjectApp(root, 'app/project.json')
        expect(app.document).toEqual({ schemaVersion: 1, title: 'Requirements', maxBytes: 65536 })
        expect(app).not.toHaveProperty('metadataSchema')
    })
    it('rejects arbitrary operation registration', async () => {
        const { put, pipeline } = await writeProjectAppFixture(root)
        await put('app/pipeline.json', {
            ...pipeline,
            template: {
                ...pipeline.template,
                nodes: pipeline.template.nodes.map((node, index) =>
                    index ? node : { ...node, operationRef: 'package.javascript@1' }
                )
            }
        })
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow('PROJECT_APP_STAGE_ADAPTER_UNSUPPORTED')
    })
    it('rejects path traversal and symlink escapes', async () => {
        const { put, app } = await writeProjectAppFixture(root)
        app.document = '../document.json'
        await put('app/project.json', app)
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow('PACKAGE_RELATIVE_PATH_REQUIRED')
        app.document = 'app/escape.json'
        await symlink('/etc/hosts', join(root, app.document))
        await put('app/project.json', app)
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow('escapes plugin root')
    })
    it('rejects missing or ambiguous delivery filenames', async () => {
        const { put, app } = await writeProjectAppFixture(root)
        await put('app/project.json', { ...app, delivery: { ...app.delivery, primaryFile: 'missing.mp4' } })
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow('PROJECT_APP_DELIVERY_FILE_UNDECLARED')
        await put('app/project.json', { ...app, delivery: { ...app.delivery, downloadFiles: ['absent.md'] } })
        await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow('PROJECT_APP_DELIVERY_FILE_AMBIGUOUS')
    })
    it.each([{ files: ['../escape.mp4'] }, { files: ['nested/file.mp4'] }, { files: ['video.mp4', 'video.mp4'] }])(
        'rejects unsafe or duplicate output names %p',
        async ({ files }) => {
            const { put, app } = await writeProjectAppFixture(root)
            await put('app/project.json', {
                ...app,
                stages: { ...app.stages, produce: { ...app.stages.produce, files } }
            })
            await expect(parseProjectApp(root, 'app/project.json')).rejects.toThrow()
        }
    )
    it('accepts stage instructions and filenames without output schemas or verdict pointers', async () => {
        await writeProjectAppFixture(root)
        const app = await parseProjectApp(root, 'app/project.json')
        expect(app.declaration.stages.produce.files).toEqual(['video.mp4'])
        expect(app).not.toHaveProperty('resultSchemas')
        expect(app).not.toHaveProperty('receiptSchemas')
    })
})
