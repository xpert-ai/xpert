import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseAgentPlugin } from '../packages/agent-plugin-parser'
import { portablePackageDigest } from '../packages/portable-package-files'
import { AgentPluginPackage } from '../persistence/agent-plugin.entity'
import { importedPluginBinding } from '../catalog/installed-plugin-catalog'
import { ListAgentPluginApplicationsHandler } from './queries/handlers/list-applications.handler'
import { ListAgentPluginApplicationsQuery } from './queries/list-applications.query'
import { AgentPluginTemplateService } from '../templates/agent-plugin-template.handler'
import { applicationToolsetDependencies } from '../../plugin-resource/application-toolsets/toolset-requirements'
import { applicationTemplateId } from '../../plugin-resource/application/application-template-id'

jest.mock('../persistence/agent-plugin.entity', () => ({
    AgentPluginPackage: class {},
    AgentResourceBinding: class {}
}))
jest.mock('../installations/agent-plugin-installations.service', () => ({ AgentPluginInstallationsService: class {} }))

describe('file-package App discovery', () => {
    let root: string
    const config = {
        scope: ['personal', 'organization'],
        assistantTemplateKey: 'assistant',
        workspace: { mode: 'dedicated', name: 'Video studio' },
        modelRequirements: { primary: true },
        presentation: { tagline: { en_US: 'Make a video', zh_Hans: '制作视频' } }
    }
    async function manifest(appConfig: unknown = config, version = 3, icon?: string) {
        await writeFile(
            join(root, 'plugin.json'),
            JSON.stringify({
                $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json',
                name: 'example',
                version: '1.0.0',
                extensions: {
                    xpertai: {
                        version,
                        role: 'assistant',
                        interface: icon ? { icon } : undefined,
                        appConfig,
                        templates: [{ key: 'assistant', path: 'templates/assistant.json' }]
                    }
                }
            })
        )
    }
    async function fixture() {
        const pkg = Object.assign(new AgentPluginPackage(), {
            id: 'package',
            rootPath: root,
            descriptor: await parseAgentPlugin(root),
            digest: await portablePackageDigest(root, true)
        })
        const binding = importedPluginBinding(pkg)
        const installations = { installedCatalog: jest.fn().mockResolvedValue([{ pkg, binding }]) }
        return { pkg, binding, installations, handler: new ListAgentPluginApplicationsHandler(installations as never) }
    }
    beforeEach(async () => {
        root = await mkdtemp(join(tmpdir(), 'agent-app-'))
        await mkdir(join(root, 'templates'))
        await writeFile(
            join(root, 'templates/assistant.json'),
            JSON.stringify({
                team: { name: 'Assistant', type: 'agent' },
                nodes: [],
                connections: [],
                template: { schemaVersion: 2 }
            })
        )
        await manifest()
    })
    afterEach(() => rm(root, { recursive: true, force: true }))

    it('validates both integration declarations and rejects invalid or duplicate trimmed keys', async () => {
        const reader = {
            kind: 'document-transformer',
            key: 'reader',
            label: 'Reader',
            fileTypes: ['pdf'],
            providesImageText: true
        }
        const data = {
            kind: 'integration',
            key: 'data',
            label: 'Data',
            provider: ['first', 'second'],
            features: ['knowledge'],
            optional: true
        }
        await manifest({ ...config, systemIntegrations: [{ ...reader, key: ' reader ' }, data] })
        expect((await parseAgentPlugin(root)).appConfig?.systemIntegrations).toEqual([reader, data])
        const library = { key: 'docs', name: 'Documents', permission: 'private' }
        for (const documentTransformers of [
            { pdf: 'reader' },
            { PDF: 'reader' },
            { pdf: 'data' },
            { docx: 'reader' },
            { pdf: 'unknown' }
        ]) {
            await manifest({
                ...config,
                knowledgebases: [{ ...library, documentTransformers }],
                systemIntegrations: [reader, data]
            })
            expect(Boolean((await parseAgentPlugin(root)).appConfig)).toBe(documentTransformers.pdf === 'reader')
        }
        for (const bad of [
            { ...reader, key: ' ' },
            { ...reader, key: 'a'.repeat(65) },
            { ...reader, fileTypes: [] },
            { ...reader, providesImageText: 'true' },
            { ...data, features: ['invalid'] },
            { ...data, key: ' reader ' },
            { ...data, integrationId: 'external' }
        ]) {
            await manifest({ ...config, systemIntegrations: [reader, bad] })
            expect((await parseAgentPlugin(root)).appConfig).toBeUndefined()
        }
    })

    it('accepts portable notification channels and rejects embedded credentials', async () => {
        await manifest({ ...config, notifications: { channels: ['lark', 'email', 'acme.webhook'] } })
        const { pkg } = await fixture()
        expect(pkg.descriptor.appConfig?.notifications?.channels).toEqual(['lark', 'email', 'acme.webhook'])
        await manifest({
            ...config,
            notifications: { channels: ['lark'], integrationId: 'deployment-id', secret: 'forbidden' }
        })
        expect((await parseAgentPlugin(root)).appConfig).toBeUndefined()
    })

    it('exposes an App without any Project, Pipeline or native module and attaches it to its template', async () => {
        const { handler, installations, pkg } = await fixture()
        expect(pkg.descriptor.diagnostics).toEqual([])
        const apps = await handler.execute(new ListAgentPluginApplicationsQuery())
        expect(apps).toMatchObject([
            {
                source: 'agent-plugin',
                templateId: 'agent-plugin/example/assistant',
                pluginVersion: pkg.digest,
                application: {
                    id: 'agent-plugin/example:example',
                    scope: 'personal',
                    config: { workspace: { sharing: 'private' } }
                }
            }
        ])
        const templates = new AgentPluginTemplateService(installations as never)
        expect((await templates.templates(undefined, 'zh-Hans', true))[0].application).toEqual(apps[0].application)
        const [template] = await templates.templates(applicationTemplateId(apps[0].application, 'assistant'))
        expect(template.application).toEqual(apps[0].application)
        expect(applicationToolsetDependencies(apps[0].application, [template])).toEqual([])
        expect(() =>
            applicationToolsetDependencies(apps[0].application, [{ ...template, id: 'agent-plugin/other/assistant' }])
        ).toThrow()
    })

    it.each([
        { ...config, assistantTemplateKey: 'missing' },
        { ...config, assistantTemplateKey: 'other/assistant' },
        { ...config, assistantSuite: {} },
        { ...config, tenantId: 'injected' },
        { ...config, scope: 'tenant' },
        { ...config, workspace: { mode: 'dedicated', name: 'Open', sharing: 'organization' } },
        { ...config, presentation: { screenshots: ['../secret.png'] } },
        { ...config, presentation: { screenshots: ['https://user:token@example.com/image.png'] } }
    ])('isolates invalid App declarations and retains the Assistant template (%j)', async (invalid) => {
        await manifest(invalid)
        const parsed = await parseAgentPlugin(root)
        expect(parsed.appConfig).toBeUndefined()
        expect(parsed.extension.appConfig).toBeUndefined()
        expect(parsed.templates).toHaveLength(1)
        expect(parsed.diagnostics).toContainEqual(expect.objectContaining({ code: 'invalid_app_config' }))
    })

    it('requires v3 and validates local screenshot files at import', async () => {
        await manifest(config, 2)
        expect((await parseAgentPlugin(root)).diagnostics[0].code).toBe('invalid_app_config')
        await manifest({ ...config, presentation: { screenshots: ['missing.png'] } })
        expect((await parseAgentPlugin(root)).appConfig).toBeUndefined()
        await symlink('/etc/passwd', join(root, 'outside.png'))
        await manifest({ ...config, presentation: { screenshots: ['outside.png'] } })
        expect((await parseAgentPlugin(root)).appConfig).toBeUndefined()
    })

    it('uses the scoped installation catalog and excludes disabled or unmatched packages', async () => {
        const { handler, installations, binding } = await fixture()
        const target = { pluginName: 'agent-plugin/example', appName: 'example' }
        const result = await handler.execute(new ListAgentPluginApplicationsQuery('organization', false, target))
        expect(installations.installedCatalog).toHaveBeenCalledWith(undefined, 'example')
        expect(result[0].application.scope).toBe('organization')
        binding.enabled = false
        expect(await handler.execute(new ListAgentPluginApplicationsQuery())).toEqual([])
        binding.enabled = true
        expect(
            await handler.execute(
                new ListAgentPluginApplicationsQuery(undefined, false, { ...target, appName: 'another' })
            )
        ).toEqual([])
    })

    it('resolves package screenshots without exposing storage paths and rejects tampered packages on use', async () => {
        await writeFile(join(root, 'cover.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
        const icon =
            'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')
        await manifest({ ...config, presentation: { screenshots: ['cover.svg'] } }, 3, icon)
        const { handler, installations } = await fixture()
        const target = { pluginName: 'agent-plugin/example', appName: 'example' }
        const result = await handler.execute(new ListAgentPluginApplicationsQuery(undefined, true, target))
        expect(result[0].application.config.presentation.screenshots[0]).toMatch(/^data:image\/svg\+xml;base64,/)
        expect(result[0].application.icon).toEqual({ type: 'image', value: icon })
        const templates = new AgentPluginTemplateService(installations as never)
        expect((await templates.templates(undefined, undefined, true))[0].application.icon).toEqual({
            type: 'image',
            value: icon
        })
        expect(JSON.stringify(result)).not.toContain(root)
        await writeFile(join(root, 'cover.svg'), 'tampered')
        expect(await handler.execute(new ListAgentPluginApplicationsQuery())).toEqual([])
        await expect(
            handler.execute(new ListAgentPluginApplicationsQuery(undefined, true, target))
        ).rejects.toMatchObject({ status: 409 })
    })
})
