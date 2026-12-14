// Portable discovery is intentionally separate from the native Xpert module loader.
// Validate locally, contain real paths, and isolate component failures per spec 1.0.0.
import Ajv from 'ajv/dist/2020'
import addFormats from 'ajv-formats'
import { readFile, readdir, stat } from 'node:fs/promises'
import { containedPath } from './agent-plugin-path'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod/v3'
import type {
    AgentPluginAppConfig,
    AgentPluginDiagnostic,
    AgentPluginXpertExtension,
    TXpertTemplate
} from '@xpert-ai/contracts'
import { agentPluginAppConfigSchema } from '../applications/agent-plugin-app-config.schema'
import manifestSchema from './schemas/plugin.schema'
import mcpSchema from './schemas/mcp.schema'
import { parseAgentPluginCommands } from '../commands/agent-plugin-commands.schema'
import { agentPluginConnectorsSchema } from '../connectors/agent-plugin-connector.schema'
import { normalizeAssistantTemplate } from '../../xpert-template/definition/normalize-assistant-template'
import {
    agentPluginFilePathSchema,
    agentPluginProjectTypeSchema,
    type IWFNMiddleware,
    type AgentProjectApp
} from '@xpert-ai/contracts'
import { parseProjectApp } from '../projects/project-app-parser'
import { parsePipelineTemplate, PipelineTemplateParseError } from '../pipeline-templates/template-parser'
import type { AgentPipelineTemplate } from '@xpert-ai/contracts'

export { containedPath } from './agent-plugin-path'

const ajv = new Ajv({ strict: false, allErrors: true })
addFormats(ajv)
const validateManifest = ajv.compile(manifestSchema)
ajv.addSchema(mcpSchema)
const validateServer = ajv.getSchema(`${mcpSchema.$id}#/$defs/server`)!
const presentationText = z.union([
    z.string().trim().min(1),
    z
        .object({
            en_US: z.string().trim().min(1),
            zh_Hans: z.string().trim().min(1).optional(),
            zh_Hant: z.string().trim().min(1).optional()
        })
        .strict()
])
const manifestShape = z.object({
    $schema: z.literal(manifestSchema.$id),
    name: z.string(),
    version: z.string().optional(),
    description: z.string().optional(),
    extensions: z.object({ xpertai: z.unknown().optional() }).passthrough().optional()
})
export const jsonValue: z.ZodType<import('@xpert-ai/contracts').JSONValue> = z.lazy(() =>
    z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(jsonValue)])
)
const extensionShape = z
    .object({
        version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
        pipelineTemplates: z
            .array(
                z
                    .object({
                        key: z
                            .string()
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                            .max(64),
                        path: agentPluginFilePathSchema
                    })
                    .strict()
            )
            .max(100)
            .optional(),
        projectTypes: z.array(agentPluginProjectTypeSchema).max(30).optional(),
        projectApps: z
            .array(
                z
                    .object({
                        key: z
                            .string()
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                            .max(64),
                        path: agentPluginFilePathSchema
                    })
                    .strict()
            )
            .max(30)
            .optional(),
        role: z.enum(['capability', 'assistant', 'subagent']).optional(),
        templates: z
            .array(
                z
                    .object({
                        key: z
                            .string()
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
                            .max(64),
                        path: z
                            .string()
                            .regex(/^templates\/[a-zA-Z0-9_./-]+\.(yaml|yml|json)$/)
                            .max(300),
                        category: z.string().trim().min(1).max(100).optional(),
                        presentation: z
                            .object({
                                title: presentationText.optional(),
                                description: presentationText.optional(),
                                pluginDisplayName: presentationText.optional()
                            })
                            .strict()
                            .optional()
                    })
                    .strict()
            )
            .max(100)
            .optional(),
        connectors: agentPluginConnectorsSchema.optional(),
        interface: z
            .object({
                displayName: presentationText.optional(),
                description: presentationText.optional(),
                icon: z.string().optional()
            })
            .strict()
            .optional(),
        middlewares: z
            .array(
                z
                    .object({
                        key: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
                        provider: z.string().min(1),
                        options: z.record(jsonValue).optional()
                    })
                    .strict()
            )
            .optional(),
        experts: z
            .array(z.object({ key: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), reference: z.string().min(1) }).strict())
            .optional()
    })
    .strict()
    .refine((value) => {
        const keys = [
            ...(value.middlewares ?? []),
            ...(value.experts ?? []),
            ...(value.templates ?? []),
            ...(value.projectApps ?? []),
            ...(value.pipelineTemplates ?? []),
            ...(value.projectTypes ?? [])
        ].map(({ key }) => key)
        return (
            new Set(keys).size === keys.length &&
            (value.version >= 2 || !value.templates) &&
            (value.version >= 3 || (!value.projectApps && !value.projectTypes)) &&
            (value.version >= 4 || !value.pipelineTemplates)
        )
    }, 'Extension component keys must be unique')
const remoteShape = z
    .object({ type: z.literal('streamable-http'), url: z.string(), headers: z.record(z.string()).optional() })
    .strict()
export type PortableRemoteServer = z.infer<typeof remoteShape>
export interface PortablePlugin {
    name: string
    version?: string
    description?: string
    extension?: AgentPluginXpertExtension
    skills: Array<{ key: string; description: string; path: string }>
    servers: Array<{ key: string; config: PortableRemoteServer }>
    templates?: AgentPluginXpertExtension['templates']
    /** Server-generated import snapshot. Never accepted from plugin.json. */
    templateCatalog?: { [key: string]: Pick<TXpertTemplate, 'name' | 'title' | 'description' | 'avatar' | 'type'> }
    projectApps?: AgentProjectApp[]
    pipelineTemplates?: AgentPipelineTemplate[]
    /** Validated App contribution; invalid App configuration does not disable other components. */
    appConfig?: AgentPluginAppConfig
    diagnostics: AgentPluginDiagnostic[]
}

async function readJson(root: string, path: string): Promise<unknown> {
    const file = await containedPath(root, path)
    const info = await stat(file)
    if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error('Invalid or oversized JSON file')
    return JSON.parse(await readFile(file, 'utf8'))
}

function object(value: unknown): value is { [key: string]: unknown } {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}
function absent(error: unknown) {
    return !!error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT'
}

export async function parseAgentPlugin(root: string): Promise<PortablePlugin> {
    const diagnostics: AgentPluginDiagnostic[] = []
    const report = (component: string, code: string, error: unknown) =>
        diagnostics.push({
            component,
            code,
            message: error instanceof Error ? error.message : String(error),
            ...(error instanceof PipelineTemplateParseError
                ? { issues: error.issues }
                : error instanceof z.ZodError
                  ? { issues: error.issues.map(({ code, path }) => ({ code, path: [component, ...path] })) }
                  : {})
        })
    const raw = await readJson(root, 'plugin.json')
    if (!object(raw)) throw new Error('plugin.json must be an object')
    const manifest = { ...raw }
    for (const key of Object.keys(manifest)) {
        if (!(key in manifestSchema.properties)) {
            report('manifest', 'unknown_field', `Ignoring unknown field: ${key}`)
            delete manifest[key]
        }
    }
    // Unknown namespaces are opaque, including values with client-specific shapes.
    const extensions = object(manifest.extensions) ? manifest.extensions : undefined
    const extensionNamespace = 'xpertai'
    const extension = extensions?.[extensionNamespace]
    if (manifest.extensions !== undefined && !object(manifest.extensions))
        report('manifest', 'invalid_extensions', 'Ignoring non-object extensions')
    delete manifest.extensions
    if (!validateManifest(manifest)) throw new Error(ajv.errorsText(validateManifest.errors))
    const parsed = manifestShape.parse(manifest)
    const plugin: PortablePlugin = {
        name: parsed.name,
        version: parsed.version,
        description: parsed.description,
        skills: [],
        servers: [],
        diagnostics
    }
    if (extension !== undefined) {
        const result = extensionShape.safeParse(
            object(extension)
                ? Object.fromEntries(
                      Object.entries(extension).filter(([key]) => !['commands', 'appConfig'].includes(key))
                  )
                : extension
        )
        if (result.success) plugin.extension = result.data as AgentPluginXpertExtension
        else report(extensionNamespace, 'invalid_extension', result.error)
    }
    plugin.templates = []
    for (const entry of plugin.extension?.templates ?? []) {
        try {
            if (entry.path.split('/').some((part) => part === '..' || part === '.'))
                throw new Error('Invalid template path')
            const file = await containedPath(root, entry.path)
            const info = await stat(file)
            if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error('Invalid or oversized template')
            const template = normalizeAssistantTemplate({ export_data: await readFile(file, 'utf8') })
            if (template.legacy) throw new Error('Agent Plugin templates require template.schemaVersion 2')
            const team = template.definition.team
            plugin.templateCatalog ??= {}
            plugin.templateCatalog[entry.key] = {
                name: team.name || entry.key,
                title: team.title || team.name || entry.key,
                description: team.description || '',
                avatar: team.avatar ?? null,
                type: team.type
            }
            plugin.templates.push(entry)
        } catch (error) {
            report(entry.path, 'invalid_template', error)
        }
    }
    if (plugin.extension && object(extension) && extension.appConfig !== undefined) {
        try {
            if (plugin.extension.version < 3) throw new Error('appConfig requires xpertai version 3 or later')
            const config = agentPluginAppConfigSchema.parse(extension.appConfig)
            if (!plugin.templates.some(({ key }) => key === config.assistantTemplateKey))
                throw new Error('appConfig must reference a valid template in this package')
            for (const image of config.presentation?.screenshots ?? []) {
                if (image.startsWith('https://')) continue
                const info = await stat(await containedPath(root, image))
                if (!info.isFile() || info.size > 5 * 1024 * 1024) throw new Error('Invalid or oversized App image')
            }
            plugin.appConfig = config
            plugin.extension.appConfig = config
        } catch (error) {
            report('xpertai.appConfig', 'invalid_app_config', error)
        }
    }
    try {
        const directory = await containedPath(root, 'skills')
        if (!(await stat(directory)).isDirectory()) throw new Error('skills must be a directory')
        for (const entry of await readdir(directory)) {
            const path = `skills/${entry}/SKILL.md`
            try {
                const dir = await containedPath(root, `skills/${entry}`)
                if (!(await stat(dir)).isDirectory()) continue
                const file = await containedPath(root, path)
                if (!(await stat(file)).isFile() || (await stat(file)).size > 1024 * 1024)
                    throw new Error('Invalid SKILL.md')
                const content = await readFile(file, 'utf8')
                const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(content)
                if (!frontmatter) throw new Error('Missing skill frontmatter')
                const skill = z
                    .object({
                        name: z
                            .string()
                            .min(1)
                            .max(64)
                            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
                        description: z.string().min(1).max(1024)
                    })
                    .parse(parseYaml(frontmatter[1]))
                if (skill.name !== entry) throw new Error('Skill name must match its directory')
                plugin.skills.push({ key: skill.name, description: skill.description, path })
            } catch (error) {
                if (!absent(error)) report(path, 'invalid_skill', error)
            }
        }
    } catch (error) {
        if (!absent(error)) report('skills', 'invalid_component', error)
    }
    if (plugin.extension && object(extension) && extension.commands !== undefined) {
        plugin.extension.commands = parseAgentPluginCommands(extension.commands, plugin.skills, report)
    }
    try {
        const config = await readJson(root, 'mcp.json')
        if (
            !object(config) ||
            config.$schema !== mcpSchema.$id ||
            !object(config.mcpServers) ||
            Object.keys(config).some((key) => !['$schema', 'mcpServers'].includes(key))
        )
            throw new Error('Invalid mcp.json schema or configuration')
        for (const [key, server] of Object.entries(config.mcpServers)) {
            try {
                if (!validateServer(server)) throw new Error(ajv.errorsText(validateServer.errors))
                if (!object(server)) throw new Error('Invalid server')
                if (server.type !== 'streamable-http') {
                    report(key, 'unsupported_transport', `Transport ${server.type} is not supported`)
                    continue
                }
                const remote = remoteShape.parse(server)
                const url = new URL(remote.url)
                const loopback =
                    url.hostname === 'localhost' ||
                    url.hostname === '[::1]' ||
                    /^127\.(?:\d{1,3}\.){2}\d{1,3}$/.test(url.hostname)
                if (
                    url.username ||
                    url.password ||
                    url.hash ||
                    !(url.protocol === 'https:' || (url.protocol === 'http:' && loopback))
                )
                    throw new Error(
                        'MCP requires HTTPS (HTTP allowed only on loopback) without credentials or fragment'
                    )
                const names = new Set<string>()
                for (const [name, value] of Object.entries(remote.headers ?? {})) {
                    if (
                        !/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name) ||
                        /[\r\n\0]/.test(value) ||
                        names.has(name.toLowerCase())
                    )
                        throw new Error('Invalid or duplicate MCP header')
                    if (['authorization', 'proxy-authorization', 'cookie', 'x-api-key'].includes(name.toLowerCase()))
                        throw new Error('Configure credentials through the host, not package headers')
                    names.add(name.toLowerCase())
                }
                plugin.servers.push({ key, config: remote })
            } catch (error) {
                report(key, 'invalid_server', error)
            }
        }
    } catch (error) {
        if (!absent(error)) report('mcp', 'invalid_component', error)
    }
    plugin.projectApps = []
    for (const entry of plugin.extension?.projectApps ?? []) {
        try {
            const app = await parseProjectApp(root, entry.path)
            if (
                app.declaration.key !== entry.key ||
                !plugin.templates.some((template) => template.key === app.declaration.assistantTemplateKey) ||
                !plugin.skills.some((skill) => skill.key === app.declaration.skillKey)
            )
                throw new Error('PROJECT_APP_COMPONENT_MISSING')
            const types = app.configuration.template.projectTypes
            if (
                types?.length !== 1 ||
                types[0].applicationKey !== `agent-plugin/${plugin.name}:${entry.key}` ||
                types[0].projectTypeKey !== app.declaration.projectType.key
            )
                throw new Error('PROJECT_APP_TYPE_MISMATCH')
            const entryTemplate = plugin.templates.find(
                (template) => template.key === app.declaration.assistantTemplateKey
            )
            const template = normalizeAssistantTemplate({
                export_data: await readFile(await containedPath(root, entryTemplate.path), 'utf8')
            })
            const projectType = template.definition.team.options?.workspaceScope?.projectType
            if (
                projectType?.applicationKey !== types[0].applicationKey ||
                projectType.projectTypeKey !== types[0].projectTypeKey
            )
                throw new Error('PROJECT_APP_TEMPLATE_TYPE_MISMATCH')
            const providers = new Set<string>()
            for (const node of template.definition.nodes) {
                if (node.type !== 'workflow' || node.entity.type !== 'middleware') continue
                const middleware = node.entity as IWFNMiddleware
                if (middleware.provider === 'project-tasks') providers.add(middleware.provider)
            }
            if (
                !providers.has('project-tasks') ||
                !template.dependencies.skills?.some(
                    (skill) =>
                        skill.componentKey === app.declaration.skillKey &&
                        skill.source?.kind === 'agent-plugin' &&
                        skill.source.name === plugin.name
                )
            )
                throw new Error('PROJECT_APP_TEMPLATE_CAPABILITIES_MISSING')
            plugin.projectApps.push(app)
        } catch (error) {
            report(entry.path, 'invalid_project_app', error)
        }
    }
    plugin.pipelineTemplates = []
    for (const entry of plugin.extension?.pipelineTemplates ?? []) {
        try {
            const template = await parsePipelineTemplate(
                root,
                entry.path,
                plugin.name,
                (plugin.templates ?? []).map(({ path }) => path),
                {
                    templates: plugin.extension.templates ?? [],
                    middlewares: plugin.extension.middlewares ?? [],
                    connectors: plugin.extension.connectors ?? {},
                    experts: plugin.extension.experts ?? []
                }
            )
            if (
                template.declaration.key !== entry.key ||
                (template.declaration.skillKey &&
                    !plugin.skills.some(({ key }) => key === template.declaration.skillKey))
            )
                throw new Error('PIPELINE_TEMPLATE_COMPONENT_MISSING')
            plugin.pipelineTemplates.push(template)
        } catch (error) {
            report(entry.path, 'invalid_pipeline_template', error)
        }
    }
    return plugin
}
