import { createHash } from 'node:crypto'
import { readdir, stat, readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { parse as parseYaml } from 'yaml'
import { z } from 'zod/v3'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    agentPipelineTemplateSchema,
    projectPipelineConfigurationDeclarationSchema,
    projectPipelineConfigurationFormSchema,
    validateProjectPipelineConfigurationForm,
    type AgentPipelineTemplate,
    type AgentPluginAuthoringIssue
} from '@xpert-ai/contracts'
import { containedPath } from '../packages/agent-plugin-path'

export class PipelineTemplateParseError extends Error {
    constructor(readonly issues: AgentPluginAuthoringIssue[]) {
        super('PIPELINE_TEMPLATE_INVALID')
    }
}
async function atFile<T>(path: string, parse: () => Promise<T>): Promise<T> {
    try {
        return await parse()
    } catch (error) {
        if (error instanceof PipelineTemplateParseError) throw error
        if (error instanceof z.ZodError)
            throw new PipelineTemplateParseError(
                error.issues.map(({ code, message, path: fields }) => ({
                    code: code === 'custom' && /^[A-Z][A-Z0-9_]+$/.test(message) ? message : code,
                    path: [path, ...fields]
                }))
            )
        if (error instanceof Error && /^[A-Z][A-Z0-9_]+$/.test(error.message))
            throw new PipelineTemplateParseError([{ code: error.message, path: [path] }])
        throw error
    }
}

/** A template hashes its declaration and all declared instruction/Skill/template resources. */
export async function parsePipelineTemplate(
    root: string,
    path: string,
    packageName: string,
    relatedFiles: string[] = [],
    environment: object = {}
): Promise<AgentPipelineTemplate> {
    return atFile(path, () => parseTemplate(root, path, packageName, relatedFiles, environment))
}

async function parseTemplate(
    root: string,
    path: string,
    packageName: string,
    relatedFiles: string[],
    environment: object
): Promise<AgentPipelineTemplate> {
    const files = new Map<string, Buffer>()
    let total = 0
    const read = async (path: string) => {
        if (!files.has(path)) {
            const file = await containedPath(root, path)
            const info = await stat(file)
            if (!info.isFile() || info.size > 4 * 1024 * 1024) throw new Error('PIPELINE_RESOURCE_SIZE_LIMIT')
            const data = await readFile(file)
            total += data.length
            if (data.length !== info.size || total > 100 * 1024 * 1024 || files.size >= 10000)
                throw new Error('PIPELINE_RESOURCE_CAPTURE_CONFLICT')
            files.set(path, data)
        }
        return files.get(path)!.toString('utf8')
    }
    const declaration = await atFile(path, async () => agentPipelineTemplateSchema.parse(parseYaml(await read(path))))
    const configuration = await atFile(declaration.pipeline, async () =>
        projectPipelineConfigurationDeclarationSchema.parse(parseYaml(await read(declaration.pipeline)))
    )
    const form = await atFile(declaration.form, async () =>
        projectPipelineConfigurationFormSchema.parse(parseYaml(await read(declaration.form)))
    )
    const { nativeModelBudgetPolicy, ...concrete } = configuration
    await atFile(declaration.form, async () =>
        validateProjectPipelineConfigurationForm(
            concrete,
            nativeModelBudgetPolicy ? { ...form, nativeModelBudget: nativeModelBudgetPolicy.maximum } : form
        )
    )
    const template = configuration.template
    if (template.executionAuthority !== 'platform') throw new Error('PIPELINE_PLATFORM_AUTHORITY_REQUIRED')
    if (template.key !== `agent-plugin:${packageName}:${declaration.key}` || template.version !== declaration.version)
        throw new Error('PIPELINE_TEMPLATE_IDENTITY_MISMATCH')
    if (!isDeepStrictEqual(template.projectTypes, declaration.projectTypes))
        throw new Error('PIPELINE_TEMPLATE_TYPES_MISMATCH')
    if (
        configuration.binding.parameters.agentProjectApp !== undefined ||
        configuration.binding.parameters.pipelineTemplate !== undefined ||
        form.parameters.some(({ key }) => ['agentProjectApp', 'pipelineTemplate'].includes(key))
    )
        throw new Error('PIPELINE_RESOURCE_IDENTITY_RESERVED')
    for (const [key, stage] of Object.entries(declaration.stages)) {
        if (!template.nodes.some((node) => node.kind === 'work' && node.key === key))
            throw new Error('PIPELINE_STAGE_NOT_WORK')
        await read(stage.instructions)
    }
    for (const node of template.nodes) {
        if (node.kind !== 'work' || ![refs.operation, refs.initialOperation].some((ref) => ref === node.operationRef))
            continue
        if (
            !declaration.stages[node.key] ||
            node.completionRef !== refs.completion ||
            template.subjectResolverRef !== refs.subject ||
            configuration.binding.executorBindings?.[node.executorSlot]?.kind !== 'assistant'
        )
            throw new Error('PIPELINE_FILE_STAGE_CONTRACT_REQUIRED')
    }
    for (const file of [...declaration.resources, ...relatedFiles]) await read(file)
    if (declaration.skillKey) {
        let entries = 0
        const visit = async (path: string, ancestors: Set<string>) => {
            if (++entries > 10000 || ancestors.size > 64) throw new Error('PIPELINE_RESOURCE_SIZE_LIMIT')
            const real = await containedPath(root, path)
            if (ancestors.has(real)) throw new Error('PIPELINE_RESOURCE_CYCLE')
            const info = await stat(real)
            if (info.isDirectory()) {
                const children = await readdir(real)
                if (children.length > 10000) throw new Error('PIPELINE_RESOURCE_SIZE_LIMIT')
                for (const name of children.sort()) await visit(`${path}/${name}`, new Set([...ancestors, real]))
            } else await read(path)
        }
        await visit(`skills/${declaration.skillKey}`, new Set())
    }
    const digest = createHash('sha256').update(JSON.stringify(environment)).update('\0')
    for (const name of [...files.keys()].sort()) digest.update(name).update('\0').update(files.get(name)!).update('\0')
    return { declaration, configuration, form, contentDigest: digest.digest('hex'), files: [...files.keys()].sort() }
}
