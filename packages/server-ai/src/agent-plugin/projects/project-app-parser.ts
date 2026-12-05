import Ajv from 'ajv'
import addFormats from 'ajv-formats'
import { readFile, stat } from 'node:fs/promises'
import { parse as parseYaml } from 'yaml'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    agentProjectAppSchema,
    agentProjectDocumentSchema,
    agentPluginFilePathSchema,
    projectPipelineConfigurationDeclarationSchema,
    projectPipelineConfigurationFormSchema,
    validateProjectPipelineConfigurationForm,
    checkProjectPipelineConfiguration,
    type AgentProjectApp,
    type JSONValue
} from '@xpert-ai/contracts'
import { agentProjectDescriptors } from './project-app-descriptors'
import { containedPath } from '../packages/agent-plugin-path'

export function projectJsonValidator() {
    const ajv = new Ajv({ strict: true, allErrors: false, validateFormats: true })
    addFormats(ajv)
    ajv.addFormat('sha1', /^[a-f0-9]{40}$/)
    ajv.addFormat('sha256', /^[a-f0-9]{64}$/)
    return ajv
}

export async function readProjectPackageFile(root: string, path: string) {
    const file = await containedPath(root, agentPluginFilePathSchema.parse(path))
    const info = await stat(file)
    if (!info.isFile() || info.size > 1024 * 1024) throw new Error('PROJECT_APP_FILE_SIZE_LIMIT')
    return readFile(file, 'utf8')
}

/** Local schemas only; prohibit executable/dynamic references and bound import-time compilation. */
export function validateProjectJsonSchema(value: unknown): { [key: string]: JSONValue } {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('PROJECT_APP_SCHEMA_REQUIRED')
    let count = 0
    const check = (item: unknown, depth: number): JSONValue => {
        if (++count > 10000 || depth > 32) throw new Error('PROJECT_APP_SCHEMA_SIZE_LIMIT')
        if (item === null) return null
        if (typeof item === 'string' || typeof item === 'boolean') return item
        if (typeof item === 'number' && Number.isFinite(item)) return item
        if (Array.isArray(item)) return item.map((entry) => check(entry, depth + 1))
        if (typeof item !== 'object') throw new Error('PROJECT_APP_SCHEMA_INVALID')
        const result: { [key: string]: JSONValue } = {}
        for (const [key, entry] of Object.entries(item)) {
            if (['__proto__', 'constructor', 'prototype', '$async', '$dynamicRef', '$recursiveRef'].includes(key))
                throw new Error('PROJECT_APP_SCHEMA_UNSUPPORTED_KEY')
            if (key === '$ref' && (typeof entry !== 'string' || !entry.startsWith('#/')))
                throw new Error('PROJECT_APP_SCHEMA_LOCAL_REFS_ONLY')
            // User-supplied regexes can block the API event loop. Use bounded formats/enums instead.
            if (key === 'pattern' || key === 'patternProperties')
                throw new Error('PROJECT_APP_SCHEMA_PATTERN_UNSUPPORTED')
            result[key] = check(entry, depth + 1)
        }
        return result
    }
    const schema = check(value, 0)
    if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw new Error('PROJECT_APP_SCHEMA_REQUIRED')
    projectJsonValidator().compile(schema)
    return schema
}

export async function parseProjectApp(root: string, path: string): Promise<AgentProjectApp> {
    const read = async (path: string): Promise<unknown> => parseYaml(await readProjectPackageFile(root, path))
    const declaration = agentProjectAppSchema.parse(await read(path))
    const configuration = projectPipelineConfigurationDeclarationSchema.parse(await read(declaration.pipeline))
    const form = projectPipelineConfigurationFormSchema.parse(await read(declaration.form))
    const { nativeModelBudgetPolicy, ...concrete } = configuration
    validateProjectPipelineConfigurationForm(
        concrete,
        nativeModelBudgetPolicy ? { ...form, nativeModelBudget: nativeModelBudgetPolicy.maximum } : form
    )
    const template = configuration.template
    if (
        template.executionAuthority !== 'platform' ||
        template.subjectResolverRef !== refs.subject ||
        configuration.binding.triggers?.length ||
        configuration.binding.parameters.agentProjectApp !== undefined
    )
        throw new Error('PROJECT_APP_PIPELINE_UNSUPPORTED')
    const nodes = template.nodes.filter((node) => node.kind === 'work')
    if (
        !nodes.length ||
        Object.keys(declaration.stages).length !== nodes.length ||
        template.nodes.some((node) => node.kind !== 'work' && node.kind !== 'terminal')
    )
        throw new Error('PROJECT_APP_STAGES_MISMATCH')
    for (const node of nodes) {
        if (
            !declaration.stages[node.key] ||
            node.operationRef !== (node.inputBindings?.previous ? refs.operation : refs.initialOperation) ||
            node.completionRef !== refs.completion ||
            node.resourceResolverRef ||
            Object.keys(node.outputPorts ?? {}).join() !== 'result' ||
            node.outputPorts?.result !== refs.evidenceSchema ||
            configuration.binding.executorBindings?.[node.executorSlot]?.kind !== 'assistant'
        )
            throw new Error('PROJECT_APP_STAGE_ADAPTER_UNSUPPORTED')
    }
    if (checkProjectPipelineConfiguration(configuration, agentProjectDescriptors).issues.length)
        throw new Error('PROJECT_APP_PIPELINE_INVALID')
    // File stages consume a single immutable predecessor. More complex graphs need an explicit contract.
    const visited = new Set<string>()
    let currentKey = template.roundPolicy.entryNodeKey
    let previousKey: string | undefined
    while (currentKey) {
        const node = template.nodes.find((item) => item.key === currentKey)
        if (!node || visited.has(node.key)) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
        visited.add(node.key)
        if (node.kind === 'terminal') {
            if (
                previousKey !== declaration.delivery.reviewStage ||
                template.edges.some((edge) => edge.from === node.key)
            )
                throw new Error('PROJECT_APP_DELIVERY_TERMINAL_REQUIRED')
            break
        }
        if (node.kind !== 'work' || node.inputBindings?.requirement?.from !== 'subject')
            throw new Error('PROJECT_APP_STAGE_INPUTS_INVALID')
        const previous = node.inputBindings.previous
        if (
            previousKey
                ? previous?.from !== 'node_output' || previous.nodeKey !== previousKey || previous.port !== 'result'
                : Boolean(previous)
        )
            throw new Error('PROJECT_APP_STAGE_PREDECESSOR_INVALID')
        const edges = template.edges.filter((edge) => edge.from === node.key)
        if (edges.length !== 1) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
        previousKey = node.key
        currentKey = edges[0].to
    }
    if (visited.size !== template.nodes.length) throw new Error('PROJECT_APP_LINEAR_PIPELINE_REQUIRED')
    const reviewNode = nodes.find((node) => node.key === declaration.delivery.reviewStage)
    const candidate = reviewNode?.inputBindings?.previous
    if (candidate?.from !== 'node_output' || candidate.nodeKey !== declaration.delivery.candidateStage)
        throw new Error('PROJECT_APP_DELIVERY_PREDECESSOR_REQUIRED')
    if (
        !declaration.stages[declaration.delivery.candidateStage] ||
        !declaration.stages[declaration.delivery.reviewStage]?.verdictPath
    )
        throw new Error('PROJECT_APP_DELIVERY_REVIEW_REQUIRED')
    const document = agentProjectDocumentSchema.parse(await read(declaration.document))
    await readProjectPackageFile(root, document.template)
    const metadataSchema = validateProjectJsonSchema(await read(document.metadataSchema))
    const resultSchemas: AgentProjectApp['resultSchemas'] = {}
    const receiptSchemas: AgentProjectApp['receiptSchemas'] = {}
    for (const [key, stage] of Object.entries(declaration.stages)) {
        await readProjectPackageFile(root, stage.instructions)
        resultSchemas[key] = validateProjectJsonSchema(await read(stage.resultSchema))
        if (new Set(stage.requiredFiles.map((file) => file.role)).size !== stage.requiredFiles.length)
            throw new Error('PROJECT_APP_FILE_ROLES_DUPLICATE')
        for (const file of stage.requiredFiles)
            if (file.schema) receiptSchemas[file.schema] = validateProjectJsonSchema(await read(file.schema))
    }
    return { declaration, configuration, form, document, metadataSchema, resultSchemas, receiptSchemas }
}
