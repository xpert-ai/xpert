import { mkdtemp, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { checkProjectPipelineConfiguration } from '@xpert-ai/contracts'
import { parseProjectApp, validateProjectJsonSchema } from './project-app-parser'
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
    it.each([
        { $ref: 'https://example.com/schema' },
        { $async: true },
        { pattern: '(a+)+$' },
        { type: 'object', properties: { nested: { $dynamicRef: '#node' } } }
    ])('rejects executable or remotely resolved schema %p', (schema) => {
        expect(() => validateProjectJsonSchema(schema)).toThrow()
    })
    it('isolates schema compilation and rejects unknown validation keywords', () => {
        expect(() => validateProjectJsonSchema({ type: 'object', run: 'shell' })).toThrow()
        expect(validateProjectJsonSchema({ type: 'string', format: 'uri' })).toEqual({ type: 'string', format: 'uri' })
    })
})
