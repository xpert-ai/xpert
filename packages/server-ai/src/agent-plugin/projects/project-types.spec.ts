import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import JSZip from 'jszip'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { extractPortableZip } from '../packages/agent-plugin-source'

describe('standalone Agent Plugin Project types', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'agent-project-types-'))
    })
    afterEach(() => rm(root, { recursive: true, force: true }))
    const manifest = (projectTypes: object[], version = 3) => ({
        $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
        name: 'research-workspace',
        version: '1.0.0',
        extensions: { xpertai: { version, projectTypes } }
    })
    async function parse(value: object) {
        await writeFile(join(root, 'plugin.json'), JSON.stringify(value))
        return parseAgentPlugin(root)
    }

    it('imports a ZIP containing only plugin.json and defaults to the ordinary Project lifecycle', async () => {
        const zip = new JSZip().file('plugin.json', JSON.stringify(manifest([{ key: 'research', title: 'Research' }])))
        await extractPortableZip(await zip.generateAsync({ type: 'nodebuffer' }), root)
        const plugin = await parseAgentPlugin(root)
        expect(plugin.diagnostics).toEqual([])
        expect(plugin.extension.projectTypes).toEqual([
            { key: 'research', title: 'Research', binding: { kind: 'project' } }
        ])
        expect(plugin.projectApps).toEqual([])
        expect(plugin.templates).toEqual([])
        expect(plugin.skills).toEqual([])
        expect(plugin.servers).toEqual([])
    })
    it('keeps independent types when an optional Project application fails validation', async () => {
        const input = manifest([{ key: 'research', title: { en_US: 'Research', zh_Hans: '调研项目' } }])
        const plugin = await parse({
            ...input,
            extensions: {
                xpertai: {
                    ...input.extensions.xpertai,
                    projectApps: [{ key: 'production', path: 'missing.json' }]
                }
            }
        })
        expect(plugin.extension.projectTypes).toHaveLength(1)
        expect(plugin.projectApps).toEqual([])
        expect(plugin.diagnostics).toContainEqual(expect.objectContaining({ code: 'invalid_project_app' }))
    })
    it.each([1, 2])('rejects Project types under extension version %s', async (version) => {
        expect((await parse(manifest([{ key: 'research', title: 'Research' }], version))).diagnostics).toContainEqual(
            expect.objectContaining({ code: 'invalid_extension' })
        )
    })
    it.each(
        [
            [{ key: 'research', title: 'Research', binding: { kind: 'entity', providerKey: 'arbitrary' } }],
            [{ key: 'research', title: 'Research', pipeline: 'pipeline.json' }],
            [{ key: 'research', title: '' }],
            [{ key: 'invalid/key', title: 'Research' }],
            [
                { key: 'research', title: 'Research' },
                { key: 'research', title: 'Duplicate' }
            ]
        ].map((types) => ({ types }))
    )('rejects unsupported or duplicate declarations: $types', async ({ types }) => {
        expect((await parse(manifest(types))).diagnostics).toContainEqual(
            expect.objectContaining({ code: 'invalid_extension' })
        )
    })
})
