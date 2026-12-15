import { readFile, stat } from 'node:fs/promises'
import { parse as parseYaml } from 'yaml'
import {
    AGENT_PROJECT_ADAPTERS as refs,
    agentProjectAppSchema,
    agentProjectDocumentSchema,
    agentPluginFilePathSchema,
    agentPluginFilePathVariants,
    projectPipelineConfigurationDeclarationSchema,
    projectPipelineConfigurationFormSchema,
    validateProjectPipelineConfigurationForm,
    checkProjectPipelineConfiguration,
    type AgentProjectApp
} from '@xpert-ai/contracts'
import { agentProjectDescriptors } from './project-app-descriptors'
import { containedPath } from '../packages/agent-plugin-path'
import { validateProjectFileFlow } from './project-pipeline.validation'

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
        template.nodes.some((node) => !['work', 'human_gate', 'terminal'].includes(node.kind))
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
    validateProjectFileFlow(configuration)
    const document = agentProjectDocumentSchema.parse(await read(declaration.document))
    if (document.template) await readProjectPackageFile(root, document.template)
    for (const stage of Object.values(declaration.stages))
        for (const instructionPath of agentPluginFilePathVariants(stage.instructions))
            await readProjectPackageFile(root, instructionPath)
    return { declaration, configuration, form, document }
}
