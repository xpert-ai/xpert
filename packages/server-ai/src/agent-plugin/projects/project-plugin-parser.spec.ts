import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AGENT_PROJECT_PROVIDERS } from '@xpert-ai/contracts'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { writeProjectAppFixture } from './project-app-fixture'

describe('Project application package boundary', () => {
    let root: string
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'project-plugin-'))
    })
    afterEach(() => rm(root, { recursive: true, force: true }))

    async function fixture() {
        const project = await writeProjectAppFixture(root)
        const manifest = {
            $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
            name: 'example',
            extensions: {
                xpertai: {
                    version: 3,
                    templates: [{ key: 'assistant', path: 'templates/assistant.json' }],
                    projectApps: [{ key: 'production', path: 'app/project.json' }]
                }
            }
        }
        const template = {
            team: {
                type: 'agent',
                options: {
                    workspaceScope: {
                        mode: 'project-required',
                        onMissing: 'create',
                        projectType: project.pipeline.template.projectTypes[0]
                    }
                }
            },
            nodes: Object.values(AGENT_PROJECT_PROVIDERS).map((provider) => ({
                key: provider,
                type: 'workflow',
                entity: { type: 'middleware', provider, options: { app: { key: 'production' } } }
            })),
            connections: [],
            template: {
                schemaVersion: 2,
                dependencies: {
                    skills: [{ componentKey: 'example', source: { kind: 'agent-plugin', name: 'example' } }]
                }
            }
        }
        await project.put('plugin.json', manifest)
        await project.put('templates/assistant.json', template)
        await project.put(
            'skills/example/SKILL.md',
            '---\nname: example\ndescription: Produce a deliverable.\n---\nRead the requirements.'
        )
        return { ...project, manifest, template }
    }

    it('imports a complete v3 application without executing a package module', async () => {
        await fixture()
        const plugin = await parseAgentPlugin(root)
        expect(plugin.diagnostics).toEqual([])
        expect(plugin.projectApps.map((app) => app.declaration.key)).toEqual(['production'])
    })

    it.each([1, 2])('requires v3 for Project declarations, rejecting version %s', async (version) => {
        const { put, manifest } = await fixture()
        manifest.extensions.xpertai.version = version
        await put('plugin.json', manifest)
        const plugin = await parseAgentPlugin(root)
        expect(plugin.projectApps).toEqual([])
        expect(plugin.diagnostics).toContainEqual(expect.objectContaining({ code: 'invalid_extension' }))
    })

    it('rejects a template pointing at a different Project type while retaining valid components', async () => {
        const { put, template } = await fixture()
        template.team.options.workspaceScope.projectType.projectTypeKey = 'different'
        await put('templates/assistant.json', template)
        const plugin = await parseAgentPlugin(root)
        expect(plugin.projectApps).toEqual([])
        expect(plugin.templates).toHaveLength(1)
        expect(plugin.skills).toHaveLength(1)
        expect(plugin.diagnostics).toContainEqual(
            expect.objectContaining({ code: 'invalid_project_app', component: 'app/project.json' })
        )
    })

    it.each(['provider', 'skill'])('rejects a missing required %s in the entry template', async (missing) => {
        const { put, template } = await fixture()
        if (missing === 'provider') template.nodes.pop()
        else template.template.dependencies.skills[0].source.name = 'another-package'
        await put('templates/assistant.json', template)
        const plugin = await parseAgentPlugin(root)
        expect(plugin.projectApps).toEqual([])
        expect(plugin.diagnostics).toContainEqual(expect.objectContaining({ code: 'invalid_project_app' }))
    })
})
