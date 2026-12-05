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
    type AgentProjectApp
} from '@xpert-ai/contracts'
import { agentProjectDescriptors } from './project-app-descriptors'
import { containedPath } from '../packages/agent-plugin-path'

export async function readProjectPackageFile(root: string, path: string) {
    const file = await containedPath(root, agentPluginFilePathSchema.parse(path))
    const info = await stat(file)
    if (!info.isFile() || info.size > 1024 * 1024) throw new Error('PROJECT_APP_FILE_SIZE_LIMIT')
    return readFile(file, 'utf8')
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
    const delivery = declaration.delivery
    const produced = declaration.stages[delivery.candidateStage].files
    const reviewed = declaration.stages[delivery.reviewStage].files
    if (!produced.includes(delivery.primaryFile) || (delivery.posterFile && !produced.includes(delivery.posterFile)))
        throw new Error('PROJECT_APP_DELIVERY_FILE_UNDECLARED')
    if (
        new Set(delivery.downloadFiles).size !== delivery.downloadFiles.length ||
        delivery.downloadFiles.some((name) => [...produced, ...reviewed].filter((file) => file === name).length !== 1)
    )
        throw new Error('PROJECT_APP_DELIVERY_FILE_AMBIGUOUS')
    const document = agentProjectDocumentSchema.parse(await read(declaration.document))
    if (document.template) await readProjectPackageFile(root, document.template)
    for (const stage of Object.values(declaration.stages)) await readProjectPackageFile(root, stage.instructions)
    return { declaration, configuration, form, document }
}
