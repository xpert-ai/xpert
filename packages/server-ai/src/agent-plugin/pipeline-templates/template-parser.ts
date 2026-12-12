import { createHash } from 'node:crypto'
import { readdir, stat, readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { t } from 'i18next'
import { z } from 'zod/v3'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    agentPipelineTemplateSchema,
    projectPipelineConfigurationDeclarationSchema,
    projectPipelineConfigurationFormSchema,
    validateProjectPipelineConfigurationForm,
    agentPluginFilePathVariants,
    type AgentPipelineTemplate
} from '@xpert-ai/contracts'
import { containedPath } from '../packages/agent-plugin-path'
import { parseTemplateDocument, PipelineTemplateParseError } from './template-diagnostics'

export { PipelineTemplateParseError } from './template-diagnostics'
async function atFile<T>(path: string, parse: () => Promise<T>): Promise<T> {
    try {
        return await parse()
    } catch (error) {
        if (error instanceof PipelineTemplateParseError) throw error
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')
            throw new PipelineTemplateParseError([
                {
                    code: 'PIPELINE_RESOURCE_NOT_FOUND',
                    path: [path],
                    message: t('server-ai:Error.PipelineResourceNotFound', {
                        defaultValue:
                            'Referenced package file "{{file}}" does not exist. Paths are relative to the package root.',
                        file: path
                    })
                }
            ])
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
    const read = async (path: string) =>
        atFile(path, async () => {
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
        })
    const sop = parseTemplateDocument(path, await read(path), agentPipelineTemplateSchema)
    const declaration = sop.value
    const pipeline = parseTemplateDocument(
        declaration.pipeline,
        await read(declaration.pipeline),
        projectPipelineConfigurationDeclarationSchema
    )
    const formDocument = parseTemplateDocument(
        declaration.form,
        await read(declaration.form),
        projectPipelineConfigurationFormSchema
    )
    const configuration = pipeline.value
    const form = formDocument.value
    const { nativeModelBudgetPolicy, ...concrete } = configuration
    formDocument.check(() =>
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
            throw new PipelineTemplateParseError([
                sop.issue(
                    'PIPELINE_STAGE_NOT_WORK',
                    ['stages', key],
                    t('server-ai:Error.PipelineStageNotWork', {
                        defaultValue:
                            'Stage "{{stage}}" must identify a work node, not a lane, human gate or terminal. Work node keys: {{nodes}}.',
                        stage: key,
                        nodes: template.nodes
                            .filter((node) => node.kind === 'work')
                            .map((node) => node.key)
                            .join(', ')
                    })
                )
            ])
        for (const instructionPath of agentPluginFilePathVariants(stage.instructions)) await read(instructionPath)
    }
    for (const [index, node] of template.nodes.entries()) {
        if (node.kind !== 'work' || ![refs.operation, refs.initialOperation].some((ref) => ref === node.operationRef))
            continue
        if (
            !declaration.stages[node.key] ||
            node.completionRef !== refs.completion ||
            template.subjectResolverRef !== refs.subject ||
            configuration.binding.executorBindings?.[node.executorSlot]?.kind !== 'assistant'
        )
            throw new PipelineTemplateParseError([
                pipeline.issue(
                    'PIPELINE_FILE_STAGE_CONTRACT_REQUIRED',
                    ['template', 'nodes', index],
                    t('server-ai:Error.PipelineFileStageContract', {
                        defaultValue:
                            'Work node "{{node}}" requires a matching SOP stages entry, subject {{subject}}, completion {{completion}} and an assistant executor.',
                        node: node.key,
                        subject: refs.subject,
                        completion: refs.completion
                    })
                )
            ])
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
